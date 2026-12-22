import assert from "node:assert/strict";
import { test } from "node:test";
import { extract } from "../dist/index.js";

const read = (html, url = "https://example.org/article") =>
  extract(html, { mode: "document", url });

test("note attachments belong only to the selected note and retain captions", async () => {
  const note = (s) =>
    '<div class="feedCommentBody-sample"><p>' + s + "</p></div>";
  const grid = (s) => '<div class="imageGrid-sample">' + s + "</div>";
  const other =
    "<section>" +
    note("Another much longer recommendation from a different writer.") +
    grid('<img src="/other.png">') +
    "</section>";
  const page = (s) =>
    '<meta property="og:image" content="/social.png">' +
    other +
    '<section class="feedPermalinkUnit-sample">' +
    note("My note") +
    s +
    "</section>";
  const r = await read(page(""));
  assert.equal(r.contentMarkdown, "My note");
  assert.equal(r.image, "https://example.org/social.png");
  assert.deepEqual(r.images, []);
  const full = await read(
    page(grid('<img alt="A" src="/a.png"><img alt="B" src="/b.png">')),
  );
  assert.deepEqual(
    full.images.map((v) => v.alt),
    ["A", "B"],
  );
  assert.match(full.contentMarkdown, /!\[A\].*a\.png[\s\S]*!\[B\].*b\.png/);
  assert.doesNotMatch(full.content, /other.png|social.png/);
});

test("a credit immediately after the heading can be omitted when metadata already covers it", async () => {
  const header =
    '<title>Stage lighting</title><meta name="author" content="Elena Diaz"><meta property="article:published_time" content="2024-04-29">';
  const intro =
    "<p><small>Article by Elena Diaz, Last updated: 29 Apr 2024</small></p>";
  const body =
    "<p>We added two rows of lights to make the set visible to the audience.</p>";
  const r = await read(
    header + "<main><h1>Stage lighting</h1>" + intro + body + "</main>",
  );
  assert.deepEqual(r.authors, ["Elena Diaz"]);
  assert.equal(r.publishedAt, "2024-04-29");
  assert.doesNotMatch(r.contentMarkdown, /Article by/);
  const next = await read(
    header + "<main><h1>Stage lighting</h1>" + body + intro + "</main>",
  );
  assert.match(next.contentMarkdown, /Article by/);
  const revised = await read(
    header +
      "<main><h1>Stage lighting</h1>" +
      intro.replace("2024", "2025") +
      body +
      "</main>",
  );
  assert.match(revised.contentMarkdown, /2025/);
});

test("an article can end with an illustration after a line break", async () => {
  const body = Array.from(
    { length: 8 },
    (_, i) =>
      "<p>In experiment " +
      i +
      " we measured the rate of change in water level at the local station. Repeated observations in spring and winter revealed seasonal variation in rainfall and evaporation.</p>",
  ).join("");
  const r = await read(
    "<article><h1>Recording seasonal changes</h1>" +
      body +
      '<br><figure><img src="/final.png"></figure>' +
      '<footer><img src="/promo.png"></footer></article>',
  );
  assert.match(r.contentMarkdown, /final.png/);
  assert.doesNotMatch(r.contentMarkdown, /promo.png/);
});

test("quoted cards keep clickable links in HTML and readable handles in Markdown", async () => {
  const r = await read(
    `<article><div data-testid="tweetText">See <a href="/sam">@sam</a>
    and <a href="https://outside.example/sam">@sam</a>.</div>
    <div role="link"><article><div data-testid="tweetText">Statement</div>
      <a href="/lee/status/12">Apr 20, 2025</a></article></div></article>
    <article><div data-testid="tweetText">Reply</div><a href="/jo/status/51">Apr 21, 2025</a></article>`,
    "https://x.com/kim/status/20",
  );
  assert.match(
    r.contentMarkdown,
    /See @sam and \[@sam\]\(https:\/\/outside.example\/sam\)/,
  );
  assert.match(r.contentMarkdown, /· 2025-04-20\n/);
  assert.match(
    r.contentMarkdown,
    /\[2025-04-21\]\(https:\/\/x.com\/jo\/status\/51\)/,
  );
  assert.match(r.content, /href="https:\/\/x.com\/sam"/);
  assert.match(r.content, /href="https:\/\/x.com\/lee\/status\/12"/);
});

