"""Pure-NumPy inference runtime for the V2 semantic HTML extractor.

Requires ZERO PyTorch dependency at inference time. Loads a single compact
`<1 MB` `.npz` bundle exported by :func:`eng_universe.extraction.v2.models.export_bundle_npz`
and produces clean, structured article values:

- ``is_article: bool``
- ``title: str | None``
- ``authors: list[str]``
- ``published_at: str | None`` (canonical ``YYYY-MM-DD``)
- ``body_text: str | None`` (reconstructed from kept non-overlapping leaf blocks)
"""

from __future__ import annotations

import json
import math
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

import numpy as np

from eng_universe.extraction.v2.candidates import (
    AuthorInputs,
    BodyInputs,
    DateInputs,
    TitleInputs,
    attach_stage1_author_features,
    build_page_context,
    extract_author_candidates,
    extract_body_features,
    extract_date_candidates,
    extract_title_candidates,
)
from eng_universe.extraction.v2.gbdt import (
    build_author_pass2_features,
    build_body_pass2_features,
    build_body_window_features,
    build_candidate_rel_features,
    predict_gbdt_probs,
)
from eng_universe.extraction.v2.html_tree import extract_blocks, parse_html
from eng_universe.extraction.v2.metadata import extract_metadata

DEFAULT_V2_BUNDLE = (
    Path(__file__).resolve().parent.parent / "checkpoints" / "v2_semantic_bundle.npz"
)


@dataclass(frozen=True, slots=True)
class ExtractedArticle:
    """Clean semantic extraction result produced by V2Extractor."""

    is_article: bool
    is_article_confidence: float
    title: str | None
    title_confidence: float
    authors: list[str]
    author_confidences: list[float]
    published_at: str | None
    published_at_confidence: float
    body_text: str | None
    body_confidence: float
    body_block_ids: list[int]
    byline_confidence: float = 0.0
    author_presence: float | None = None
    published_at_raw: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _sigmoid(x: np.ndarray | float) -> np.ndarray | float:
    arr = np.asarray(x, dtype=np.float32)
    arr = np.clip(arr, -30.0, 30.0)
    out = 1.0 / (1.0 + np.exp(-arr))
    return float(out) if np.ndim(x) == 0 else out


def _softmax(x: np.ndarray, axis: int = -1) -> np.ndarray:
    shifted = x - np.max(x, axis=axis, keepdims=True)
    exps = np.exp(np.clip(shifted, -50.0, 0.0))
    return exps / np.maximum(np.sum(exps, axis=axis, keepdims=True), 1e-12)


