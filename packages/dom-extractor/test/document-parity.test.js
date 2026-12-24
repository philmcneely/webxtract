import test from "node:test";
import assert from "node:assert/strict";
import { extract } from "../dist/index.js";

const read = (html, url = "https://journal.test/read") =>
  extract(html, { url, formats: ["text", "html", "markdown"] });

const prose = `
  <p>Our team spent the winter measuring how much water the sandstone absorbs after each storm. We sampled three locations to account for changes in elevation.</p>
  <p>Our instruments recorded the time and the total amount of water. The measurements proved consistent across the sites even during heavy rain.</p>
  <p>We saved the records in a public archive so other groups can replicate the experiment and check the results.</p>`;

test("a tutorial keeps the introduction, code and definition list without the controls", async () => {
  const doc = await read(`<title>Database guide</title><article>
    <h3>Counting rows</h3><p>Run the following query:</p>
    <div role="listbox"><div>Switch dialect</div></div>
    <div><pre><code class="language-sql">select count(*) from logs;</code></pre></div>
    <dl><dt>Result</dt><dd>The number of records.</dd></dl>
    <p>Repeat for each table.</p></article>`);
  assert.match(
    doc.markdown,
    /### Counting rows[\s\S]*select count[\s\S]*number of records[\s\S]*Repeat/,
  );
  assert.equal(doc.codeBlocks[0].language, "sql");
  assert.doesNotMatch(doc.bodyText, /Switch dialect/);
});

test("header datelines beat timestamps on related cards", async () => {
  const doc = await read(`<title>Winter field work</title><main><article>
    <div><p class="date">July 18, 2024</p><a href="/earth">Geology</a></div>
    <h1>Winter field work</h1>${prose}</article>
    <aside><a href="/other"><time datetime="2023-11-02T13:30">Nov 2, 2023</time>Earlier findings</a></aside></main>`);
  assert.equal(doc.publishedAt, "2024-07-18");
  assert.equal(doc.publishedAtRaw, "July 18, 2024");
});

test("a publisher may be explicitly credited, but a date is never a byline", async () => {
  const html = `<title>Riverbeds</title><meta property="og:site_name" content="Coastal Survey">
    <article><h1>Riverbeds</h1><p class="byline">Published May 12, 2025</p>${prose}</article>`;
  assert.deepEqual((await read(html)).authors, []);
  const doc = await read(
    '<meta name="author" content="Coastal Survey">' + html,
  );
  assert.deepEqual(doc.authors, ["Coastal Survey"]);
});

test("credits preserve role text without turning jobs into authors", async () => {
  const doc =
    await read(`<title>Measuring rainfall</title><main><h1>Measuring rainfall</h1>
    <div><p>October 14, 2025</p><p>Maya Chen, Hydrologist, and Emily Xu, Field Director</p></div>
    ${prose}</main>`);
  assert.equal(
    doc.author,
    "Maya Chen, Hydrologist, and Emily Xu, Field Director",
  );
  assert.deepEqual(doc.authors, ["Maya Chen", "Emily Xu"]);
  assert.equal(doc.authorConfidences.length, 2);
  assert.doesNotMatch(doc.markdown, /Field Director/);
});

test("a linked credit keeps the name and excludes the profile URL", async () => {
  const doc =
    await read(`<title>Observations</title><meta name="author" content="Ada Blair - https://journal.test/ada">
    <article><h1>Observations</h1>${prose}</article>`);
  assert.deepEqual(doc.authors, ["Ada Blair"]);
});

test("a CSS variable is not a hidden declaration", async () => {
  const doc =
    await read(`<main><div style="--tools-display: none"><p>最初の観察です。</p>
    <div style="display:none !important"><p>Do not display</p></div><p>最後の観察です。</p></div></main>`);
  assert.match(doc.bodyText, /最初の観察/);
  assert.doesNotMatch(doc.bodyText, /Do not display/);
});

test("an index preserves article cards, while recommendations stay outside a story", async () => {
  const entries = ["Granite", "Basalt", "Marble"]
    .map(
      (name) =>
        `<article><a href="/${name}">${name}</a><p>Background and field notes.</p></article>`,
    )
    .join("");
  const doc = await read(
    `<article><section><h1>Catalogue</h1><p>Explore these field notes about the origins of common rocks, collected during the summer expedition.</p>${entries}</section></article>`,
  );
  assert.match(doc.markdown, /Granite[\s\S]*Basalt[\s\S]*Marble/);
  const post = await read(
    `<article><h1>Winter</h1>${prose}<div class="related-posts">${entries}</div></article>`,
  );
  assert.doesNotMatch(post.bodyText, /Granite|Marble/);
});

test("a thread's original post outranks a reply", async () => {
  const doc =
    await read(`<div class="thing link" data-subreddit="geology" data-author="field_team">
    <a class="title" href="/r/geology/notes">Notes</a><div class="md"><p>Field observations</p></div></div>
    <div class="commentarea"><div class="thing comment"><a class="author">reader</a>
    <div class="md"><p>Interesting samples.</p></div></div></div>`);
  assert.equal(doc.author, "field_team");
  assert.equal(doc.site, "r/geology");
  assert.equal(doc.title, "Notes");
});
