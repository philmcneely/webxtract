// Store the HTML5 names grouped by replacement, then build a sparse trie.
// Keep entities' tokenizer, legacy attribute semantics and numeric decoder.
import { execFileSync } from "node:child_process";
import { zlibAsync } from "@gfx/zopfli";
import { brotliCompressSync } from "node:zlib";
import {
  decodeHTMLStrict,
  decodeHTML,
  EntityDecoder,
  DecodingMode,
} from "entities/decode";
import assert from "node:assert/strict";

function restore(text) {
  const root = {};
  for (const record of text.split("\0")) {
    const [value, ...keys] = record.split("\x01");
    for (const key of keys) {
      let node = root;
      for (const c of key) node = node[c] ??= {};
      node.val = value;
    }
  }
  const tree = [];
  function visit(n) {
    const value = n.val || "";
    const keys = Object.keys(n)
      .filter((k) => k !== "val")
      .sort();
    const at = tree.length;
    tree.push(
      ((value.length ? value.length + 1 : 0) << 14) | (keys.length << 7),
    );
    for (let i = 0; i < value.length; i++) tree.push(value.charCodeAt(i));
    for (let i = 0; i < keys.length; i += 2)
      tree.push(keys[i].charCodeAt(0) | (keys[i + 1]?.charCodeAt(0) << 8));
    const pointers = tree.length;
    tree.length += keys.length;
    keys.forEach((key, i) => (tree[pointers + i] = visit(n[key])));
    return at;
  }
  visit(root);
  if (tree.length >= 65536) throw RangeError();
  return Uint16Array.from(tree);
}
export async function generate(browser) {
  const html5 = JSON.parse(
    execFileSync("python3", [
      "-c",
      "import json,html.entities;print(json.dumps(html.entities.html5))",
    ]),
  );
  const groups = new Map();
  for (const [name, value] of Object.entries(html5).sort()) {
    if (!groups.has(value)) groups.set(value, [value]);
    groups.get(value).push(name);
  }
  const text = Array.from(groups.values(), (g) => g.join("\x01")).join("\0");
  const tree = restore(text);
  for (const [name, value] of Object.entries(html5)) {
    let s = "";
    const decoder = new EntityDecoder(
      tree,
      (c) => (s += String.fromCodePoint(c)),
    );
    decoder.startEntity(DecodingMode.Legacy);
    if (decoder.write(name, 0) < 0) decoder.end();
    assert.equal(s, value, name);
    assert.equal(
      (name.endsWith(";") ? decodeHTMLStrict : decodeHTML)("&" + name),
      value,
      name,
    );
  }
  const packed = (
    browser
      ? Buffer.from(await zlibAsync(Buffer.from(text), {}))
      : brotliCompressSync(text)
  ).toString("base64");
  return {
    contents:
      (browser
        ? `const stream=new Response(Uint8Array.from(atob("${packed}"), c=>c.charCodeAt(0))).body.pipeThrough(new DecompressionStream("deflate"))
    const text=await new Response(stream).text()`
        : `import {brotliDecompressSync} from 'node:zlib'
    const text=brotliDecompressSync(Buffer.from("${packed}","base64")).toString()`) +
      `\nexport const htmlDecodeTree=(${restore.toString()})(text)`,
  };
}
