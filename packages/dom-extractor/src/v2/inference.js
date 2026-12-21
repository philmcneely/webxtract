/**
 * Zero-dependency pure-JS Float32Array inference runtime for V2 Hybrid models
 * (Dilated ResConv1d + Pre-LN Set Transformers + Dense Flat GBDT ensembles).
 * Matches `eng_universe/extraction/v2/runtime.py` & `gbdt.py` to < 1e-4.
 */

const INV_SQRT2 = 0.7071067811865475;

function sigmoidScalar(x) {
  const c = x < -30 ? -30 : x > 30 ? 30 : x;
  return 1 / (1 + Math.exp(-c));
}

function geluInPlace(arr) {
  for (let i = 0; i < arr.length; i += 1) {
    const x = arr[i];
    const z = x * INV_SQRT2;
    const sign = z < 0 ? -1 : z > 0 ? 1 : 0;
    const az = Math.abs(z);
    const t = 1 / (1 + 0.3275911 * az);
    const poly =
      ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
    const erfZ = sign * (1 - poly * Math.exp(-az * az));
    arr[i] = 0.5 * x * (1 + erfZ);
  }
  return arr;
}

function softmax1D(logits) {
  const n = logits.length;
  const out = new Float32Array(n);
  let mx = -Infinity;
  for (let i = 0; i < n; i += 1) if (logits[i] > mx) mx = logits[i];
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    const s = logits[i] - mx;
    const e = Math.exp(s < -50 ? -50 : s);
    out[i] = e;
    sum += e;
  }
  const denom = sum > 1e-12 ? sum : 1e-12;
  for (let i = 0; i < n; i += 1) out[i] /= denom;
  return out;
}

function layerNormRows(x, rows, dim, w, b, eps = 1e-5) {
  const out = new Float32Array(rows * dim);
  for (let r = 0; r < rows; r += 1) {
    const base = r * dim;
    let mean = 0;
    for (let j = 0; j < dim; j += 1) mean += x[base + j];
    mean /= dim;
    let v = 0;
    for (let j = 0; j < dim; j += 1) {
      const d = x[base + j] - mean;
      v += d * d;
    }
    const inv = 1 / Math.sqrt(v / dim + eps);
    for (let j = 0; j < dim; j += 1) {
      out[base + j] = (x[base + j] - mean) * inv * w[j] + b[j];
    }
  }
  return out;
}

function linearRows(x, rows, inDim, weight, bias, outDim) {
  const out = new Float32Array(rows * outDim);
  for (let r = 0; r < rows; r += 1) {
    const xOff = r * inDim;
    const oOff = r * outDim;
    for (let o = 0; o < outDim; o += 1) {
      let acc = bias[o];
      const wOff = o * inDim;
      for (let i = 0; i < inDim; i += 1) acc += x[xOff + i] * weight[wOff + i];
      out[oOff + o] = acc;
    }
  }
  return out;
}

function meanEmbed(table, embDim, tokenIds, rows, tokLen) {
  const out = new Float32Array(rows * embDim);
  for (let r = 0; r < rows; r += 1) {
    const tOff = r * tokLen;
    const oOff = r * embDim;
    let count = 0;
    for (let k = 0; k < tokLen; k += 1) {
      const id = tokenIds[tOff + k];
      if (id === 0) continue;
      count += 1;
      const eOff = id * embDim;
      for (let d = 0; d < embDim; d += 1) out[oOff + d] += table[eOff + d];
    }
    if (count > 1) {
      const inv = 1 / count;
      for (let d = 0; d < embDim; d += 1) out[oOff + d] *= inv;
    }
  }
  return out;
}

function normalizeFlat(arr, rows, dim, mean, std, clip = 8.0) {
  const out = new Float32Array(rows * dim);
  for (let r = 0; r < rows; r += 1) {
    const off = r * dim;
    for (let j = 0; j < dim; j += 1) {
      let v = Math.fround(Math.fround(arr[off + j] - mean[j]) / std[j]);
      if (v < -clip) v = -clip;
      else if (v > clip) v = clip;
      out[off + j] = v;
    }
  }
  return out;
}

