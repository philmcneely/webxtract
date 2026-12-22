import { test } from "node:test";
import assert from "node:assert/strict";
import { extract, extractMany } from "../dist/index.js";

const options = { mode: "document", url: "https://example.org/post/" };

test("best effort keeps the non-article label and the default contract", async () => {
  const html = "<main><p>A very small update.</p></main>";
  const normal = await extract(html);
  assert.equal(normal.isArticle, false);
  assert.equal(normal.bodyText, null);
  assert.equal("contentMarkdown" in normal, false);
  const doc = await extract(html, options);
  assert.equal(doc.isArticle, false);
  assert.equal(doc.bodyText, "A very small update.");
  assert.equal(doc.contentMarkdown, doc.bodyText);
  const batch = await extractMany([html, ""], options);
  assert.equal(batch.results[0].result.contentMarkdown, doc.bodyText);
  assert.equal(batch.results[1].status, "error");
  await assert.rejects(extract(html, { mode: "garbage" }), TypeError);
});

test("lead and inline images, captions, embeds and safe link targets", async () => {
  const doc = await extract(
    '<head><meta property="og:image" content="/lead.jpg"></head><body><article><figure><picture><source srcset="small.webp 1x, large.webp 2x"><img alt="A plot" src="data:image/gif;base64,xxxx"></picture><figcaption>Week 2</figcaption></figure><p><a href="../data">Data</a> and <a href="javascript:alert(1)">an invalid link</a></p><img data-src="javascript:x" src="/safe.jpg"><img src="data:text/html,broken"><iframe src="https://www.youtube.com/embed/abc123"></iframe><script>throw Error("never")</script></article></body>',
    options,
  );
  assert.equal(doc.image, "https://example.org/lead.jpg");
  assert.deepEqual(doc.images, [
    { src: "https://example.org/post/large.webp", alt: "A plot" },
    { src: "https://example.org/safe.jpg", alt: "" },
  ]);
  assert.equal(doc.embeds[0].src, "https://www.youtube.com/watch?v=abc123");
  assert.match(
    doc.contentMarkdown,
    /!\[A plot\]\(https:\/\/example.org\/post\/large.webp\)/,
  );
  assert.ok(doc.contentMarkdown.includes("[Data](https://example.org/data)"));
  assert.match(doc.bodyText, /Week 2/);
  assert.doesNotMatch(doc.contentMarkdown, /javascript:|never|data:text/);
});

test("keep literal source, line breaks, language and indentation", async () => {
  const r = await extract(
    '<article><pre><code class="language-ts"><span class="lineno">8</span>if (x &lt; 3) {<br>    log("```")<br>}</code></pre><p>Try <code>log(x)</code>.</p></article>',
    options,
  );
  assert.deepEqual(r.codeBlocks, [
    { language: "ts", code: 'if (x < 3) {\n    log("```")\n}' },
  ]);
  assert.ok(r.contentMarkdown.startsWith("````ts\n"));
  assert.ok(r.contentMarkdown.includes("`log(x)`"));
});

test("preserve original TeX and convert presentation MathML only as fallback", async () => {
  const r = await extract(
    '<article><p>At $x=2$ it costs $10.</p><math display="block"><semantics><mi>z</mi><annotation encoding="application/x-tex">z=x^2</annotation></semantics></math><p><math><mfrac><mi>a</mi><mi>b</mi></mfrac></math></p><script type="math/tex">y_0</script><pre>$not_math$</pre></article>',
    options,
  );
  assert.deepEqual(r.equations, [
    { latex: "x=2", display: false },
    { latex: "z=x^2", display: true },
    { latex: "\\frac{a}{b}", display: false },
    { latex: "y_0", display: false },
  ]);
  assert.ok(r.contentMarkdown.includes("$$\nz=x^2\n$$"));
});

test("a shared hidden footnote is emitted once without its hidden siblings", async () => {
  const doc = await extract(
    '<article><p>One<sup><a href="#fn:alpha">1</a></sup> and two<sup><a href="#fn:alpha">1</a></sup>.</p></article><aside hidden><ol><li id="fn:alpha">Read <a href="/ref">this</a>.</li><li>Do not show.</li></ol></aside>',
    options,
  );
  assert.equal(doc.footnotes.length, 1);
  assert.equal(doc.footnotes[0].text, "Read this.");
  assert.equal(doc.contentMarkdown.match(/\[\^1\]/g).length, 3);
  assert.doesNotMatch(doc.contentMarkdown, /Do not show/);
});

test("React streamed content goes in its slot, with scripts disabled", async () => {
  const r = await extract(
    '<main><article><p>Intro</p><template id="B:7"></template><p>Conclusion</p></article></main><div hidden id="S:7"><p>Middle.</p></div><script>$RC("B:7","S:7")</script>',
    options,
  );
  assert.match(r.bodyText, /Intro[\s\S]*Middle[\s\S]*Conclusion/);
});

test("tables and lists are readable in Markdown", async () => {
  const r = await extract(
    "<article><table><tr><th>Item</th><th>Cost</th></tr><tr><td>Tea</td><td>5</td></tr></table><ul><li>Mint</li><li>Jasmine</li></ul></article>",
    options,
  );
  assert.ok(r.contentMarkdown.includes("| Tea | 5 |"));
  assert.match(r.contentMarkdown, /- Mint\s+- Jasmine/);
});

test("do not emit literal HTML tags in math delimiters", async () => {
  const r = await extract(
    '<p><math alttext="&lt;div&gt;"></math></p>',
    options,
  );
  assert.equal(r.equations[0].latex, "<div>");
  assert.ok(r.contentMarkdown.startsWith("```"));
});
test("preserve repeated blank lines within fenced code", async () => {
  const r = await extract("<pre>first\n\n\nlast</pre>", options);
  assert.ok(r.contentMarkdown.includes("first\n\n\nlast"));
});
