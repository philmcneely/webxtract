"""Compact (<1 MB total) PyTorch neural architectures for V2 semantic extraction.

Four purpose-built sub-models — zero negative transfer across fields, explicit
sequence / cross-candidate context, and compact hashed n-gram text embeddings:

1. ``BodyBlockModel`` (~125K params): Multi-scale dilated 1D ResConv + global
   attention-pool broadcast over non-overlapping atomic leaf blocks. Predicts
   both page-level ``is_article`` and per-block ``is_body``.
2. ``TitleCandidateModel`` (~65K params): 2-layer Pre-LN Set Transformer over
   visible + <head> title candidates plus a learned ``[MISSING]`` token.
3. ``DateCandidateModel`` (~66K params): 2-layer Pre-LN Set Transformer over
   canonical YYYY-MM-DD date candidates plus a learned ``[MISSING]`` token.
4. ``AuthorCandidateModel`` (~170K params): 2-layer Pre-LN Set Transformer over
   merged DOM + <head> author candidates with dual hashed embeddings (name +
   surrounding context), outputting independent per-candidate binary author
   probabilities and a page-level ``has_authors`` logit.

All layers use standard operations (Linear, LayerNorm, GELU, 1D Conv, scaled
dot-product multi-head attention, EmbeddingBag-style mean pooling) so inference
runs bit-equivalently in pure NumPy (Python) and Float32Array (JavaScript) with
zero PyTorch runtime dependency.
"""

from __future__ import annotations

import math
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F


def _mean_embed(embedding: nn.Embedding, token_ids: torch.Tensor) -> torch.Tensor:
    """Average non-zero (non-PAD) hashed token embeddings along the last axis.

    Parameters
    ----------
    embedding:
        Embedding table with ``padding_idx=0``.
    token_ids:
        Integer tensor of shape ``[..., K]``.
    """
    mask = token_ids.ne(0).unsqueeze(-1)
    emb = embedding(token_ids) * mask
    denom = mask.sum(dim=-2).clamp_min(1)
    return emb.sum(dim=-2) / denom


class PreLNTransformerBlock(nn.Module):
    """Compact Pre-LayerNorm multi-head self-attention + GELU FFN block.

    Explicitly separates Q/K/V/O projections so weight export to NumPy/JS is
    completely transparent and exact.
    """

    def __init__(
        self,
        d_model: int,
        num_heads: int,
        ffn_dim: int,
        dropout: float = 0.15,
    ) -> None:
        super().__init__()
        if d_model % num_heads != 0:
            raise ValueError(f"d_model ({d_model}) must be divisible by num_heads ({num_heads})")
        self.d_model = d_model
        self.num_heads = num_heads
        self.head_dim = d_model // num_heads

        self.norm1 = nn.LayerNorm(d_model)
        self.q_proj = nn.Linear(d_model, d_model)
        self.k_proj = nn.Linear(d_model, d_model)
        self.v_proj = nn.Linear(d_model, d_model)
        self.o_proj = nn.Linear(d_model, d_model)

        self.norm2 = nn.LayerNorm(d_model)
        self.ff1 = nn.Linear(d_model, ffn_dim)
        self.ff2 = nn.Linear(ffn_dim, d_model)
        self.dropout = nn.Dropout(dropout)

    def forward(
        self, x: torch.Tensor, valid_mask: torch.Tensor | None = None
    ) -> torch.Tensor:
        """Apply self-attention and FFN.

        Parameters
        ----------
        x:
            ``[B, N, D]`` tensor.
        valid_mask:
            Optional ``[B, N]`` boolean tensor (``True`` = real token, ``False`` = pad).
        """
        bsz, seq_len, dim = x.shape
        h = self.norm1(x)
        q = self.q_proj(h).view(bsz, seq_len, self.num_heads, self.head_dim).transpose(1, 2)
        k = self.k_proj(h).view(bsz, seq_len, self.num_heads, self.head_dim).transpose(1, 2)
        v = self.v_proj(h).view(bsz, seq_len, self.num_heads, self.head_dim).transpose(1, 2)

        attn_scores = torch.matmul(q, k.transpose(-2, -1)) * (1.0 / math.sqrt(self.head_dim))
        if valid_mask is not None:
            key_mask = ~valid_mask.unsqueeze(1).unsqueeze(2)  # [B, 1, 1, N]
            attn_scores = attn_scores.masked_fill(key_mask, -1e9)
        attn_probs = F.softmax(attn_scores, dim=-1)
        attn_probs = self.dropout(attn_probs)
        attn_out = torch.matmul(attn_probs, v)
        attn_out = attn_out.transpose(1, 2).contiguous().view(bsz, seq_len, dim)
        x = x + self.dropout(self.o_proj(attn_out))

        h2 = self.norm2(x)
        ff_out = self.ff2(self.dropout(F.gelu(self.ff1(h2))))
        x = x + self.dropout(ff_out)
        return x