function dwConv1dK3(x, length, dim, weight, bias, dilation) {
  const out = new Float32Array(length * dim);
  for (let i = 0; i < length; i += 1) {
    const oOff = i * dim;
    const hasLeft = i >= dilation;
    const hasRight = i + dilation < length;
    const lOff = (i - dilation) * dim;
    const rOff = (i + dilation) * dim;
    for (let d = 0; d < dim; d += 1) {
      const wBase = d * 3;
      let acc = bias[d] + x[oOff + d] * weight[wBase + 1];
      if (hasLeft) acc += x[lOff + d] * weight[wBase];
      if (hasRight) acc += x[rOff + d] * weight[wBase + 2];
      out[oOff + d] = acc;
    }
  }
  return out;
}

function transformerBlock(x, seqLen, dim, ffnDim, numHeads, weights, prefix) {
  const headDim = dim / numHeads;
  const scale = 1 / Math.sqrt(headDim);
  const h = layerNormRows(x, seqLen, dim, weights[`${prefix}.norm1.weight`], weights[`${prefix}.norm1.bias`]);
  const q = linearRows(h, seqLen, dim, weights[`${prefix}.q_proj.weight`], weights[`${prefix}.q_proj.bias`], dim);
  const k = linearRows(h, seqLen, dim, weights[`${prefix}.k_proj.weight`], weights[`${prefix}.k_proj.bias`], dim);
  const v = linearRows(h, seqLen, dim, weights[`${prefix}.v_proj.weight`], weights[`${prefix}.v_proj.bias`], dim);

  const attnOut = new Float32Array(seqLen * dim);
  const scores = new Float32Array(seqLen);
  for (let hd = 0; hd < numHeads; hd += 1) {
    const hOff = hd * headDim;
    for (let i = 0; i < seqLen; i += 1) {
      const qiBase = i * dim + hOff;
      let mx = -Infinity;
      for (let j = 0; j < seqLen; j += 1) {
        const kjBase = j * dim + hOff;
        let dot = 0;
        for (let d = 0; d < headDim; d += 1) dot += q[qiBase + d] * k[kjBase + d];
        const s = dot * scale;
        scores[j] = s;
        if (s > mx) mx = s;
      }
      let sum = 0;
      for (let j = 0; j < seqLen; j += 1) {
        const d = scores[j] - mx;
        const e = Math.exp(d < -50 ? -50 : d);
        scores[j] = e;
        sum += e;
      }
      const inv = 1 / (sum > 1e-12 ? sum : 1e-12);
      const outBase = i * dim + hOff;
      for (let j = 0; j < seqLen; j += 1) {
        const p = scores[j] * inv;
        const vjBase = j * dim + hOff;
        for (let d = 0; d < headDim; d += 1) attnOut[outBase + d] += p * v[vjBase + d];
      }
    }
  }
  const proj = linearRows(attnOut, seqLen, dim, weights[`${prefix}.o_proj.weight`], weights[`${prefix}.o_proj.bias`], dim);
  const x1 = new Float32Array(seqLen * dim);
  for (let i = 0; i < x1.length; i += 1) x1[i] = x[i] + proj[i];

  const h2 = layerNormRows(x1, seqLen, dim, weights[`${prefix}.norm2.weight`], weights[`${prefix}.norm2.bias`]);
  const ff1 = geluInPlace(linearRows(h2, seqLen, dim, weights[`${prefix}.ff1.weight`], weights[`${prefix}.ff1.bias`], ffnDim));
  const ff2 = linearRows(ff1, seqLen, ffnDim, weights[`${prefix}.ff2.weight`], weights[`${prefix}.ff2.bias`], dim);
  for (let i = 0; i < x1.length; i += 1) x1[i] += ff2[i];
  return x1;
}

// ---------------------------------------------------------------------------
// Flat GBDT engine & shared feature transforms
// ---------------------------------------------------------------------------