def _gelu(x: np.ndarray) -> np.ndarray:
    # Exact PyTorch nn.functional.gelu (approximate='none') via erf
    # Vectorized fast tanh approximation has <3e-4 error, exact erf is tiny too.
    # Use vectorized math.erf? Faster: scipy.special.erf if available, or exact
    # high-accuracy approximation (Abramowitz & Stegun 7.1.26, max err < 1.5e-7).
    inv_sqrt2 = 0.7071067811865475
    z = x * inv_sqrt2
    sign = np.sign(z)
    az = np.abs(z)
    t = 1.0 / (1.0 + 0.3275911 * az)
    poly = (
        ((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t
        + 0.254829592
    ) * t
    erf_z = sign * (1.0 - poly * np.exp(-az * az))
    return 0.5 * x * (1.0 + erf_z)


def _layer_norm(
    x: np.ndarray, weight: np.ndarray, bias: np.ndarray, eps: float = 1e-5
) -> np.ndarray:
    mean = np.mean(x, axis=-1, keepdims=True)
    var = np.mean((x - mean) ** 2, axis=-1, keepdims=True)
    return ((x - mean) / np.sqrt(var + eps)) * weight + bias


def _linear(x: np.ndarray, weight: np.ndarray, bias: np.ndarray) -> np.ndarray:
    return x @ weight.T + bias


def _mean_embed(table: np.ndarray, token_ids: np.ndarray) -> np.ndarray:
    # token_ids: [N, K], table: [V, D]
    mask = (token_ids != 0).astype(np.float32)[..., None]  # [N, K, 1]
    emb = table[token_ids] * mask
    denom = np.maximum(mask.sum(axis=-2), 1.0)
    return emb.sum(axis=-2) / denom


def _dw_conv1d_k3(
    x: np.ndarray, weight: np.ndarray, bias: np.ndarray, dilation: int
) -> np.ndarray:
    """Depthwise Conv1d with kernel_size=3, padding=dilation, dilation=dilation.

    x: [L, D], weight: [D, 1, 3] (or [D, 3]), bias: [D]
    """
    length, dim = x.shape
    w = weight.reshape(dim, 3)
    out = np.broadcast_to(bias, (length, dim)).copy()
    out += x * w[:, 1]
    if dilation < length:
        out[dilation:] += x[:-dilation] * w[:, 0]
        out[:-dilation] += x[dilation:] * w[:, 2]
    return out


def _transformer_block(
    x: np.ndarray,
    weights: dict[str, np.ndarray],
    prefix: str,
    num_heads: int,
) -> np.ndarray:
    """Single Pre-LN multi-head self-attention + GELU FFN block on [N, D]."""
    seq_len, dim = x.shape
    head_dim = dim // num_heads

    h = _layer_norm(x, weights[f"{prefix}.norm1.weight"], weights[f"{prefix}.norm1.bias"])
    q = _linear(h, weights[f"{prefix}.q_proj.weight"], weights[f"{prefix}.q_proj.bias"])
    k = _linear(h, weights[f"{prefix}.k_proj.weight"], weights[f"{prefix}.k_proj.bias"])
    v = _linear(h, weights[f"{prefix}.v_proj.weight"], weights[f"{prefix}.v_proj.bias"])

    q = q.reshape(seq_len, num_heads, head_dim).transpose(1, 0, 2)  # [H, N, Hd]
    k = k.reshape(seq_len, num_heads, head_dim).transpose(1, 0, 2)
    v = v.reshape(seq_len, num_heads, head_dim).transpose(1, 0, 2)

    scores = np.matmul(q, k.transpose(0, 2, 1)) * (1.0 / math.sqrt(head_dim))
    probs = _softmax(scores, axis=-1)
    attn_out = np.matmul(probs, v).transpose(1, 0, 2).reshape(seq_len, dim)
    x = x + _linear(attn_out, weights[f"{prefix}.o_proj.weight"], weights[f"{prefix}.o_proj.bias"])

    h2 = _layer_norm(x, weights[f"{prefix}.norm2.weight"], weights[f"{prefix}.norm2.bias"])
    ff1 = _gelu(_linear(h2, weights[f"{prefix}.ff1.weight"], weights[f"{prefix}.ff1.bias"]))
    ff2 = _linear(ff1, weights[f"{prefix}.ff2.weight"], weights[f"{prefix}.ff2.bias"])
    return x + ff2


def _normalize_features(
    arr: np.ndarray, mean: np.ndarray, std: np.ndarray, clip: float = 8.0
) -> np.ndarray:
    if arr.size == 0:
        return arr.astype(np.float32)
    out = (arr.astype(np.float32) - mean) / std
    return np.clip(out, -clip, clip)


class V2Extractor:
    """Fast, zero-PyTorch, `<1 MB` semantic HTML article & metadata extractor."""

    def __init__(self, bundle_path: str | Path | None = None) -> None:
        path = Path(bundle_path) if bundle_path is not None else DEFAULT_V2_BUNDLE
        if not path.exists():
            raise FileNotFoundError(f"V2 model bundle not found: {path}")
        with np.load(path, allow_pickle=False) as archive:
            manifest_raw = str(archive["__manifest_json__"])
            self.manifest: dict[str, Any] = json.loads(manifest_raw)
            self.configs: dict[str, dict[str, Any]] = self.manifest["configs"]
            self.ensemble_sizes: dict[str, int] = {
                k: int(v)
                for k, v in self.manifest.get(
                    "ensemble_sizes", {"body": 1, "title": 1, "date": 1, "author": 1}
                ).items()
            }
            self.author_uses_stage1: bool = bool(
                self.manifest.get("author_uses_stage1", False)
            )
            self.gbdt_groups: set[str] = set(self.manifest.get("gbdt_groups", []))
            self.blend_weights: dict[str, float] = {
                k: float(v) for k, v in self.manifest.get("blend_weights", {}).items()
            }
            self.thresholds: dict[str, float] = {
                k: float(v) for k, v in self.manifest["thresholds"].items()
            }
            self.weights: dict[str, np.ndarray] = {}
            self.gbdt_arrays: dict[str, np.ndarray] = {}
            self.norms: dict[str, tuple[np.ndarray, np.ndarray]] = {}
            for key in archive.files:
                if key == "__manifest_json__":
                    continue
                if key.startswith("gbdt."):
                    # Preserve exact integer/float32 dtypes for tree indices and thresholds
                    self.gbdt_arrays[key[len("gbdt.") :]] = archive[key]
                    continue
                arr = archive[key].astype(np.float32)
                if key.startswith("norm."):
                    _, norm_name, stat = key.split(".", 2)
                    mean_cur, std_cur = self.norms.get(norm_name, (None, None))
                    if stat == "mean":
                        self.norms[norm_name] = (arr, std_cur)  # type: ignore[assignment]
                    else:
                        self.norms[norm_name] = (mean_cur, arr)  # type: ignore[assignment]
                else:
                    self.weights[key] = arr

    def _prefixes(self, group: str) -> list[str]:
        k = self.ensemble_sizes.get(group, 1)
        return [group] if k == 1 else [f"{group}_m{i}" for i in range(k)]

    def _run_body_single(self, bi: BodyInputs, pfx_root: str) -> tuple[np.ndarray, float]:
        cfg = self.configs["body"]
        w = self.weights
        b_mean, b_std = self.norms["body_block"]
        p_mean, p_std = self.norms["body_page"]

        page_feat = _normalize_features(bi.page_features, p_mean, p_std)
        if not bi.blocks:
            return np.empty((0,), dtype=np.float32), 0.0

        bf = _normalize_features(bi.block_features, b_mean, b_std)
        txt = _mean_embed(w[f"{pfx_root}.text_emb.weight"], bi.block_text_tokens)
        h = _gelu(
            _layer_norm(
                _linear(
                    np.concatenate((bf, txt), axis=-1),
                    w[f"{pfx_root}.in_proj.weight"],
                    w[f"{pfx_root}.in_proj.bias"],
                ),
                w[f"{pfx_root}.in_norm.weight"],
                w[f"{pfx_root}.in_norm.bias"],
            )
        )

        for idx, dil in enumerate(cfg["dilations"]):
            pfx = f"{pfx_root}.blocks.{idx}"
            hn = _layer_norm(h, w[f"{pfx}.norm.weight"], w[f"{pfx}.norm.bias"])
            hc = _dw_conv1d_k3(hn, w[f"{pfx}.dw_conv.weight"], w[f"{pfx}.dw_conv.bias"], int(dil))
            hf = _linear(
                _gelu(_linear(hc, w[f"{pfx}.pw1.weight"], w[f"{pfx}.pw1.bias"])),
                w[f"{pfx}.pw2.weight"],
                w[f"{pfx}.pw2.bias"],
            )
            h = h + hf

        attn_logits = _linear(h, w[f"{pfx_root}.pool_attn.weight"], w[f"{pfx_root}.pool_attn.bias"]).squeeze(-1)
        attn_weights = _softmax(attn_logits, axis=0)[:, None]
        attn_pool = np.sum(h * attn_weights, axis=0)
        mean_pool = np.mean(h, axis=0)

        global_ctx = np.concatenate((attn_pool, page_feat), axis=-1)
        global_exp = np.broadcast_to(global_ctx, (h.shape[0], global_ctx.shape[0]))
        fused = _gelu(
            _layer_norm(
                _linear(
                    np.concatenate((h, global_exp), axis=-1),
                    w[f"{pfx_root}.global_fuse.0.weight"],
                    w[f"{pfx_root}.global_fuse.0.bias"],
                ),
                w[f"{pfx_root}.global_fuse.1.weight"],
                w[f"{pfx_root}.global_fuse.1.bias"],
            )
        )
        block_logits = _linear(
            fused, w[f"{pfx_root}.block_head.weight"], w[f"{pfx_root}.block_head.bias"]
        ).squeeze(-1)

        page_in = np.concatenate((attn_pool, mean_pool, page_feat), axis=-1)
        ph = _gelu(
            _layer_norm(
                _linear(page_in, w[f"{pfx_root}.page_head.0.weight"], w[f"{pfx_root}.page_head.0.bias"]),
                w[f"{pfx_root}.page_head.1.weight"],
                w[f"{pfx_root}.page_head.1.bias"],
            )
        )
        article_logit = float(
            _linear(ph, w[f"{pfx_root}.page_head.4.weight"], w[f"{pfx_root}.page_head.4.bias"])[0]
        )
        return _sigmoid(block_logits), float(_sigmoid(article_logit))  # type: ignore[return-value]

    def _run_body(self, bi: BodyInputs) -> tuple[np.ndarray, float]:
        pfxs = self._prefixes("body")
        if len(pfxs) == 1:
            nn_bp, nn_ap = self._run_body_single(bi, pfxs[0])
        else:
            b_list, a_list = [], []
            for pfx in pfxs:
                bp, ap = self._run_body_single(bi, pfx)
                b_list.append(bp)
                a_list.append(ap)
            nn_bp = np.mean(b_list, axis=0).astype(np.float32)
            nn_ap = float(np.mean(a_list))

        b_mean, b_std = self.norms["body_block"]
        p_mean, p_std = self.norms["body_page"]
        bf_norm = _normalize_features(bi.block_features, b_mean, b_std)
        pf_norm = _normalize_features(bi.page_features, p_mean, p_std)

        final_ap = nn_ap
        if "is_article" in self.gbdt_groups:
            gb_ap = float(predict_gbdt_probs(self.gbdt_arrays, "is_article", pf_norm[None, :])[0])
            w_a = self.blend_weights.get("is_article_gbdt", 0.35)
            final_ap = w_a * gb_ap + (1.0 - w_a) * nn_ap

        final_bp = nn_bp
        if "body_p1" in self.gbdt_groups and bi.blocks:
            win_x = build_body_window_features(bf_norm, pf_norm)
            gb_p1 = predict_gbdt_probs(self.gbdt_arrays, "body_p1", win_x)
            if "body_p2" in self.gbdt_groups:
                p2_x = build_body_pass2_features(bf_norm, gb_p1)
                gb_bp = predict_gbdt_probs(self.gbdt_arrays, "body_p2", p2_x)
            else:
                gb_bp = gb_p1
            w_b = self.blend_weights.get("body_gbdt", 0.65)
            final_bp = (w_b * gb_bp + (1.0 - w_b) * nn_bp).astype(np.float32)

        return final_bp, final_ap

    def _run_ranker_single(
        self,
        group: str,
        pfx_root: str,
        norm_name: str,
        features: np.ndarray,
        tokens: np.ndarray,
    ) -> np.ndarray:
        cfg = self.configs[group]
        w = self.weights
        num_heads = int(cfg["num_heads"])
        num_layers = int(cfg["num_layers"])
        missing_tok = w[f"{pfx_root}.missing_token"].reshape(1, -1)

        if features.shape[0] == 0:
            seq = missing_tok.copy()
        else:
            mean, std = self.norms[norm_name]
            nf = _normalize_features(features, mean, std)
            txt = _mean_embed(w[f"{pfx_root}.text_emb.weight"], tokens)
            h = _gelu(
                _layer_norm(
                    _linear(
                        np.concatenate((nf, txt), axis=-1),
                        w[f"{pfx_root}.in_proj.weight"],
                        w[f"{pfx_root}.in_proj.bias"],
                    ),
                    w[f"{pfx_root}.in_norm.weight"],
                    w[f"{pfx_root}.in_norm.bias"],
                )
            )
            seq = np.concatenate((h, missing_tok), axis=0)

        for layer_idx in range(num_layers):
            seq = _transformer_block(seq, w, f"{pfx_root}.layers.{layer_idx}", num_heads)

        out = _layer_norm(seq, w[f"{pfx_root}.out_norm.weight"], w[f"{pfx_root}.out_norm.bias"])
        logits = _linear(
            out, w[f"{pfx_root}.score_head.weight"], w[f"{pfx_root}.score_head.bias"]
        ).squeeze(-1)
        return _softmax(logits, axis=0)

    def _run_ranker(
        self,
        prefix: str,
        norm_name: str,
        features: np.ndarray,
        tokens: np.ndarray,
    ) -> np.ndarray:
        pfxs = self._prefixes(prefix)
        if len(pfxs) == 1:
            return self._run_ranker_single(prefix, pfxs[0], norm_name, features, tokens)
        probs = [self._run_ranker_single(prefix, pfx, norm_name, features, tokens) for pfx in pfxs]
        return np.mean(probs, axis=0).astype(np.float32)

    def _run_author_single(
        self,
        features: np.ndarray,
        name_tokens: np.ndarray,
        context_tokens: np.ndarray,
        pfx_root: str,
    ) -> tuple[np.ndarray, float]:
        cfg = self.configs["author"]
        w = self.weights
        num_heads = int(cfg["num_heads"])
        num_layers = int(cfg["num_layers"])
        page_tok = w[f"{pfx_root}.page_token"].reshape(1, -1)

        if features.shape[0] == 0:
            seq = page_tok.copy()
            for layer_idx in range(num_layers):
                seq = _transformer_block(seq, w, f"{pfx_root}.layers.{layer_idx}", num_heads)
            out = _layer_norm(seq, w[f"{pfx_root}.out_norm.weight"], w[f"{pfx_root}.out_norm.bias"])
            has_logit = float(
                _linear(
                    out[0],
                    w[f"{pfx_root}.has_authors_head.weight"],
                    w[f"{pfx_root}.has_authors_head.bias"],
                )[0]
            )
            return np.empty((0,), dtype=np.float32), float(_sigmoid(has_logit))

        mean, std = self.norms["author"]
        nf = _normalize_features(features, mean, std)
        n_emb = _mean_embed(w[f"{pfx_root}.name_emb.weight"], name_tokens)
        c_emb = _mean_embed(w[f"{pfx_root}.ctx_emb.weight"], context_tokens)
        h = _gelu(
            _layer_norm(
                _linear(
                    np.concatenate((nf, n_emb, c_emb), axis=-1),
                    w[f"{pfx_root}.in_proj.weight"],
                    w[f"{pfx_root}.in_proj.bias"],
                ),
                w[f"{pfx_root}.in_norm.weight"],
                w[f"{pfx_root}.in_norm.bias"],
            )
        )
        seq = np.concatenate((h, page_tok), axis=0)
        for layer_idx in range(num_layers):
            seq = _transformer_block(seq, w, f"{pfx_root}.layers.{layer_idx}", num_heads)
        out = _layer_norm(seq, w[f"{pfx_root}.out_norm.weight"], w[f"{pfx_root}.out_norm.bias"])
        cand_logits = _linear(
            out[:-1], w[f"{pfx_root}.candidate_head.weight"], w[f"{pfx_root}.candidate_head.bias"]
        ).squeeze(-1)
        has_logit = float(
            _linear(
                out[-1],
                w[f"{pfx_root}.has_authors_head.weight"],
                w[f"{pfx_root}.has_authors_head.bias"],
            )[0]
        )
        return _sigmoid(cand_logits), float(_sigmoid(has_logit))  # type: ignore[return-value]

    def _run_author(
        self, ai: AuthorInputs, features_override: np.ndarray | None = None
    ) -> tuple[np.ndarray, float]:
        feats = ai.features if features_override is None else features_override
        pfxs = self._prefixes("author")
        if len(pfxs) == 1:
            return self._run_author_single(feats, ai.name_tokens, ai.context_tokens, pfxs[0])
        c_list, h_list = [], []
        for pfx in pfxs:
            cp, hp = self._run_author_single(feats, ai.name_tokens, ai.context_tokens, pfx)
            c_list.append(cp)
            h_list.append(hp)
        return np.mean(c_list, axis=0).astype(np.float32), float(np.mean(h_list))

    def extract(self, html: str, *, url: str | None = None) -> ExtractedArticle:
        """Run end-to-end semantic extraction on raw HTML."""
        root = parse_html(html)
        blocks = extract_blocks(root)
        meta = extract_metadata(root)
        pctx = build_page_context(root, blocks, meta, url=url)

        bi = extract_body_features(root, blocks, meta, url=url, page_ctx=pctx)
        block_probs, is_article_prob = self._run_body(bi)

        is_article_thresh = self.thresholds.get("is_article", 0.5)
        is_article = is_article_prob >= is_article_thresh

        if not is_article:
            return ExtractedArticle(
                is_article=False,
                is_article_confidence=round(1.0 - is_article_prob, 4),
                title=None,
                title_confidence=round(1.0 - is_article_prob, 4),
                authors=[],
                author_confidences=[],
                published_at=None,
                published_at_confidence=round(1.0 - is_article_prob, 4),
                body_text=None,
                body_confidence=round(1.0 - is_article_prob, 4),
                body_block_ids=[],
            )

        # Body blocks
        block_thresh = self.thresholds.get("body_block", 0.5)
        kept_indices = [
            i for i, p in enumerate(block_probs) if float(p) >= block_thresh
        ]
        # Fallback if is_article=True but no block cleared threshold: keep top block(s)
        if not kept_indices and len(block_probs) > 0:
            best_b = int(np.argmax(block_probs))
            kept_indices = [best_b]
        body_block_ids = [blocks[i].block_id for i in kept_indices]
        body_text = "\n\n".join(blocks[i].text for i in kept_indices if blocks[i].text).strip() or None
        body_conf = (
            float(np.mean(block_probs[kept_indices])) if kept_indices else 0.0
        )

        # Title (on articles is_article=True, pick best real candidate)
        ti: TitleInputs = extract_title_candidates(root, blocks, meta, url=url, page_ctx=pctx)
        title_probs = self._run_ranker("title", "title", ti.features, ti.text_tokens)
        pred_title_block_idx: int | None = pctx.best_heading_idx
        if len(ti.candidates) == 0:
            title: str | None = None
            title_conf = float(title_probs[-1])
        else:
            best_title_idx = int(np.argmax(title_probs[:-1]))
            chosen_title = ti.candidates[best_title_idx]
            title = chosen_title.text
            title_conf = float(title_probs[best_title_idx])
            if chosen_title.block_idx is not None:
                pred_title_block_idx = chosen_title.block_idx

        # Date (use deterministic page_ctx anchors to guarantee exact train/inference parity)
        di: DateInputs = extract_date_candidates(
            root, blocks, meta, title_block_idx=None, url=url, page_ctx=pctx
        )
        nn_date_probs = self._run_ranker("date", "date", di.features, di.context_tokens)
        if "date" in self.gbdt_groups and len(di.candidates) > 0:
            d_mean, d_std = self.norms["date"]
            df_norm = _normalize_features(di.features, d_mean, d_std)
            gb_d = predict_gbdt_probs(
                self.gbdt_arrays, "date", build_candidate_rel_features(df_norm)
            )
            w_d = self.blend_weights.get("date_gbdt", 0.70)
            date_scores = w_d * gb_d + (1.0 - w_d) * nn_date_probs[:-1]
            best_date_idx = int(np.argmax(date_scores))
            date_missing_thresh = self.thresholds.get("date_missing", 0.5)
            gb_miss = max(0.0, 1.0 - float(np.max(gb_d)))
            miss_prob = w_d * gb_miss + (1.0 - w_d) * float(nn_date_probs[-1])
            pred_date_block_indices: tuple[int, ...] = ()
            if miss_prob >= date_missing_thresh:
                published_at: str | None = None
                date_conf = miss_prob
            else:
                chosen_date = di.candidates[best_date_idx]
                published_at = chosen_date.iso
                date_conf = float(date_scores[best_date_idx])
                pred_date_block_indices = chosen_date.block_indices
        else:
            date_probs = nn_date_probs
            best_date_idx = int(np.argmax(date_probs))
            date_missing_thresh = self.thresholds.get("date_missing", 0.5)
            pred_date_block_indices = ()
            if (
                best_date_idx == len(di.candidates)
                or float(date_probs[-1]) >= date_missing_thresh
            ):
                published_at = None
                date_conf = float(date_probs[-1])
            else:
                chosen_date = di.candidates[best_date_idx]
                published_at = chosen_date.iso
                date_conf = float(date_probs[best_date_idx])
                pred_date_block_indices = chosen_date.block_indices

        # Authors (Stage 2: optionally conditioned on Stage-1 Body + Title + Date predictions!)
        ai: AuthorInputs = extract_author_candidates(
            root,
            blocks,
            meta,
            title_block_idx=None,
            date_block_indices=None,
            url=url,
            page_ctx=pctx,
        )
        author_feats_override: np.ndarray | None = None
        if self.author_uses_stage1:
            author_feats_override = attach_stage1_author_features(
                ai.features,
                ai.candidates,
                block_probs,
                title,
                pred_title_block_idx,
                pred_date_block_indices,
                body_thresh=block_thresh,
            )
        nn_author_probs, _has_authors_prob = self._run_author(ai, author_feats_override)
        if "author_p1" in self.gbdt_groups and len(ai.candidates) > 0:
            raw_a = author_feats_override if author_feats_override is not None else ai.features
            gb_a1 = predict_gbdt_probs(
                self.gbdt_arrays, "author_p1", build_candidate_rel_features(raw_a)
            )
            if "author_p2" in self.gbdt_groups:
                p2_in = build_author_pass2_features(
                    raw_a, [c.block_indices for c in ai.candidates], gb_a1
                )
                gb_a = predict_gbdt_probs(self.gbdt_arrays, "author_p2", p2_in)
            else:
                gb_a = gb_a1
            w_au = self.blend_weights.get("author_gbdt", 0.65)
            author_probs = (w_au * gb_a + (1.0 - w_au) * nn_author_probs).astype(np.float32)
        else:
            author_probs = nn_author_probs
        author_thresh = self.thresholds.get("author", 0.5)
        authors: list[str] = []
        author_confs: list[float] = []
        if len(author_probs) > 0:
            for cand, prob in zip(ai.candidates, author_probs):
                p = float(prob)
                if p >= author_thresh:
                    authors.append(cand.name)
                    author_confs.append(round(p, 4))

        return ExtractedArticle(
            is_article=True,
            is_article_confidence=round(is_article_prob, 4),
            title=title,
            title_confidence=round(title_conf, 4),
            authors=authors,
            author_confidences=author_confs,
            published_at=published_at,
            published_at_confidence=round(date_conf, 4),
            body_text=body_text,
            body_confidence=round(body_conf, 4),
            body_block_ids=body_block_ids,
        )


_DEFAULT_V2_EXTRACTOR: V2Extractor | None = None


def extract_v2(
    html: str,
    *,
    url: str | None = None,
    bundle_path: str | Path | None = None,
) -> ExtractedArticle:
    """Convenience entrypoint for zero-PyTorch V2 semantic HTML extraction."""
    global _DEFAULT_V2_EXTRACTOR
    if bundle_path is not None:
        return V2Extractor(bundle_path).extract(html, url=url)
    if _DEFAULT_V2_EXTRACTOR is None:
        _DEFAULT_V2_EXTRACTOR = V2Extractor()
    return _DEFAULT_V2_EXTRACTOR.extract(html, url=url)