test("code after a list keeps original tabs in HTML and data, with tab stops in the Markdown preview", async () => {
  const source = "function first() {\n\treturn 'a\tb';\n}";
  const r = await read(
    '<ol><li>Try this function.</li></ol><pre><code class="language-js">' +
      source +
      "</code></pre>",
  );
  assert.equal(r.codeBlocks[0].code, source);
  assert.ok(r.content.includes("\n\treturn"));
  assert.ok(
    r.contentMarkdown.includes(
      "1. Try this function.\n" + "\x60".repeat(3) + "js\n",
    ),
  );
  assert.ok(r.contentMarkdown.includes("\n    return 'a\tb';"));
});

test("tab-sensitive source, strings and unlabeled snippets remain literal", async () => {
  for (const [lang, source] of [
    ["makefile", "build:\n\techo ready"],
    ["python", "def demo():\n\tpass"],
    ["", "column\n\tvalue"],
    ["js", "const data = \x60first\n\tsecond\x60"],
    ["ts", "const s = 'one\\\n\ttwo'"],
  ]) {
    const r = await read(
      '<pre><code class="language-' + lang + '">' + source + "</code></pre>",
    );
    assert.ok(r.contentMarkdown.includes(source));
    assert.equal(r.codeBlocks[0].code, source);
  }
});

test("nested emphasis keeps its source boundary after a footnote, and preserves word fragments", async () => {
  const r = await read(
    '<p>It <i>can</i><span role="doc-noteref" id="fnref1" class="footnote-reference"><sup><span><a href="#fn1"><span>[1]</span></a></span></sup></span><i><span> still</span></i> work for some<i>one</i>.</p><ol><li id="fn1">Details.</li></ol>',
  );
  assert.ok(
    r.contentMarkdown.includes("*can*[^1] *still* work for some*one*."),
  );
});

test("an empty-alt author portrait is not an article illustration even if repeated near the credits", async () => {
  const head =
    '<title>A design notebook</title><meta name="author" content="Elena Diaz">';
  const photo = '<img src="/portrait.jpg" alt="">';
  const doc = await read(
    head +
      "<article><header><div>" +
      photo +
      "<span>Elena Diaz</span><span>Reporter</span></div></header>" +
      '<p>We worked with a local designer to illustrate the tools used in our studio.</p><figure><img src="/keep.jpg" alt=""></figure>' +
      "<div>" +
      photo +
      "<p>Elena writes about tools and design.</p></div></article>",
  );
  assert.deepEqual(doc.authors, ["Elena Diaz"]);
  assert.deepEqual(
    doc.images.map((image) => image.src),
    ["https://example.org/keep.jpg"],
  );
});

test("skip unusable image candidates without losing the full source or a real caption", async () => {
  const r = await read(
    '<figure><img data-src="/cleardot.gif" src="/original.png" alt="Depth profile"><figcaption>Depth by season</figcaption></figure>' +
      '<picture><source srcset="/max/40/small.png?q=15 1x"><img src="/curve.png" alt="Curve"></picture>' +
      '<img src="data:image/png;base64,AA" srcset="/larger.png 2x, /smaller.png 1x" alt="Map">',
  );
  assert.deepEqual(
    r.images.map((v) => new URL(v.src).pathname),
    ["/original.png", "/curve.png", "/larger.png"],
  );
  assert.match(r.contentMarkdown, /Depth by season/);
  assert.doesNotMatch(r.contentMarkdown, /base64|cleardot|small\.png/);
});