export function predictGbdtProbs(bundle, prefix, xFlat, rows, featDim) {
  if (rows === 0) return new Float32Array(0);
  const { gbdt, shapes } = bundle;
  const nMembers = gbdt[`${prefix}.num_members`][0];
  const acc = new Float64Array(rows);
  for (let m = 0; m < nMembers; m += 1) {
    const mp = `${prefix}.m${m}`;
    const baseline = gbdt[`${mp}.baseline`][0];
    const feat = gbdt[`${mp}.feature_idx`];
    const thr = gbdt[`${mp}.threshold`];
    const left = gbdt[`${mp}.left`];
    const right = gbdt[`${mp}.right`];
    const val = gbdt[`${mp}.value`];
    const [nTrees, maxNodes] = shapes[`${mp}.feature_idx`];
    for (let r = 0; r < rows; r += 1) {
      const rOff = r * featDim;
      let raw = baseline;
      for (let t = 0; t < nTrees; t += 1) {
        const tOff = t * maxNodes;
        let idx = 0;
        while (true) {
          const f = feat[tOff + idx];
          if (f < 0) break;
          idx = xFlat[rOff + f] <= thr[tOff + idx] ? left[tOff + idx] : right[tOff + idx];
        }
        raw += val[tOff + idx];
      }
      acc[r] += sigmoidScalar(raw);
    }
  }
  const out = new Float32Array(rows);
  const inv = 1 / nMembers;
  for (let r = 0; r < rows; r += 1) out[r] = acc[r] * inv;
  return out;
}

export function buildBodyWindowFeatures(bf, length, dim, pf, pfDim) {
  const outDim = 6 * dim + pfDim;
  if (length === 0) return new Float32Array(0);
  const cs = new Float64Array((length + 1) * dim);
  for (let i = 0; i < length; i += 1) {
    const prevOff = i * dim;
    const curOff = (i + 1) * dim;
    for (let d = 0; d < dim; d += 1) cs[curOff + d] = cs[prevOff + d] + bf[prevOff + d];
  }
  const out = new Float32Array(length * outDim);
  for (let i = 0; i < length; i += 1) {
    const oOff = i * outDim;
    const bOff = i * dim;
    // bf
    for (let d = 0; d < dim; d += 1) out[oOff + d] = bf[bOff + d];
    // prev1
    if (i > 0) {
      const pOff = (i - 1) * dim;
      for (let d = 0; d < dim; d += 1) out[oOff + dim + d] = bf[pOff + d];
    }
    // next1
    if (i + 1 < length) {
      const nOff = (i + 1) * dim;
      for (let d = 0; d < dim; d += 1) out[oOff + 2 * dim + d] = bf[nOff + d];
    }
    // m5, m15, m31
    const wins = [2, 7, 15];
    for (let wi = 0; wi < 3; wi += 1) {
      const rad = wins[wi];
      const lo = Math.max(0, i - rad);
      const hi = Math.min(length, i + rad + 1);
      const cnt = hi - lo;
      const loOff = lo * dim;
      const hiOff = hi * dim;
      const dstOff = oOff + (3 + wi) * dim;
      for (let d = 0; d < dim; d += 1) out[dstOff + d] = (cs[hiOff + d] - cs[loOff + d]) / cnt;
    }
    // pf
    const pfDst = oOff + 6 * dim;
    for (let d = 0; d < pfDim; d += 1) out[pfDst + d] = pf[d];
  }
  return out;
}

export function buildBodyPass2Features(bf, length, dim, p1) {
  const outDim = dim + 10;
  if (length === 0) return new Float32Array(0);
  const cs = new Float64Array(length + 1);
  const prefMax = new Float32Array(length);
  const suffMax = new Float32Array(length);
  let pm = -Infinity;
  for (let i = 0; i < length; i += 1) {
    cs[i + 1] = cs[i] + p1[i];
    if (p1[i] > pm) pm = p1[i];
    prefMax[i] = pm;
  }
  let sm = -Infinity;
  for (let i = length - 1; i >= 0; i -= 1) {
    if (p1[i] > sm) sm = p1[i];
    suffMax[i] = sm;
  }
  const out = new Float32Array(length * outDim);
  for (let i = 0; i < length; i += 1) {
    const oOff = i * outDim;
    const bOff = i * dim;
    for (let d = 0; d < dim; d += 1) out[oOff + d] = bf[bOff + d];
    const lo5 = Math.max(0, i - 2);
    const hi5 = Math.min(length, i + 3);
    const lo15 = Math.max(0, i - 7);
    const hi15 = Math.min(length, i + 8);
    out[oOff + dim + 0] = p1[i];
    out[oOff + dim + 1] = i > 0 ? p1[i - 1] : 0;
    out[oOff + dim + 2] = i + 1 < length ? p1[i + 1] : 0;
    out[oOff + dim + 3] = i >= 2 ? p1[i - 2] : 0;
    out[oOff + dim + 4] = i + 2 < length ? p1[i + 2] : 0;
    out[oOff + dim + 5] = (cs[hi5] - cs[lo5]) / (hi5 - lo5);
    out[oOff + dim + 6] = (cs[hi15] - cs[lo15]) / (hi15 - lo15);
    out[oOff + dim + 7] = prefMax[i];
    out[oOff + dim + 8] = suffMax[i];
    out[oOff + dim + 9] = Math.min(prefMax[i], suffMax[i]);
  }
  return out;
}