class DilatedResConv1dBlock(nn.Module):
    """Depthwise-separable dilated 1D residual block over ordered atomic blocks."""

    def __init__(self, hidden_dim: int, dilation: int, dropout: float = 0.15) -> None:
        super().__init__()
        self.dilation = dilation
        self.norm = nn.LayerNorm(hidden_dim)
        self.dw_conv = nn.Conv1d(
            hidden_dim,
            hidden_dim,
            kernel_size=3,
            padding=dilation,
            dilation=dilation,
            groups=hidden_dim,
        )
        self.pw1 = nn.Linear(hidden_dim, hidden_dim * 2)
        self.pw2 = nn.Linear(hidden_dim * 2, hidden_dim)
        self.dropout = nn.Dropout(dropout)

    def forward(
        self, x: torch.Tensor, valid_mask: torch.Tensor | None = None
    ) -> torch.Tensor:
        # x: [B, L, D]
        h = self.norm(x)
        if valid_mask is not None:
            h = h * valid_mask.unsqueeze(-1)
        h_conv = self.dw_conv(h.transpose(1, 2)).transpose(1, 2)
        h_ff = self.pw2(self.dropout(F.gelu(self.pw1(h_conv))))
        out = x + self.dropout(h_ff)
        if valid_mask is not None:
            out = out * valid_mask.unsqueeze(-1)
        return out


@dataclass(frozen=True, slots=True)
class BodyModelConfig:
    block_feature_dim: int = 69
    page_feature_dim: int = 24
    text_buckets: int = 4096
    text_emb_dim: int = 12
    hidden_dim: int = 64
    dilations: tuple[int, ...] = (1, 2, 4, 8, 16)
    dropout: float = 0.20


