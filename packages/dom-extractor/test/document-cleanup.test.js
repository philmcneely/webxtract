import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import { marked } from "marked";
import { extract } from "../dist/index.js";

const read = (body) =>
  extract("<article>" + body + "</article>", {
    url: "https://example.org/news",
    formats: ["text", "markdown", "html"],
  });
const dom = (source) =>
  parseHTML("<html><body>" + source + "</body></html>").document;
const projections = (r) => [r.bodyText, r.markdown, r.html];
const occurrences = (str, value) => str.split(value).length - 1;

test("only redundant presentation labels disappear, including in plain text", async () => {
  const row = '<tr><th scope="row">Sensor</th><td>37</td></tr>';
  const r = await read(
    '<table><thead><tr><th>Part</th><th>Cost</th></tr></thead><tbody><tr aria-hidden="true"><th>Sensor</th><td></td></tr>' +
      row +
      row +
      '<tr><th>Sensor</th><td></td></tr><tr><td></td><td></td></tr><tr aria-hidden="true"><th>Separate</th><td>55</td></tr><tr hidden><td>Ghost</td></tr></tbody></table>',
  );
  for (const value of projections(r)) {
    assert.equal(occurrences(value, "Sensor"), 3);
    assert.match(value, /Separate/);
    assert.doesNotMatch(value, /Ghost/);
  }
  assert.equal(dom(r.html).querySelectorAll("tbody tr").length, 5);
});
test("semantic tables retain headers, caption, spans, footnotes and breaks", async () => {
  const r =
    await read(`<table><caption>Annual <em>costs</em></caption><thead><tr><th scope="col">Type</th><th colspan="2" scope="colgroup">Price</th></tr></thead>
 <tbody><tr><th scope="rowgroup" rowspan="2">Fruit</th><td>Tea | milk<br>per m<sup>2</sup></td><td>A<sup><a href="#fn1">1</a></sup></td></tr>
 <tr><td>3</td><td>5</td></tr></tbody><tfoot><tr><td colspan="3">Total</td></tr></tfoot></table><aside hidden><ol><li id="fn1">Before tax</li></ol></aside>`);
  const html = dom(r.html),
    md = dom(marked.parse(r.markdown));
  assert.equal(html.querySelector("caption em").textContent, "costs");
  assert.ok(html.querySelector('thead th[scope=colgroup][colspan="2"]'));
  assert.ok(html.querySelector('tbody th[scope=rowgroup][rowspan="2"]'));
  assert.ok(html.querySelector('tfoot td[colspan="3"]'));
  assert.ok(html.querySelector("td br"));
  assert.ok(html.querySelector('td sup a[href="#fn-1"]'));
  assert.ok(!html.querySelector("sup sup"));
  assert.ok(html.querySelector("li#fn-1"));
  assert.match(r.bodyText, /Annual costs/);
  assert.ok(md.querySelector("td br"));
  for (const tr of md.querySelectorAll("tr"))
    assert.equal(tr.children.length, 3);
  assert.equal(
    md.querySelectorAll("tbody tr")[1].lastElementChild.textContent,
    "5",
  );
});
test("two independent role and CSS tables preserve alignment without reclassifying cards", async () => {
  const r =
    await read(`<div role="table"><div role="row"><div role="columnheader">Tier</div><div role="columnheader">Cost</div></div>
 <div role="rowgroup"><div role="row"><div role="rowheader"><p>Pro</p></div><div role="cell"><strong>$7</strong></div></div></div></div>
 <div class="pricing-grid"><div class="header-row"><div class="cell">Plan</div><div class="cell">Price</div></div>
 <div class="row"><div class="cell">Basic</div><div class="cell">$3</div></div></div>
 <div class="grid"><div>Keep</div><div>Cards</div></div>`);
  assert.equal(dom(r.html).querySelectorAll("table").length, 2);
  assert.equal(
    dom(marked.parse(r.markdown)).querySelectorAll("table").length,
    2,
  );
  assert.match(r.html, /<th scope="row">Pro<\/th><td><strong>\$7/);
  assert.match(r.markdown, /\| Basic \| \$3 \|/);
  assert.match(r.html, /Cards/);
  assert.doesNotMatch(r.html, /wx-block/);
});
test("active quote and credit survive tabs without logos or carousel furniture", async () => {
  const r =
    await read(`<section class="carousel"><div><div role="tablist"><span role="tab">Tab A</span><span role="tab">Tab B</span></div>
 <p aria-hidden="true">01/05</p><div aria-hidden="true"><span>Tab A</span><span>Tab B</span></div></div>
 <div class="carousel-controls">Next</div><div role="tabpanel" aria-label="Studio"><div><img src="/brand.svg" alt="Studio logo">
 <blockquote><p>We read every sentence.</p></blockquote><figcaption><p>Jo Park</p><p>Engineer</p></figcaption></div>
 <figure><img src="/diagram.svg" width="22" height="20" alt="System diagram"><figcaption>Flow chart</figcaption></figure></div>
 <div role="tabpanel" aria-hidden="true"><p>Inactive</p></div>
 <div role="tabpanel" hidden><p>Hidden tab</p></div></section>
 <figure><img src="/logo.svg" alt="Historical logo"><figcaption>Design history</figcaption></figure>`);
  for (const out of projections(r)) {
    assert.doesNotMatch(
      out,
      /Tab A|Tab B|01\/05|Next|Inactive|Hidden tab|brand\.svg/,
    );
    assert.match(out, /We read every sentence/);
    assert.match(out, /Jo Park/);
    assert.match(out, /Engineer, Studio/);
    assert.match(out, /Flow chart/);
  }
  assert.deepEqual(
    r.images.map((v) => v.alt),
    ["System diagram", "Historical logo"],
  );
  assert.match(r.html, /<blockquote>/);
  assert.match(r.markdown, /> We read/);
});
test("qualifiers and categories gain spacing without splitting inline prose or code", async () => {
  const r =
    await read(`<p><em>x</em><sup><em>y</em></sup>, re<strong>build</strong>ing, x<sup>2</sup> and <code>i++</code>.</p>
 <table><tr><th>Test</th><th>Result</th></tr><tr><th><span class="category">Search</span><span class="benchmark"><em>Find</em></span></th>
 <td><span>77%</span><span class="qualifier">with tools</span></td></tr></table>`);
  const d = dom(r.html);
  assert.equal(d.querySelector("sup em").textContent, "y");
  assert.match(r.bodyText, /x\sy, rebuilding, x2 and i\+\+\./);
  assert.match(r.bodyText, /Search — Find/);
  assert.match(r.bodyText, /77% with tools/);
  assert.match(r.html, /<sup>2<\/sup>/);
  assert.doesNotMatch(r.html, /\*/);
});
test("chart labels describe the axes without a stream of tick values", async () => {
  const r =
    await read(`<figure><figcaption><span class="title">Power</span><span class="subtitle">Daily</span></figcaption>
 <svg role="img" aria-label="Power"><desc>Consumption fell.</desc><text class="tick">0</text><text class="tick">50</text><text class="tick">100</text><text class="axis-label">Days</text><text class="axisLabel">Watts</text></svg></figure>`);
  for (const value of projections(r)) {
    assert.match(value, /Power — Daily/);
    assert.match(value, /Consumption fell/);
    assert.match(value, /Days \/ Watts/);
    assert.doesNotMatch(value, /0 50 100/);
  }
});
test("recommendations go away and linked figures keep both a link and a caption", async () => {
  const r =
    await read(`<p>Opening.</p><aside><span>You may like</span><a href="/other">Another story</a></aside><aside>Authored aside.</aside>
 <a href="/large"><figure><img src="/small.jpg" alt="Photo"><figcaption>Credit: TJ</figcaption></figure></a><p>Ending.</p>`);
  assert.doesNotMatch(r.html, /Another story|\]\(/);
  assert.match(r.html, /Authored aside/);
  assert.match(r.html, /Credit: TJ/);
  assert.ok(
    dom(r.html).querySelector('a[href="https://example.org/large"] img'),
  );
});
test("interactive hidden content and streamed editorial content coexist", async () => {
  const r = await read(
    `<p>Start</p><template id="B:1"></template><p>Last</p><div hidden id="S:1"><p>Middle</p></div><script>$RC("B:1","S:1")</script>
 <div role="tabpanel" hidden><h1>Ignore</h1><p>` +
      "Unused ".repeat(30) +
      `</p></div>`,
  );
  assert.match(r.bodyText, /Start[\s\S]+Middle[\s\S]+Last/);
  assert.doesNotMatch(r.html, /Unused/);
});
test("table cells are sanitized, even with malicious spans and marker text", async () => {
  const r =
    await read(`<table><tr><th scope='evil' colspan='999999999'>Header</th><th>X</th></tr>
 <tr><td onclick="alert(1)"><a href="javascript:bad">Safe</a></td><td>&lt;!--wx-block-0--&gt;</td></tr></table>`);
  assert.doesNotMatch(r.html, /javascript:|onclick|scope=|colspan=/);
  assert.match(r.html, /Safe/);
});

