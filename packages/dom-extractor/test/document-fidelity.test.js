import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { extract } from "../dist/index.js";
import { documentByline } from "../src/document-byline.js";
import { parseHtml } from "../src/html-tree.js";

const read = (html) =>
  extract(html, { mode: "document", url: "https://example.org/story" });
const dom = (html) =>
  parseHTML("<html><body>" + html + "</body></html>").document;

test("include explicit chart labels across panels, keeping inactive prose out of the article", async () => {
  const graph = (
    name,
    value,
  ) => `<figure><svg role="img" aria-label="${name}"><text class="axisLabel">Cost</text>
    <g role="img" aria-label="${value}"><circle cx="4" cy="9" /></g>
    <g role="graphics-symbol" aria-label="Beta: 42"></g>
    <g aria-hidden="true" role="img" aria-label="Ghost: 88"></g></svg>
    <ul aria-label="Series"><li>Alpha</li><li>Beta</li></ul></figure>`;
  const r =
    await read(`<main><div role="tabpanel">${graph("April", "Alpha: $3.50")}</div>
    <div role="tabpanel" hidden>Hidden copy${graph("May", "Alpha: $4.25")}</div>
    <aside>${graph("June", "Alpha: $5")}</aside></main>`);
  assert.deepEqual(
    r.charts.map((c) => c.title),
    ["April", "May"],
  );
  assert.deepEqual(r.charts[0], {
    title: "April",
    series: ["Alpha", "Beta"],
    axes: ["Cost"],
    points: ["Alpha: $3.50", "Beta: 42"],
  });
  assert.equal(r.charts[1].points[0], "Alpha: $4.25");
  assert.match(r.content, /Alpha: \$3.50/);
  assert.doesNotMatch(r.contentMarkdown, /Ghost|4\.25|Hidden copy|cx=/);
  assert.deepEqual(
    (
      await read(
        '<svg role="img" aria-label="Cost"><path d="M0 1 L2 3"/></svg>',
      )
    ).charts,
    [],
  );
});

test("named offers behind connected tabs survive without competing panels or duplicate tables", async () => {
  const table = (label, value) =>
    `<table class="hidden md:table" aria-label="${label}"><tr><th scope="col">Plan</th><th>Cost</th></tr><tr itemtype="https://schema.org/Offer"><td>Rate</td><td>${value}</td></tr></table>`;
  const html = `<main><div role="tablist"><button role="tab" aria-controls="other">Other</button></div>
    <div role="tabpanel">Overview</div>
    <div id="other" role="tabpanel" inert aria-hidden="true">Irrelevant controls
      ${table("Compute", "$5")}${table("Compute", "$5")}${table("Storage", "$3")}
      <div hidden>${table("Hidden", "$4")}</div>
    </div><div role="tabpanel" hidden>${table("Orphan", "$6")}</div></main>`;
  const r = await read(html);
  for (const field of [r.content, r.bodyText, r.contentMarkdown]) {
    assert.match(field, /Compute[\s\S]*\$5[\s\S]*Storage[\s\S]*\$3/);
    assert.doesNotMatch(field, /Orphan|Hidden|Irrelevant|Other/);
  }
  assert.equal(dom(r.content).querySelectorAll("table").length, 2);
  assert.ok(dom(r.content).querySelector('th[scope="col"]'));
});

test("inline variables and their powers survive both HTML rendering and text projection", async () => {
  const r = await read(
    "<p><em>x</em><sup><em>y</em></sup> plus x<sup>2</sup>. Re<b>build</b>ing.</p>",
  );
  const d = dom(r.content);
  assert.equal(d.querySelector("sup em").textContent, "y");
  assert.match(d.body.textContent, /x\sy plus x2\. Rebuilding/);
  assert.doesNotMatch(r.content, /\*/);
});

