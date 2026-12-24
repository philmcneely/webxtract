import encoded from "./weights.js";
const bytes =
  typeof encoded === "string"
    ? Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))
    : encoded;
const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
let offset = 0;
const scratch = new DataView(new ArrayBuffer(4));
function float() {
  offset += 4;
  return view.getFloat32(offset - 4, true);
}
function read() {
  const base = float(),
    count = bytes[offset++];
  const roots = [],
    feature = [],
    value = [],
    right = [];
  function unpack() {
    const i = feature.length;
    const f = bytes[offset++];
    feature.push(f);
    if (f >= 160) {
      feature[i] = 255;
      const code = f * 256 + bytes[offset++];
      if (code === 65535) {
        value.push(view.getFloat32(offset));
        offset += 4;
      } else value.push((code - 53248) / 4096);
    } else {
      scratch.setUint32(0, view.getUint16(offset, true) << 16);
      value.push(scratch.getFloat32(0));
      offset += 2;
      unpack();
      right[i] = feature.length;
      unpack();
    }
  }
  for (let i = 0; i < count; i++) {
    roots.push(feature.length);
    unpack();
  }
  const index = Uint8Array.from(feature);
  const jump = Uint32Array.from(right);
  const values = Float64Array.from(value);
  return (x) => {
    let s = base;
    for (let t = 0; t < count; t++) {
      let i = roots[t];
      while (index[i] !== 255) i = x[index[i]] <= values[i] ? i + 1 : jump[i];
      s += values[i];
    }
    return 1 / (1 + Math.exp(-s));
  };
}
export const page = read(),
  title = read(),
  author = read(),
  date = read(),
  root = read(),
  semantic = read(),
  structure = read(),
  complete = read(),
  passage = read(),
  // Page training uses the nine-head checkpoint. Production builds require all ten.
  intent = offset < bytes.length ? read() : null;
export const body = (x) => (semantic(x) + structure(x)) / 2;
if (offset !== bytes.length) throw Error("Invalid v10 models");