test("a hidden desktop table retains cell labels stored in symbols and disclosure buttons", async () => {
  const r =
    await read(`<div class="hidden md:block"><table><thead><tr><th>Plan</th><th>Access</th></tr></thead>
 <tbody><tr><th><button aria-expanded="false">Editor</button><div hidden>Extra</div></th>
 <td><svg aria-label="Included" role="graphics-symbol"><path d="M0 0"/></svg></td></tr></tbody></table></div>`);
  assert.match(r.markdown, /\| Editor \| Included \|/);
  assert.doesNotMatch(r.html, /Extra/);
});
test("standalone diagrams keep geometry without active content or stylesheet references", async () => {
  const r = await read(
    `<figure><svg viewBox="0 0 80 100" onclick="bad()"><circle cx="40" cy="50" r="30" fill="url(#external)"/><text x="20" y="50">Node</text></svg><figcaption>A vertex</figcaption></figure>`,
  );
  assert.match(r.html, /<svg viewBox="0 0 80 100">/);
  assert.match(r.html, /<\/circle><text/);
  assert.doesNotMatch(r.html, /bad\(\)|url\(|onclick/);
  assert.match(r.bodyText, /Node/);
  assert.match(r.html, /A vertex/);
  const blocked = await read(
    `<svg viewBox="0 0 50 40"><foreignObject><p>Unrelated</p></foreignObject><text>Only text</text></svg>`,
  );
  assert.doesNotMatch(blocked.html, /<svg|foreignObject/);
});
test("multi-citations resolve to the local bibliography in reference order", async () => {
  const r =
    await read(`<p>Study <cite class="ltx_cite">[<a class="ltx_ref" href="#b">2</a>, <a class="ltx_ref" href="#a">1</a>]</cite>.</p>
 <section class="ltx_bibliography"><h2>References</h2><ul><li class="ltx_bibitem" id="a">First paper</li><li class="ltx_bibitem" id="b">Next paper</li></ul></section>`);
  assert.match(r.markdown, /Study \[\^2\] \[\^1\]/);
  assert.deepEqual(
    r.footnotes.map((v) => v.text),
    ["First paper", "Next paper"],
  );
});
test("MathJax layout wrappers preserve fraction operands", async () => {
  const r = await read(
    `<p>A <mjx-container><mjx-math><mjx-mfrac><mjx-frac><mjx-num>1</mjx-num><mjx-dbox><mjx-row><mjx-den>n</mjx-den></mjx-row></mjx-dbox></mjx-frac></mjx-mfrac></mjx-math></mjx-container>.</p>`,
  );
  assert.equal(r.equations[0].latex, "\\frac{1}{n}");
});

test("separate reading suggestions and small list icons from a real graphic", async () => {
  const r = await read(`<p>Start</p>
 <div class="features__item"><svg width="20" height="20"><desc>Show details</desc></svg><span>Item description</span></div>
 <aside><h4>What to read next</h4><a href="/guide">Promoted guide</a></aside>
 <ul><li><svg width="18px" height="18px"><desc>Open the vendor list</desc></svg><span>Local suppliers</span></li></ul>
 <figure><svg width="18" height="18" role="img"><desc>North arrow</desc></svg></figure>`);
  for (const out of projections(r)) {
    assert.doesNotMatch(out, /Promoted|Show details|Open the vendor list/);
    assert.match(out, /Local suppliers/);
    assert.match(out, /North arrow/);
  }
});