class BodyBlockModel(nn.Module):
    """Sequence tagger over non-overlapping atomic leaf blocks + is_article head."""

    def __init__(self, config: BodyModelConfig | None = None) -> None:
        super().__init__()
        self.config = config or BodyModelConfig()
        c = self.config
        self.text_emb = nn.Embedding(c.text_buckets, c.text_emb_dim, padding_idx=0)
        self.in_proj = nn.Linear(c.block_feature_dim + c.text_emb_dim, c.hidden_dim)
        self.in_norm = nn.LayerNorm(c.hidden_dim)
        self.blocks = nn.ModuleList(
            [DilatedResConv1dBlock(c.hidden_dim, d, dropout=c.dropout) for d in c.dilations]
        )
        # Global attention pooling over blocks -> broadcast back to every block
        self.pool_attn = nn.Linear(c.hidden_dim, 1)
        self.global_fuse = nn.Sequential(
            nn.Linear(c.hidden_dim * 2 + c.page_feature_dim, c.hidden_dim),
            nn.LayerNorm(c.hidden_dim),
            nn.GELU(),
            nn.Dropout(c.dropout),
        )
        self.block_head = nn.Linear(c.hidden_dim, 1)
        self.page_head = nn.Sequential(
            nn.Linear(c.hidden_dim * 2 + c.page_feature_dim, 48),
            nn.LayerNorm(48),
            nn.GELU(),
            nn.Dropout(c.dropout),
            nn.Linear(48, 1),
        )

    def forward(
        self,
        block_features: torch.Tensor,
        block_text_tokens: torch.Tensor,
        page_features: torch.Tensor,
        valid_mask: torch.Tensor | None = None,
    ) -> tuple[torch.Tensor, torch.Tensor]:
        """Return ``(block_logits [B, L], article_logits [B])``."""
        txt = _mean_embed(self.text_emb, block_text_tokens)
        h = F.gelu(self.in_norm(self.in_proj(torch.cat((block_features, txt), dim=-1))))
        if valid_mask is not None:
            h = h * valid_mask.unsqueeze(-1)
        for layer in self.blocks:
            h = layer(h, valid_mask)

        # Global attention pool + masked mean pool
        attn_logits = self.pool_attn(h).squeeze(-1)  # [B, L]
        if valid_mask is not None:
            attn_logits = attn_logits.masked_fill(~valid_mask, -1e9)
            mask_f = valid_mask.float().unsqueeze(-1)
            mean_pool = (h * mask_f).sum(dim=1) / mask_f.sum(dim=1).clamp_min(1.0)
        else:
            mean_pool = h.mean(dim=1)
        attn_weights = F.softmax(attn_logits, dim=-1).unsqueeze(-1)  # [B, L, 1]
        attn_pool = (h * attn_weights).sum(dim=1)  # [B, D]

        # Broadcast global summary + page_features back to every block
        seq_len = h.shape[1]
        global_ctx = torch.cat((attn_pool, page_features), dim=-1)  # [B, D + P]
        global_exp = global_ctx.unsqueeze(1).expand(-1, seq_len, -1)
        fused = self.global_fuse(torch.cat((h, global_exp), dim=-1))
        block_logits = self.block_head(fused).squeeze(-1)  # [B, L]

        page_in = torch.cat((attn_pool, mean_pool, page_features), dim=-1)
        article_logits = self.page_head(page_in).squeeze(-1)  # [B]
        return block_logits, article_logits


@dataclass(frozen=True, slots=True)
class CandidateRankerConfig:
    feature_dim: int
    text_buckets: int = 2048
    text_emb_dim: int = 12
    d_model: int = 48
    num_heads: int = 4
    ffn_dim: int = 96
    num_layers: int = 2
    dropout: float = 0.20


class CandidateSetRanker(nn.Module):
    """Cross-candidate Set Transformer with a learned ``[MISSING]`` token.

    Used for ``TitleCandidateModel`` and ``DateCandidateModel``. The learned
    ``[MISSING]`` token attends directly to all real candidates on the page,
    solving V1's static-constant ``missing_scores`` flaw.
    """

    def __init__(self, config: CandidateRankerConfig) -> None:
        super().__init__()
        self.config = config
        self.text_emb = nn.Embedding(config.text_buckets, config.text_emb_dim, padding_idx=0)
        self.in_proj = nn.Linear(config.feature_dim + config.text_emb_dim, config.d_model)
        self.in_norm = nn.LayerNorm(config.d_model)
        self.missing_token = nn.Parameter(torch.zeros(1, 1, config.d_model))
        nn.init.normal_(self.missing_token, mean=0.0, std=0.02)
        self.layers = nn.ModuleList(
            [
                PreLNTransformerBlock(
                    config.d_model, config.num_heads, config.ffn_dim, dropout=config.dropout
                )
                for _ in range(config.num_layers)
            ]
        )
        self.out_norm = nn.LayerNorm(config.d_model)
        self.score_head = nn.Linear(config.d_model, 1)

    def forward(
        self,
        features: torch.Tensor,
        text_tokens: torch.Tensor,
        valid_mask: torch.Tensor | None = None,
    ) -> torch.Tensor:
        """Return logits of shape ``[B, C + 1]`` where index ``C`` is ``[MISSING]``."""
        bsz = features.shape[0]
        if features.shape[1] == 0:
            missing = self.missing_token.expand(bsz, -1, -1)
            for layer in self.layers:
                missing = layer(missing, None)
            return self.score_head(self.out_norm(missing)).squeeze(-1)

        txt = _mean_embed(self.text_emb, text_tokens)
        h = F.gelu(self.in_norm(self.in_proj(torch.cat((features, txt), dim=-1))))
        missing = self.missing_token.expand(bsz, -1, -1)
        seq = torch.cat((h, missing), dim=1)  # [B, C + 1, D]

        if valid_mask is not None:
            ones = torch.ones((bsz, 1), dtype=torch.bool, device=valid_mask.device)
            full_mask = torch.cat((valid_mask, ones), dim=1)
        else:
            full_mask = None

        for layer in self.layers:
            seq = layer(seq, full_mask)

        logits = self.score_head(self.out_norm(seq)).squeeze(-1)  # [B, C + 1]
        if valid_mask is not None:
            pad_mask = ~full_mask  # type: ignore[operator]
            logits = logits.masked_fill(pad_mask, -1e9)
        return logits