test("embeds remain navigable without forwarding a live frame or query-string markup", async () => {
  const src = "https://player.vimeo.com/video/12345?h=abc&title=0";
  const r = await read(
    '<p>Watch the interview.</p><iframe src="' +
      src +
      '" allow="autoplay" onload="bad()"></iframe>',
  );
  assert.equal(r.embeds[0].src, src);
  assert.ok(r.contentMarkdown.includes(src));
  assert.match(r.content, /<a href="https:\/\/player\.vimeo\.com\//);
  assert.doesNotMatch(r.contentMarkdown + r.content, /iframe|autoplay|onload/);
});

test("a second citation to the same footnote retains the paragraph that cites it", async () => {
  const note = '<sup><a href="#fn1">1</a></sup>';
  const r = await read(
    "<article><p>First study." +
      note +
      "</p><p>The result was replicated." +
      note +
      "</p>" +
      '<section><h2>References</h2><ol><li id="fn1">Primary sources.</li></ol></section></article>',
  );
  assert.match(r.contentMarkdown, /The result was replicated\.\[\^1\]/);
  assert.equal(r.footnotes.length, 1);
});

test("inline math retains a single variable even when nearby pictures are decorative", async () => {
  const r = await read(
    '<p>Length <math><mi>L</mi></math> controls the delay.</p><svg aria-hidden="true" width="8" height="8"></svg>',
  );
  assert.match(r.contentMarkdown, /Length \$L\$ controls/);
  assert.deepEqual(r.equations, [{ latex: "L", display: false }]);
});

test("respect written math, and retain intentional nonbreaking space in fallback math text", async () => {
  const r = await read(
    "<p><mjx-container><math><mtext>\n   for&nbsp;\n</mtext><mi>q</mi></math></mjx-container></p>" +
      '<div class="katex"><math><semantics><mi>X</mi><annotation encoding="application/x-tex">\\text{if  true }x</annotation></semantics></math></div>',
  );
  assert.deepEqual(
    r.equations.map((e) => e.latex),
    ["\\text{for } q", "\\text{if  true }x"],
  );
});

test("long-form media never rewrites a third-party image query as a platform variant", async () => {
  const r = await read(
    '<main data-testid="twitterArticleRichTextView"><p>Slide</p><img src="https://cdn.example.org/media/1.jpg?name=small" alt="Slide"></main>',
  );
  assert.equal(
    r.images[0].src,
    "https://cdn.example.org/media/1.jpg?name=small",
  );
});

test("a paper retains the PDF and math even when a timing widget sits above it", async () => {
  const r = await read(
    '<main><div role="status" aria-hidden="true">Page loaded in 28ms</div><a href="/original.pdf">Paper</a><p>The result holds for <span class="katex"><math><semantics><annotation encoding="application/x-tex">x&gt;3</annotation></semantics></math></span>.</p></main>',
  );
  assert.match(
    r.contentMarkdown,
    /\[Paper\]\(https:\/\/example.org\/original.pdf\)/,
  );
  assert.match(r.contentMarkdown, /\$x>3\$/);
  assert.doesNotMatch(r.contentMarkdown, /Page loaded/);
});

test("hidden attachment variants and other feed items never supply an image", async () => {
  const r = await read(
    '<div class="feedPermalinkUnit-a"><div class="feedCommentBody-a">My note</div><div class="imageGrid-a"><div hidden><img src="/hidden.jpg"></div><img src="/visible.jpg" alt="Sketch"></div></div>',
  );
  assert.deepEqual(r.images, [
    { src: "https://example.org/visible.jpg", alt: "Sketch" },
  ]);
  const multiple = await read(
    '<div><div class="feedCommentBody-a">Two words</div><div class="feedCommentBody-b">Short</div></div><div class="imageGrid-a"><img src="/outside.jpg"></div>',
  );
  assert.deepEqual(multiple.images, []);
});

test("a mention inside code or an unrelated profile link stays literal", async () => {
  const doc = await read(
    '<article><div data-testid="tweetText"><code>[@lee](https://x.com/lee)</code></div></article><article><div data-testid="tweetText"><a href="/someone">@lee</a> is a label.</div></article>',
    "https://x.com/doc/status/400",
  );
  assert.ok(doc.contentMarkdown.includes("[@lee](https://x.com/lee)"));
  assert.ok(doc.contentMarkdown.includes("[@lee](https://x.com/someone)"));
});
