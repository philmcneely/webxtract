import test from "node:test";
import assert from "node:assert/strict";
import { extract } from "../dist/index.js";

const options = {
  url: "https://coast.example/reports/harbor",
  formats: ["text", "markdown", "html"],
};
const story = `
  <p>The city is opening the new harbor trail this week after three years of construction. Volunteers mapped the path along the water and helped plan the accessible crossing.</p>
  <p>Residents will be able to reach the ferry terminal on foot for the first time. The route connects two neighborhoods that were previously separated by the tracks.</p>
  <p>During the summer the maintenance team will monitor the new plantings along the bridge. A second phase of the project will begin in the fall.</p>`;
function page(meta, lead = "", body = story) {
  return `<title>Harbor trail opens</title>
    <meta property="og:site_name" content="Coast News">
    <meta property="og:title" content="Harbor trail opens">
    <meta property="og:type" content="article">
    ${meta}
    <main><article>${lead}<h1>Harbor trail opens</h1>
    <div class="article-content">${body}</div></article></main>`;
}
test("an explicit Open Graph article credit can match the publisher", async () => {
  const doc = await extract(
    page('<meta property="og:article:author" content="Coast News">'),
    options,
  );
  assert.deepEqual(doc.authors, ["Coast News"]);
  assert.equal(doc.author, "Coast News");
  const unsigned = await extract(page(""), options);
  assert.deepEqual(unsigned.authors, []);
});

const caption = "The new footbridge at sunrise, photographed from the ferry.";
const photo = '<img width="750" src="/bridge.jpg" alt="Footbridge">';
test("keep a captioned lead before the headline without importing its wrapper", async () => {
  const lead = `<div><span>Watch live</span>${photo}<span class="photo-caption">${caption}</span></div>`;
  const doc = await extract(page("", lead), options);
  assert.match(doc.markdown, /bridge\.jpg/);
  assert.ok(doc.bodyText.startsWith(caption));
  assert.equal(doc.html.split(caption).length, 2);
  assert.doesNotMatch(doc.markdown, /Watch live/);
});
test("a nearby recommendation or a hidden photo is not a lead", async () => {
  for (const attrs of ['class="related-posts"', "hidden"]) {
    const lead = `<figure ${attrs}>${photo}<figcaption>${caption}</figcaption></figure>`;
    const doc = await extract(page("", lead), options);
    assert.doesNotMatch(doc.markdown, /bridge\.jpg|at sunrise/);
  }
});
test("keep editorial links but discard sharing controls, tags and comment prompts", async () => {
  const body = `<ul class="social-bar"><li><a href="/share">Tweet</a></li></ul>
    ${story}<p>Read the <a href="/share">share agreement</a>.</p>
    <div class="post-tags"><a href="/tags/city">City tag</a></div>
    <div id="share_wrapper"><a href="#top">Back to top</a></div>
    <div class="comment-link"><a href="#respond">Join the discussion</a></div>`;
  const doc = await extract(page("", "", body), options);
  assert.match(doc.markdown, /share agreement/);
  assert.doesNotMatch(doc.markdown, /City tag|Tweet|Back to top|Join the discussion/);
});
test("a visible figure belongs to its own headline", async () => {
  const figure = `<figure>${photo}<figcaption>${caption}</figcaption></figure>`;
  const doc = await extract(page("", figure), options);
  assert.ok(doc.bodyText.startsWith(caption));
  assert.equal(doc.images[0].src, "https://coast.example/bridge.jpg");
  const separate = await extract(page("", figure + "<h2>Earlier coverage</h2>"), options);
  assert.doesNotMatch(separate.markdown, /bridge\.jpg|at sunrise/);
});
