import test from "node:test";
import { reference } from "./reference.mjs";
import { pageFeatures } from "./page.js";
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
  for (const text of ["2023-07-12", "2023-07-12-17:00:00", "12.07.2023", "July 12, 2023", "12 de julio de 2023", "le 12/07/23", "2023年7月12日"]) {
    assert.equal(parseDateString(text)?.iso, "2023-07-12", text);
  }
});

test("region annotations and host names never become model inputs", async () => {
  const { features } = await reference("features.js");
  function inputs(annotation, host) {
    const html = `<title>Hill walk</title><main>
      <div class="entry" ${annotation}><h1>Hill walk</h1>
      <p>Walking by the lake in the afternoon.</p></div>
      <section><p>Another note with more text.</p></section>
    </main>`;
    const f = features(html, true, "https://" + host + "/2025/02/12/hill-walk");
    const roots = f.roots();
    assert.ok(roots.length >= 2);
    assert.ok(f.date.some(row => row.value === "2025-02-12"));
    const vectors = [roots, f.body, f.title, f.date, f.author].map(rows=>rows.map(row=>row.x));
    const page = pageFeatures(f, f.body.map(() => 0.75));
    for (const x of [f.doc, page, ...vectors.flat()]) assert.ok(x.every(Number.isFinite));
    return [f.doc, page, ...vectors];
  }
  const expected = inputs("", "one.example");
  assert.deepEqual(inputs('data-label="1"', "one.example"), expected);
  assert.deepEqual(inputs("", "two.example"), expected);
});

test("article mode skips root candidates and preserves metadata and block inputs", async () => {
  const { features } = await reference("features.js");
  const html = '<article><h1>Title</h1><a rel="author">A Writer</a><p>First paragraph</p></article>';
  const article = features(html,false);
  const doc = features(html,true);
  assert.equal(article.roots().length,0);
  assert.ok(doc.roots().length);
  for (const key of ["body","title","author","date"])
    assert.deepEqual(article[key].map(x=>x.x),doc[key].map(x=>x.x));
});

test("month and year must form a standalone date within the supported range", () => {
  for (const text of ["January 2012", "Jan. 2012", "janvier 2012"]) {
    const date = parseDateString(text);
    assert.equal(date.iso, "2012-01-01");
    assert.equal(date.rawMatch, text);
  }
  for (const text of ["2012", "January 1989", "31 February 2020", "In January 2012"]) {
    assert.equal(parseDateString(text), null);
  }
});
