import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { Parser } from "htmlparser2";
import { skipRuns } from "./tokenizer.mjs";
import { parseHtml } from "../../src/html-tree.js";
import { parseDateString } from "../../src/dates.js";

async function acceleratedTokenizer() {
  const entry = new URL("../../node_modules/htmlparser2/dist/esm/Tokenizer.js", import.meta.url);
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(entry)],
    bundle: true,
    format: "esm",
    write: false,
    plugins: [skipRuns],
  });
  const src = Buffer.from(outputFiles[0].contents).toString("base64");
  return (await import("data:text/javascript;base64," + src)).default;
}

function events(chunks, Tokenizer) {
  const events = [];
  const cbs = {};
  for (const event of ["ontext", "onopentag", "onclosetag", "onattribute", "oncomment", "onend"]) {
    cbs[event] = (...args) => events.push([event, ...args]);
  }
  const parser = new Parser(cbs, { Tokenizer });
  for (const chunk of chunks) parser.write(chunk);
  parser.end();
  return events;
}

test("run scanning preserves parser events at chunk boundaries", async () => {
  const fast = await acceleratedTokenizer();
  const input = [
    '𐀀 &copy; <p id="a &amp; b" title=\'q &#x80; 𐀀 &notit;\'>中文 &fjlig;</p>',
    '<script>a < b && b > c</script><!-- &x --><textarea>## &lt;</textarea>',
    '<p class=unquoted>one < two && three <div a="" A="duplicate">text</p>',
    '<b>long string' + 'x'.repeat(2048) + '&amp;end</b><a href="incomplete &not',
  ];
  for (const s of input) {
    for (const width of [1, 2, 3, 7, 64, s.length]) {
      const chunks = [];
      for (let i = 0; i < s.length; i += width) chunks.push(s.slice(i, i + width));
      assert.deepEqual(events(chunks, fast), events(chunks));
    }
  }
});

test("preorder ranges match explicit subtree traversal after implied closes", () => {
  const root = parseHtml("<main><p>A<p>B<ul><li>X<li>Y<table><tr><td>1<td>2</table></ul></main><footer>z");
  const skip = new Set(["ul"]);
  function walk(n, omitted) {
    if (omitted?.has(n.tag)) return [];
    const out = n === root ? [] : [n.nodeId];
    for (const ch of n.children) if (typeof ch !== "string") out.push(...walk(ch, omitted));
    return out;
  }
  for (const n of [root, ...root.order]) {
    for (const omitted of [null, skip]) {
      assert.deepEqual(Array.from(n.iterElements(omitted), x => x.nodeId), walk(n, omitted));
    }
  }
});

test("date filters keep numeric, named, short and CJK dates", () => {
  for (const text of ["2023-07-12", "12.07.2023", "July 12, 2023", "12 de julio de 2023", "le 12/07/23", "2023年7月12日"]) {
    assert.equal(parseDateString(text)?.iso, "2023-07-12", text);
  }
});