test("document bylines keep corroborated aliases, distinguish contributors and abstain on ambiguity", () => {
  function names(html, candidates, scores, article = null, present = 0.8) {
    const get = documentByline(
      parseHtml(html),
      article,
      candidates.map((name) => ({ name })),
      scores,
      present,
      0.6,
    );
    return candidates.map((_, i) => get(i)).filter(Boolean);
  }
  const single = {
    authors: [{ name: "Kim Park (kpark42)", entityType: "Person" }],
  };
  assert.deepEqual(names("", ["Kim Park"], [0.94], single), [
    "Kim Park (kpark42)",
  ]);
  assert.deepEqual(
    names(
      "",
      ["Kai Yu", "Sam Hill", "Contributions by Sam Hill"],
      [0.85, 0.77, 0.05],
    ),
    ["Kai Yu"],
  );
  const html = '<p class="byline">By Ada Smith</p>';
  assert.deepEqual(names(html, ["Ada Smith"], [0.4]), ["Ada Smith"]);
  assert.deepEqual(names(html, ["Ada Smith"], [0.4], null, 0.05), []);
  assert.deepEqual(
    names(
      html + '<p itemprop="author">Jin Han</p>',
      ["Ada Smith", "Jin Han"],
      [0.42, 0.44],
    ),
    [],
  );
  assert.deepEqual(names("", ["Ada Smith"], [0.42]), []);
});