@dataclass(frozen=True, slots=True)
class AuthorModelConfig:
    feature_dim: int = 80
    name_buckets: int = 1024
    context_buckets: int = 4096
    name_emb_dim: int = 4
    emb_dim: int = 12
    d_model: int = 64
    num_heads: int = 4
    ffn_dim: int = 128
    num_layers: int = 2
    dropout: float = 0.20
    name_emb_dropout: float = 0.65


class AuthorCandidateClassifier(nn.Module):
    """Cross-candidate Set Transformer outputting binary ``P(is_author)`` per candidate.

    Handles 0, 1, or N authors across any DOM layout (multiple sibling divs,
    comma-delimited lists, disparate parents, or `<head>` metadata). Also
    includes a learned ``[PAGE]`` summary token whose output predicts page-level
    ``has_authors`` while attending across all candidates.
    """

    def __init__(self, config: AuthorModelConfig | None = None) -> None:
        super().__init__()
        self.config = config or AuthorModelConfig()
        c = self.config
        self.name_emb = nn.Embedding(c.name_buckets, c.name_emb_dim, padding_idx=0)
        self.name_drop = nn.Dropout(c.name_emb_dropout)
        self.ctx_emb = nn.Embedding(c.context_buckets, c.emb_dim, padding_idx=0)
        self.in_proj = nn.Linear(c.feature_dim + c.name_emb_dim + c.emb_dim, c.d_model)
        self.in_norm = nn.LayerNorm(c.d_model)
        self.page_token = nn.Parameter(torch.zeros(1, 1, c.d_model))
        nn.init.normal_(self.page_token, mean=0.0, std=0.02)
        self.layers = nn.ModuleList(
            [
                PreLNTransformerBlock(
                    c.d_model, c.num_heads, c.ffn_dim, dropout=c.dropout
                )
                for _ in range(c.num_layers)
            ]
        )
        self.out_norm = nn.LayerNorm(c.d_model)
        self.candidate_head = nn.Linear(c.d_model, 1)
        self.has_authors_head = nn.Linear(c.d_model, 1)

    def forward(
        self,
        features: torch.Tensor,
        name_tokens: torch.Tensor,
        context_tokens: torch.Tensor,
        valid_mask: torch.Tensor | None = None,
    ) -> tuple[torch.Tensor, torch.Tensor]:
        """Return ``(candidate_logits [B, C], has_authors_logits [B])``."""
        bsz = features.shape[0]
        if features.shape[1] == 0:
            page = self.page_token.expand(bsz, -1, -1)
            for layer in self.layers:
                page = layer(page, None)
            page_out = self.out_norm(page)[:, 0, :]
            empty = torch.empty((bsz, 0), dtype=features.dtype, device=features.device)
            return empty, self.has_authors_head(page_out).squeeze(-1)

        n_emb = self.name_drop(_mean_embed(self.name_emb, name_tokens))
        c_emb = _mean_embed(self.ctx_emb, context_tokens)
        h = F.gelu(self.in_norm(self.in_proj(torch.cat((features, n_emb, c_emb), dim=-1))))
        page = self.page_token.expand(bsz, -1, -1)
        seq = torch.cat((h, page), dim=1)  # [B, C + 1, D]

        if valid_mask is not None:
            ones = torch.ones((bsz, 1), dtype=torch.bool, device=valid_mask.device)
            full_mask = torch.cat((valid_mask, ones), dim=1)
        else:
            full_mask = None

        for layer in self.layers:
            seq = layer(seq, full_mask)

        out = self.out_norm(seq)
        cand_logits = self.candidate_head(out[:, :-1, :]).squeeze(-1)  # [B, C]
        has_auth_logits = self.has_authors_head(out[:, -1, :]).squeeze(-1)  # [B]
        return cand_logits, has_auth_logits


