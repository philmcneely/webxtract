import { augment, geometry } from "./geometry.js";
import {
  buildAuthorPass2Features as pass2,
  buildCandidateRelFeatures as rel,
  buildBodyWindowFeatures as win,
} from "./inference.js";
import { readFileSync } from "node:fs";
const bytes = readFileSync(new URL("./tiny.bin", import.meta.url));
const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const scratch = new DataView(new ArrayBuffer(4));
let ptr = 0;
function u16() {
  ptr += 2;
  return view.getUint16(ptr - 2, true);
}
function f32() {
  ptr += 4;
  return view.getFloat32(ptr - 4, true);
}
// Flatten each forest once. A left child follows its parent in preorder.
// Right jumps and feature offsets fit into 16 bits for this checkpoint.
function model() {
  const bias = f32(),
    count = u16(),
    roots = new Uint16Array(count);
  const feature = [],
    value = [],
    jump = [];
  function unpack() {
    const i = feature.length,
      f = u16();
    if (f >= 32768) {
      feature.push(-1);
      value.push((f - 49152) / 4096);
      jump.push(0);
    } else {
      scratch.setUint32(0, (((f >>> 9) << 16) | u16()) << 10);
      feature.push(f & 511);
      value.push(scratch.getFloat32(0));
      jump.push(0);
      unpack();
      jump[i] = unpack();
    }
    return i;
  }
  for (let i = 0; i < count; i++) roots[i] = unpack();
  const ix = Int16Array.from(feature),
    threshold = Float32Array.from(value),
    right = Uint16Array.from(jump);
  return (x, n) => {
    const out = new Float32Array(n),
      stride = x.length / n;
    for (let i = 0; i < n; i++) {
      let s = bias,
        base = i * stride;
      for (let k = 0; k < count; k++) {
        let t = roots[k];
        while (ix[t] >= 0)
          t = x[base + ix[t]] <= threshold[t] ? t + 1 : right[t];
        s += threshold[t];
      }
      out[i] = 1 / (1 + Math.exp(-s));
    }
    return out;
  };
}
export const limits = {
  is_article: f32(),
  body_block: f32(),
  date_missing: f32(),
  author: f32(),
};
const article = model(),
  title = model(),
  date = model(),
  body = model(),
  author = model(),
  author2 = model(),
  presence = model();
if (ptr !== bytes.length) throw Error("Invalid tiny checkpoint");
export function runBodyHybrid(b, x, _, p, n, blocks) {
  return {
    blockProbs: body(augment(win(x, n, 69, p, 24), geometry(blocks)), n),
    isArticleProb: n ? article(p, 1)[0] : 0,
  };
}
export function runRanker(b, g, s, x, _, n) {
  return title(rel(x, n, 44), n);
}
export function runDateHybrid(b, x, _, n) {
  const a = new Float32Array(n + 1);
  a.set(date(rel(x, n, 52), n));
  a[n] = 1 - Math.max(...a);
  return a;
}

export function runAuthorHybrid(b, x, t, c, i, n) {
  const p = author(rel(x, n, 80), n);
  const scores = author2(pass2(x, n, 80, i, p), n);
  // The presence model sees the strongest candidate and pooled evidence
  // across all candidates, including those below the output threshold.
  const z = new Float32Array(166);
  if (n) {
    let top = 0,
      second = 0;
    for (let k = 0; k < n; k++) {
      if (p[k] > p[top]) {
        second = p[top];
        top = k;
      } else if (k !== top) second = Math.max(second, p[k]);
      for (let j = 0; j < 80; j++)
        z[80 + j] = k ? Math.max(z[80 + j], x[k * 80 + j]) : x[j];
      z[164] += +(p[k] >= 0.5);
      z[165] += p[k] / n;
    }
    z.set(x.subarray(top * 80, top * 80 + 80));
    z.set([p[top], second, p[top] - second, n], 160);
  }
  for (let k = 0; k < n; k++) scores[k] = scores[k] * 0.55 + p[k] * 0.45;
  return { scores, present: presence(z, 1)[0] };
}