test("reciprocal footnote links resolve to one definition while unrelated destinations remain links", async () => {
  const r =
    await read(`<p>Fact<a class="footnote-anchor" id="ref1" href="https://example.org/story#footnote-1">1</a>.
    <a href="https://elsewhere.example/#footnote-1">Source</a></p>
    <div class="footnote"><a id="footnote-1" href="https://example.org/story#ref1">1</a><div class="footnote-content"><p>Evidence</p></div></div>`);
  assert.equal(r.footnotes.length, 1);
  assert.equal(r.footnotes[0].text, "Evidence");
  assert.match(r.contentMarkdown, /Fact\[\^1\]/);
  assert.match(r.contentMarkdown, /\[Source\]\(https:\/\/elsewhere.example/);
});
test("numbered note paragraphs collect continuations only in the note section", async () => {
  const r =
    await read(`<p>Statement<span class="fn"><a href="#testnote01">1</a></span>.</p>
    <div class="notes"><p id="testnote01">1. A citation</p><p>Second paragraph</p></div><p>Normal text</p>`);
  assert.equal(r.footnotes[0].text, "A citation\n\nSecond paragraph");
  assert.match(r.contentMarkdown, /Normal text[\s\S]+\[\^1\]: A citation/);
});

test("duplicate hero figures and noscript fallbacks do not repeat the photo credit", async () => {
  const figure = (label) =>
    `<figure><noscript><img src="/p.jpg" alt="View"></noscript><figcaption>${label}</figcaption></figure>`;
  const r = await read(
    "<article>" +
      figure("View, by Alex") +
      figure("View, by Alex") +
      figure("Alternate credit") +
      "</article>",
  );
  assert.equal(r.contentMarkdown.match(/View, by Alex/g).length, 1);
  assert.equal(r.images.length, 2);
  assert.match(r.contentMarkdown, /Alternate credit/);
  assert.doesNotMatch(r.contentMarkdown, /\nView\n/);
});
test("preserve matrix delimiters, ellipses and surrounding prose", async () => {
  const r = await read(
    "<p><math><mrow><mo>|</mo><mtable><mtr><mtd><mi>x</mi></mtd><mtd><mo>…</mo></mtd></mtr></mtable><mo>|</mo></mrow></math>is a determinant.</p>",
  );
  assert.equal(
    r.equations[0].latex,
    "\\begin{vmatrix} x & \\ldots \\end{vmatrix}",
  );
  assert.match(r.contentMarkdown, /\$ is a determinant/);
});
test("long-form posts omit profile controls and keep the code fence language once", async () => {
  const r =
    await read(`<main>Conversation<div data-testid="twitterArticleReadView">
    <div data-testid="tweetPhoto"><img alt="Header" src="/hero.jpg"></div>
    <div data-testid="twitterArticleRichTextView"><p>First paragraph.</p>
      <div data-testid="markdown-code-block">js<pre><code class="language-js">let a = 1;</code></pre></div>
    </div></div></main>`);
  assert.doesNotMatch(r.contentMarkdown, /Conversation/);
  assert.equal(r.contentMarkdown.match(/js/g).length, 1);
  assert.equal(r.images[0].alt, "Header");
  assert.deepEqual(r.codeBlocks, [{ language: "js", code: "let a = 1;" }]);
});

test("an accessible table status replaces only its paired decorative symbol", async () => {
  const r = await read(`<table><tr><th>Feature</th><th>Plan</th></tr>
    <tr><td>Storage</td><td><span><span class="sr-only">Not included</span><span aria-hidden="true">&#8212;</span></span></td></tr>
    <tr><td>Export</td><td><span class="visually-hidden">Included</span><span aria-hidden="true">&#10003;</span></td></tr>
    <tr><td>Seats</td><td><span class="sr-only">Maximum</span>42</td></tr>
    <tr><td>Logs</td><td><span class="sr-only">Hidden</span>-</td></tr></table>`);
  const cells = Array.from(
    dom(r.content).querySelectorAll("td"),
    (n) => n.textContent,
  );
  assert.deepEqual(cells, [
    "Storage",
    "Not included",
    "Export",
    "Included",
    "Seats",
    "42",
    "Logs",
    "-",
  ]);
  for (const field of [r.bodyText, r.contentMarkdown]) {
    assert.match(field, /Not included[\s\S]*Included/);
    assert.doesNotMatch(field, /Maximum|Hidden/);
  }
});

test("static diagrams recover utility colors and typography without page CSS", async () => {
  const r = await read(`<div role="img" aria-label="Two traces">
    <svg aria-hidden="true" viewBox="0 0 50 40">
      <circle fill="var(--background-color-panel)" stroke="var(--color-blue-500)" r="3" />
      <line class="stroke-indigo-600" x2="32"/>
      <path d="M0 0 L5 5" stroke="light-dark(var(--color-red-400), var(--color-red-600))"/>
      <text class="fill-cyan-500 font-bold text-[12px]" style="color: red">Data</text>
      <text fill="var(--unknown)" class="fill-green-500">More</text>
      <circle class="fill-none stroke-none" r="3"/>
    </svg></div>`);
  for (const body of [r.content, r.contentMarkdown]) {
    assert.match(body, /fill="Canvas" stroke="#3b82f6"/);
    assert.match(body, /stroke="#4f46e5"/);
    assert.match(body, /stroke="#f87171"/);
    assert.match(body, /font-size:12px;font-weight:700/);
    assert.match(body, /fill="#06b6d4"/);
    assert.match(body, /fill="currentColor">More/);
    assert.match(body, /fill="none" stroke="none"/);
    assert.doesNotMatch(body, /var\(|color: red|light-dark|class="fill/);
  }
  assert.match(r.content, /role="img" aria-label="Two traces"/);
  assert.doesNotMatch(r.content, /aria-hidden/);
});

test("empty MathML arguments retain their positions in scripts, fractions and matrices", async () => {
  const doc = await read(
    [
      "<math><msubsup><mi>x</mi> <mrow></mrow>\n<mn>2</mn></msubsup></math>",
      "<math><msubsup><mi>t</mi><mi>i</mi><mrow/></msubsup></math>",
      "<math><mfrac><mrow></mrow><mi>b</mi></mfrac></math>",
      "<math><mtable><mtr><mtd></mtd><mtd><mi>z</mi></mtd></mtr>\n<mtr><mtd><mi>b</mi></mtd><mtd></mtd></mtr></mtable></math>",
    ]
      .map((v) => "<p>" + v + "</p>")
      .join(""),
  );
  assert.deepEqual(
    doc.equations.map((eq) => eq.latex),
    [
      "x^{2}",
      "t_{i}",
      "\\frac{}{b}",
      "\\begin{aligned} & z \\\\ b & \\end{aligned}",
    ],
  );
  assert.match(doc.contentMarkdown, /x\^\{2\}/);
  assert.match(doc.content, /x\^\{2\}/);
});

test("MathML fences preserve arguments, separator lists and empty endpoints", async () => {
  const r = await read(
    [
      "<mfenced><mi>a</mi> <mi>b</mi></mfenced>",
      '<mfenced open="[" close=")" separators="; ,"><mi>x</mi> <mi>y</mi><mi>z</mi><mn>4</mn></mfenced>',
      '<mfenced open="{" close="" separators=""><mi>x</mi><mo>+</mo><mi>y</mi></mfenced>',
      '<mfenced open="|" close="|"><mi>t</mi></mfenced>',
    ]
      .map((v) => "<p><math>" + v + "</math></p>")
      .join(""),
  );
  assert.deepEqual(
    r.equations.map((eq) => eq.latex),
    [
      "\\left(a, b\\right)",
      "\\left[x; y, z, 4\\right)",
      "\\left\\{x + y\\right.",
      "\\left|t\\right|",
    ],
  );
});

test("adjacent display equations remain separate in Markdown and HTML", async () => {
  const r = await read(
    '<table class="ltx_equationgroup"><tr><td><math><mi>a</mi></math></td><td><math><mi>b</mi></math></td></tr></table>',
  );
  assert.deepEqual(
    r.equations.map((e) => e.latex),
    ["a", "b"],
  );
  assert.equal(dom(r.content).querySelectorAll("span.math").length, 2);
  assert.equal(r.contentMarkdown, "$$\na\n$$\n \n$$\nb\n$$");
});

test("thread identity comes from the post, not repeated reply text or a quote's timestamp", async () => {
  const post = (author, id, body, inner = "") =>
    `<article><div data-testid="User-Name"><a href="/${author}">${author}</a></div>
    <div data-testid="tweetText">${body}</div>${inner}
    <a href="/${author}/status/${id}"><time datetime="2026-05-${id}">May ${id}</time></a></article>`;
  const quote = post(
    "Jane",
    10,
    "Earlier report",
    '<img src="https://cdn.example.org/media/report.jpg" alt="Diagram">',
  );
  const first = post("Aaron", 11, "Opening");
  const reply = post("Rita", 12, "Agreed", quote);
  const r = await read(first + reply + reply + post("Evan", 13, "Agreed"));
  assert.match(r.contentMarkdown, /Rita @Rita.*2026-05-12.*Rita\/status\/12/);
  assert.match(r.contentMarkdown, /Jane @Jane.*2026-05-10.*Jane\/status\/10/);
  assert.match(r.contentMarkdown, /Evan @Evan.*2026-05-13/);
  assert.equal(r.contentMarkdown.match(/Agreed/g).length, 2);
  assert.equal(r.contentMarkdown.match(/Earlier report/g).length, 1);
  assert.ok(
    r.contentMarkdown.indexOf("Earlier report") <
      r.contentMarkdown.indexOf("report.jpg"),
  );
  assert.equal(r.images.length, 1);
});

test("timestamps distinguish repeated replies without permalinks", async () => {
  const reply = (stamp) =>
    '<article><div data-testid="User-Name"><a href="/m">Mina</a></div>' +
    '<time datetime="2026-06-22T' +
    stamp +
    ':00Z"></time><div data-testid="tweetText">Thanks</div></article>';
  const doc = await read(reply("12:01") + reply("12:01") + reply("13:02"));
  assert.equal(doc.contentMarkdown.match(/Thanks/g).length, 2);
});