def count_parameters(model: nn.Module) -> int:
    return sum(p.numel() for p in model.parameters())


def export_bundle_npz(
    path: str | Path,
    *,
    body_model: BodyBlockModel | list[BodyBlockModel],
    title_model: CandidateSetRanker | list[CandidateSetRanker],
    date_model: CandidateSetRanker | list[CandidateSetRanker],
    author_model: AuthorCandidateClassifier | list[AuthorCandidateClassifier],
    normalizers: dict[str, dict[str, np.ndarray]],
    thresholds: dict[str, float],
    gbdt_arrays: dict[str, np.ndarray] | None = None,
    blend_weights: dict[str, float] | None = None,
    metadata: dict[str, Any] | None = None,
    fp16: bool = True,
) -> int:
    """Export all four models (single or K-seed ensemble) + normalizers into a `.npz`.

    The exported bundle contains ZERO PyTorch objects and can be loaded directly
    by pure NumPy (`runtime.py`) or converted into the JS binary weight pack.
    Returns the final file size in bytes.
    """
    import json

    arrays: dict[str, np.ndarray] = {}
    dtype = np.float16 if fp16 else np.float32

    def _as_list(m: Any) -> list[Any]:
        return m if isinstance(m, list) else [m]

    groups = {
        "body": _as_list(body_model),
        "title": _as_list(title_model),
        "date": _as_list(date_model),
        "author": _as_list(author_model),
    }

    ensemble_sizes: dict[str, int] = {}
    for prefix, mods in groups.items():
        ensemble_sizes[prefix] = len(mods)
        for m_idx, mod in enumerate(mods):
            key_pfx = prefix if len(mods) == 1 else f"{prefix}_m{m_idx}"
            for name, tensor in mod.state_dict().items():
                arr = tensor.detach().cpu().numpy()
                if fp16 and arr.ndim >= 2:
                    arr = arr.astype(dtype)
                else:
                    arr = arr.astype(np.float32)
                arrays[f"{key_pfx}.{name}"] = arr

    for norm_name, stats in normalizers.items():
        arrays[f"norm.{norm_name}.mean"] = np.asarray(stats["mean"], dtype=np.float32)
        arrays[f"norm.{norm_name}.std"] = np.asarray(stats["std"], dtype=np.float32)

    gbdt_groups: list[str] = []
    if gbdt_arrays:
        for k, arr in gbdt_arrays.items():
            arrays[f"gbdt.{k}"] = np.asarray(arr)
        gbdt_groups = sorted({k.split(".", 1)[0] for k in gbdt_arrays})

    manifest = {
        "schema_version": "v2-semantic-3.0" if gbdt_groups else "v2-semantic-2.0",
        "fp16_weights": fp16,
        "ensemble_sizes": ensemble_sizes,
        "author_uses_stage1": int(groups["author"][0].config.feature_dim) > 70,
        "gbdt_groups": gbdt_groups,
        "blend_weights": {k: float(v) for k, v in (blend_weights or {}).items()},
        "configs": {
            "body": asdict(groups["body"][0].config),
            "title": asdict(groups["title"][0].config),
            "date": asdict(groups["date"][0].config),
            "author": asdict(groups["author"][0].config),
        },
        "thresholds": {k: float(v) for k, v in thresholds.items()},
        "metadata": metadata or {},
    }
    arrays["__manifest_json__"] = np.asarray(json.dumps(manifest, sort_keys=True))

    out_path = Path(path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(out_path, **arrays)
    return out_path.stat().st_size