export function buildCandidateRelFeatures(xFlat, rows, dim) {
  const outDim = dim * 3 + 2;
  if (rows === 0) return new Float32Array(0);
  const mean = new Float64Array(dim);
  const mx = new Float32Array(dim).fill(-Infinity);
  for (let r = 0; r < rows; r += 1) {
    const off = r * dim;
    for (let d = 0; d < dim; d += 1) {
      const v = xFlat[off + d];
      mean[d] += v;
      if (v > mx[d]) mx[d] = v;
    }
  }
  for (let d = 0; d < dim; d += 1) mean[d] /= rows;
  const out = new Float32Array(rows * outDim);
  const isOnly = rows === 1 ? 1.0 : 0.0;
  for (let r = 0; r < rows; r += 1) {
    const off = r * dim;
    const oOff = r * outDim;
    for (let d = 0; d < dim; d += 1) {
      const v = xFlat[off + d];
      out[oOff + d] = v;
      out[oOff + dim + d] = v - mean[d];
      out[oOff + 2 * dim + d] = v - mx[d];
    }
    out[oOff + 3 * dim] = rows;
    out[oOff + 3 * dim + 1] = isOnly;
  }
  return out;
}

export function buildAuthorPass2Features(s2Flat, rows, dim, candBlockIndices, p1) {
  const outDim = dim + 10;
  if (rows === 0) return new Float32Array(0);
  let maxP1 = -Infinity;
  let maxVisHuman = 0;
  let nGe50 = 0;
  const sorted = Array.from(p1).sort((a, b) => a - b);
  const secondP1 = rows >= 2 ? sorted[rows - 2] : 0;
  for (let i = 0; i < rows; i += 1) {
    const p = p1[i];
    if (p > maxP1) maxP1 = p;
    if (p >= 0.5) nGe50 += 1;
    if (s2Flat[i * dim + 0] > 0.5 && s2Flat[i * dim + 52] < 0.5 && p > maxVisHuman) {
      maxVisHuman = p;
    }
  }
  const blkSets = candBlockIndices.map((arr) => new Set(arr));
  const out = new Float32Array(rows * outDim);
  for (let i = 0; i < rows; i += 1) {
    const sOff = i * dim;
    const oOff = i * outDim;
    for (let d = 0; d < dim; d += 1) out[oOff + d] = s2Flat[sOff + d];
    const pi = p1[i];
    let sameMax = 0;
    let nearMax = 0;
    let rankCnt = 0;
    const biArr = candBlockIndices[i];
    for (let j = 0; j < rows; j += 1) {
      if (p1[j] > pi) rankCnt += 1;
      if (j === i) continue;
      const bjArr = candBlockIndices[j];
      if (biArr.length > 0 && bjArr.length > 0) {
        let shares = false;
        let minDist = Infinity;
        for (let a = 0; a < biArr.length; a += 1) {
          if (blkSets[j].has(biArr[a])) shares = true;
          for (let b = 0; b < bjArr.length; b += 1) {
            const dist = Math.abs(biArr[a] - bjArr[b]);
            if (dist < minDist) minDist = dist;
          }
        }
        if (shares && p1[j] > sameMax) sameMax = p1[j];
        if (minDist <= 2 && p1[j] > nearMax) nearMax = p1[j];
      }
    }
    out[oOff + dim + 0] = pi;
    out[oOff + dim + 1] = maxP1;
    out[oOff + dim + 2] = pi - maxP1;
    out[oOff + dim + 3] = pi >= maxP1 - 1e-6 ? 1 : 0;
    out[oOff + dim + 4] = pi - secondP1;
    out[oOff + dim + 5] = maxVisHuman;
    out[oOff + dim + 6] = nGe50;
    out[oOff + dim + 7] = sameMax;
    out[oOff + dim + 8] = nearMax;
    out[oOff + dim + 9] = rankCnt / Math.max(1, rows - 1);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Neural + Hybrid model runners
// ---------------------------------------------------------------------------

function prefixes(bundle, group) {
  const k = bundle.manifest.ensemble_sizes?.[group] ?? 1;
  return k === 1 ? [group] : Array.from({ length: k }, (_, i) => `${group}_m${i}`);
}

function runBodySingle(bundle, bfNorm, blockTokens, pfNorm, numBlocks, pfxRoot) {
  const cfg = bundle.manifest.configs.body;
  const w = bundle.weights;
  const bDim = cfg.block_feature_dim;
  const pDim = cfg.page_feature_dim;
  const embDim = cfg.text_emb_dim;
  const hDim = cfg.hidden_dim;
  const tokLen = blockTokens.length / Math.max(1, numBlocks);

  const txt = meanEmbed(w[`${pfxRoot}.text_emb.weight`], embDim, blockTokens, numBlocks, tokLen);
  const inCat = new Float32Array(numBlocks * (bDim + embDim));
  for (let i = 0; i < numBlocks; i += 1) {
    inCat.set(bfNorm.subarray(i * bDim, (i + 1) * bDim), i * (bDim + embDim));
    inCat.set(txt.subarray(i * embDim, (i + 1) * embDim), i * (bDim + embDim) + bDim);
  }
  let h = geluInPlace(
    layerNormRows(
      linearRows(inCat, numBlocks, bDim + embDim, w[`${pfxRoot}.in_proj.weight`], w[`${pfxRoot}.in_proj.bias`], hDim),
      numBlocks,
      hDim,
      w[`${pfxRoot}.in_norm.weight`],
      w[`${pfxRoot}.in_norm.bias`]
    )
  );

  const dilations = cfg.dilations;
  for (let idx = 0; idx < dilations.length; idx += 1) {
    const pfx = `${pfxRoot}.blocks.${idx}`;
    const hn = layerNormRows(h, numBlocks, hDim, w[`${pfx}.norm.weight`], w[`${pfx}.norm.bias`]);
    const hc = dwConv1dK3(hn, numBlocks, hDim, w[`${pfx}.dw_conv.weight`], w[`${pfx}.dw_conv.bias`], dilations[idx]);
    const pw1OutDim = w[`${pfx}.pw1.bias`].length;
    const hf1 = geluInPlace(linearRows(hc, numBlocks, hDim, w[`${pfx}.pw1.weight`], w[`${pfx}.pw1.bias`], pw1OutDim));
    const hf2 = linearRows(hf1, numBlocks, pw1OutDim, w[`${pfx}.pw2.weight`], w[`${pfx}.pw2.bias`], hDim);
    for (let i = 0; i < h.length; i += 1) h[i] += hf2[i];
  }

  const attnLogits = linearRows(h, numBlocks, hDim, w[`${pfxRoot}.pool_attn.weight`], w[`${pfxRoot}.pool_attn.bias`], 1);
  const attnW = softmax1D(attnLogits);
  const attnPool = new Float32Array(hDim);
  const meanPool = new Float32Array(hDim);
  for (let i = 0; i < numBlocks; i += 1) {
    const aw = attnW[i];
    const off = i * hDim;
    for (let d = 0; d < hDim; d += 1) {
      attnPool[d] += h[off + d] * aw;
      meanPool[d] += h[off + d];
    }
  }
  for (let d = 0; d < hDim; d += 1) meanPool[d] /= numBlocks;

  const fuseInDim = hDim * 2 + pDim;
  const fuseIn = new Float32Array(numBlocks * fuseInDim);
  for (let i = 0; i < numBlocks; i += 1) {
    const o = i * fuseInDim;
    fuseIn.set(h.subarray(i * hDim, (i + 1) * hDim), o);
    fuseIn.set(attnPool, o + hDim);
    fuseIn.set(pfNorm, o + 2 * hDim);
  }
  const fused = geluInPlace(
    layerNormRows(
      linearRows(fuseIn, numBlocks, fuseInDim, w[`${pfxRoot}.global_fuse.0.weight`], w[`${pfxRoot}.global_fuse.0.bias`], hDim),
      numBlocks,
      hDim,
      w[`${pfxRoot}.global_fuse.1.weight`],
      w[`${pfxRoot}.global_fuse.1.bias`]
    )
  );
  const blockLogits = linearRows(fused, numBlocks, hDim, w[`${pfxRoot}.block_head.weight`], w[`${pfxRoot}.block_head.bias`], 1);
  const blockProbs = new Float32Array(numBlocks);
  for (let i = 0; i < numBlocks; i += 1) blockProbs[i] = sigmoidScalar(blockLogits[i]);

  const pageIn = new Float32Array(hDim * 2 + pDim);
  pageIn.set(attnPool, 0);
  pageIn.set(meanPool, hDim);
  pageIn.set(pfNorm, hDim * 2);
  const phDim = w[`${pfxRoot}.page_head.0.bias`].length;
  const ph = geluInPlace(
    layerNormRows(
      linearRows(pageIn, 1, pageIn.length, w[`${pfxRoot}.page_head.0.weight`], w[`${pfxRoot}.page_head.0.bias`], phDim),
      1,
      phDim,
      w[`${pfxRoot}.page_head.1.weight`],
      w[`${pfxRoot}.page_head.1.bias`]
    )
  );
  const artLogit = linearRows(ph, 1, phDim, w[`${pfxRoot}.page_head.4.weight`], w[`${pfxRoot}.page_head.4.bias`], 1)[0];
  return { blockProbs, isArticleProb: sigmoidScalar(artLogit) };
}

export function runBodyHybrid(bundle, blockFeatures, blockTokens, pageFeatures, numBlocks) {
  const bDim = bundle.manifest.configs.body.block_feature_dim;
  const pDim = bundle.manifest.configs.body.page_feature_dim;
  const pfNorm = normalizeFlat(pageFeatures, 1, pDim, bundle.norms.body_page.mean, bundle.norms.body_page.std);
  if (numBlocks === 0) return { blockProbs: new Float32Array(0), isArticleProb: 0 };
  const bfNorm = normalizeFlat(blockFeatures, numBlocks, bDim, bundle.norms.body_block.mean, bundle.norms.body_block.std);

  const pfxs = prefixes(bundle, "body");
  const nnBlock = new Float32Array(numBlocks);
  let nnArt = 0;
  for (const pfx of pfxs) {
    const r = runBodySingle(bundle, bfNorm, blockTokens, pfNorm, numBlocks, pfx);
    for (let i = 0; i < numBlocks; i += 1) nnBlock[i] += r.blockProbs[i];
    nnArt += r.isArticleProb;
  }
  const inv = 1 / pfxs.length;
  for (let i = 0; i < numBlocks; i += 1) nnBlock[i] *= inv;
  nnArt *= inv;

  const gbdtGroups = new Set(bundle.manifest.gbdt_groups ?? []);
  const bw = bundle.manifest.blend_weights ?? {};

  let finalArt = nnArt;
  if (gbdtGroups.has("is_article")) {
    const gbArt = predictGbdtProbs(bundle, "is_article", pfNorm, 1, pDim)[0];
    const wa = bw.is_article_gbdt ?? 0.35;
    finalArt = wa * gbArt + (1 - wa) * nnArt;
  }

  let finalBlock = nnBlock;
  if (gbdtGroups.has("body_p1")) {
    const winX = buildBodyWindowFeatures(bfNorm, numBlocks, bDim, pfNorm, pDim);
    const gbP1 = predictGbdtProbs(bundle, "body_p1", winX, numBlocks, 6 * bDim + pDim);
    let gbBp = gbP1;
    if (gbdtGroups.has("body_p2")) {
      const p2X = buildBodyPass2Features(bfNorm, numBlocks, bDim, gbP1);
      gbBp = predictGbdtProbs(bundle, "body_p2", p2X, numBlocks, bDim + 10);
    }
    const wb = bw.body_gbdt ?? 0.5;
    finalBlock = new Float32Array(numBlocks);
    for (let i = 0; i < numBlocks; i += 1) finalBlock[i] = wb * gbBp[i] + (1 - wb) * nnBlock[i];
  }
  return { blockProbs: finalBlock, isArticleProb: finalArt };
}

function runRankerSingle(bundle, group, pfxRoot, normName, features, tokens, numCands) {
  const cfg = bundle.manifest.configs[group];
  const w = bundle.weights;
  const fDim = cfg.feature_dim;
  const embDim = cfg.text_emb_dim;
  const dModel = cfg.d_model;
  const ffnDim = cfg.ffn_dim;
  const numHeads = cfg.num_heads;
  const numLayers = cfg.num_layers;
  const missingTok = w[`${pfxRoot}.missing_token`];

  const seqLen = numCands + 1;
  let seq = new Float32Array(seqLen * dModel);
  if (numCands > 0) {
    const nf = normalizeFlat(features, numCands, fDim, bundle.norms[normName].mean, bundle.norms[normName].std);
    const tokLen = tokens.length / numCands;
    const txt = meanEmbed(w[`${pfxRoot}.text_emb.weight`], embDim, tokens, numCands, tokLen);
    const inCat = new Float32Array(numCands * (fDim + embDim));
    for (let i = 0; i < numCands; i += 1) {
      inCat.set(nf.subarray(i * fDim, (i + 1) * fDim), i * (fDim + embDim));
      inCat.set(txt.subarray(i * embDim, (i + 1) * embDim), i * (fDim + embDim) + fDim);
    }
    const h = geluInPlace(
      layerNormRows(
        linearRows(inCat, numCands, fDim + embDim, w[`${pfxRoot}.in_proj.weight`], w[`${pfxRoot}.in_proj.bias`], dModel),
        numCands,
        dModel,
        w[`${pfxRoot}.in_norm.weight`],
        w[`${pfxRoot}.in_norm.bias`]
      )
    );
    seq.set(h, 0);
  }
  seq.set(missingTok, numCands * dModel);

  for (let l = 0; l < numLayers; l += 1) {
    seq = transformerBlock(seq, seqLen, dModel, ffnDim, numHeads, w, `${pfxRoot}.layers.${l}`);
  }
  const out = layerNormRows(seq, seqLen, dModel, w[`${pfxRoot}.out_norm.weight`], w[`${pfxRoot}.out_norm.bias`]);
  const logits = linearRows(out, seqLen, dModel, w[`${pfxRoot}.score_head.weight`], w[`${pfxRoot}.score_head.bias`], 1);
  return softmax1D(logits);
}

export function runRanker(bundle, group, normName, features, tokens, numCands) {
  const pfxs = prefixes(bundle, group);
  if (pfxs.length === 1) return runRankerSingle(bundle, group, pfxs[0], normName, features, tokens, numCands);
  const acc = new Float32Array(numCands + 1);
  for (const pfx of pfxs) {
    const p = runRankerSingle(bundle, group, pfx, normName, features, tokens, numCands);
    for (let i = 0; i < acc.length; i += 1) acc[i] += p[i];
  }
  const inv = 1 / pfxs.length;
  for (let i = 0; i < acc.length; i += 1) acc[i] *= inv;
  return acc;
}

export function runDateHybrid(bundle, features, tokens, numCands) {
  const nnProbs = runRanker(bundle, "date", "date", features, tokens, numCands);
  const gbdtGroups = new Set(bundle.manifest.gbdt_groups ?? []);
  if (!gbdtGroups.has("date") || numCands === 0) return nnProbs;

  const fDim = bundle.manifest.configs.date.feature_dim;
  const dfNorm = normalizeFlat(features, numCands, fDim, bundle.norms.date.mean, bundle.norms.date.std);
  const relX = buildCandidateRelFeatures(dfNorm, numCands, fDim);
  const gbProbs = predictGbdtProbs(bundle, "date", relX, numCands, fDim * 3 + 2);
  const wd = bundle.manifest.blend_weights?.date_gbdt ?? 0.55;
  const out = new Float32Array(numCands + 1);
  let maxGb = 0;
  for (let i = 0; i < numCands; i += 1) {
    if (gbProbs[i] > maxGb) maxGb = gbProbs[i];
    out[i] = wd * gbProbs[i] + (1 - wd) * nnProbs[i];
  }
  const gbMiss = Math.max(0, 1 - maxGb);
  out[numCands] = wd * gbMiss + (1 - wd) * nnProbs[numCands];
  return out;
}

function runAuthorSingle(bundle, s2Features, nameTokens, ctxTokens, numCands, pfxRoot) {
  const cfg = bundle.manifest.configs.author;
  const w = bundle.weights;
  const fDim = cfg.feature_dim;
  const nEmbDim = cfg.name_emb_dim;
  const cEmbDim = cfg.emb_dim;
  const dModel = cfg.d_model;
  const ffnDim = cfg.ffn_dim;
  const numHeads = cfg.num_heads;
  const numLayers = cfg.num_layers;
  const pageTok = w[`${pfxRoot}.page_token`];

  if (numCands === 0) return new Float32Array(0);
  const nf = normalizeFlat(s2Features, numCands, fDim, bundle.norms.author.mean, bundle.norms.author.std);
  const nTokLen = nameTokens.length / numCands;
  const cTokLen = ctxTokens.length / numCands;
  const nEmb = meanEmbed(w[`${pfxRoot}.name_emb.weight`], nEmbDim, nameTokens, numCands, nTokLen);
  const cEmb = meanEmbed(w[`${pfxRoot}.ctx_emb.weight`], cEmbDim, ctxTokens, numCands, cTokLen);

  const inDim = fDim + nEmbDim + cEmbDim;
  const inCat = new Float32Array(numCands * inDim);
  for (let i = 0; i < numCands; i += 1) {
    const o = i * inDim;
    inCat.set(nf.subarray(i * fDim, (i + 1) * fDim), o);
    inCat.set(nEmb.subarray(i * nEmbDim, (i + 1) * nEmbDim), o + fDim);
    inCat.set(cEmb.subarray(i * cEmbDim, (i + 1) * cEmbDim), o + fDim + nEmbDim);
  }
  const h = geluInPlace(
    layerNormRows(
      linearRows(inCat, numCands, inDim, w[`${pfxRoot}.in_proj.weight`], w[`${pfxRoot}.in_proj.bias`], dModel),
      numCands,
      dModel,
      w[`${pfxRoot}.in_norm.weight`],
      w[`${pfxRoot}.in_norm.bias`]
    )
  );
  const seqLen = numCands + 1;
  let seq = new Float32Array(seqLen * dModel);
  seq.set(h, 0);
  seq.set(pageTok, numCands * dModel);
  for (let l = 0; l < numLayers; l += 1) {
    seq = transformerBlock(seq, seqLen, dModel, ffnDim, numHeads, w, `${pfxRoot}.layers.${l}`);
  }
  const out = layerNormRows(seq, seqLen, dModel, w[`${pfxRoot}.out_norm.weight`], w[`${pfxRoot}.out_norm.bias`]);
  const logits = linearRows(
    out.subarray(0, numCands * dModel),
    numCands,
    dModel,
    w[`${pfxRoot}.candidate_head.weight`],
    w[`${pfxRoot}.candidate_head.bias`],
    1
  );
  const probs = new Float32Array(numCands);
  for (let i = 0; i < numCands; i += 1) probs[i] = sigmoidScalar(logits[i]);
  return probs;
}

export function runAuthorHybrid(bundle, s2Features, nameTokens, ctxTokens, candBlockIndices, numCands) {
  if (numCands === 0) return new Float32Array(0);
  const pfxs = prefixes(bundle, "author");
  const nnProbs = new Float32Array(numCands);
  for (const pfx of pfxs) {
    const p = runAuthorSingle(bundle, s2Features, nameTokens, ctxTokens, numCands, pfx);
    for (let i = 0; i < numCands; i += 1) nnProbs[i] += p[i];
  }
  const inv = 1 / pfxs.length;
  for (let i = 0; i < numCands; i += 1) nnProbs[i] *= inv;

  const gbdtGroups = new Set(bundle.manifest.gbdt_groups ?? []);
  if (!gbdtGroups.has("author_p1")) return nnProbs;

  const fDim = bundle.manifest.configs.author.feature_dim;
  const relX = buildCandidateRelFeatures(s2Features, numCands, fDim);
  const gbP1 = predictGbdtProbs(bundle, "author_p1", relX, numCands, fDim * 3 + 2);
  let gbA = gbP1;
  if (gbdtGroups.has("author_p2")) {
    const p2X = buildAuthorPass2Features(s2Features, numCands, fDim, candBlockIndices, gbP1);
    gbA = predictGbdtProbs(bundle, "author_p2", p2X, numCands, fDim + 10);
  }
  const wa = bundle.manifest.blend_weights?.author_gbdt ?? 0.5;
  const out = new Float32Array(numCands);
  for (let i = 0; i < numCands; i += 1) out[i] = wa * gbA[i] + (1 - wa) * nnProbs[i];
  return out;
}
