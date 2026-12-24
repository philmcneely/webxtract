import { test } from "node:test";
import assert from "node:assert/strict";
import { extract } from "../dist/index.js";

const description = "Made with brushed cotton and foldable handles. This tote contains a removable laptop sleeve and multiple interior compartments.";
const cards = Array.from({ length: 8 }, (_, i) => `
  <section><a href="/shop/${i}"><img src="/${i}.jpg"> City bag ${i}</a>
  <p>${description}</p><div>$${20 + i}</div><button>Add to bag</button></section>`
).join("");

test("a catalogue with readable prose retains its body without becoming an article", async () => {
  const html = `<script type="application/ld+json">{"@type":"CollectionPage"}</script>
    <h1>Bags</h1><main>${cards}</main>`;
  const text = await extract(html);
  const rich = await extract(html, { formats: ["markdown"] });
  assert.equal(text.isArticle, false);
  assert.equal(rich.isArticle, false);
  assert.equal(text.isArticleConfidence, rich.isArticleConfidence);
  assert.ok(text.bodyText.includes(description));
  assert.ok(rich.markdown.includes(description));
});

test("a review can include prices and controls", async () => {
  const lead = "We tested eight bags over three months of commuting by train to find the best one for carrying a laptop.";
  const html = `<meta property="og:type" content="article">
    <article><h1>Which bag should you carry?</h1>
    <time datetime="2025-04-15">April 15, 2025</time>
    <p>${lead}</p>${cards}</article>`;
  for (const formats of [["text"], ["text", "markdown"]]) {
    const result = await extract(html, { formats });
    assert.equal(result.isArticle, true);
    assert.ok(result.bodyText.includes(lead));
  }
});

test("product metadata can outweigh long prose across output formats", async () => {
  const product = { "@type": ["https://schema.org/Product"], name: "City bag" };
  const html = `<script type="application/ld+json">${JSON.stringify(product)}</script>
    <main><h1>City bag</h1><div>£30</div><button>Buy</button>
    <p>${description} ${description}</p><p>${description}</p></main>`;
  for (const formats of [["text"], ["html"], ["markdown"], ["text", "markdown", "html"]]) {
    const result = await extract(html, { formats });
    assert.equal(result.isArticle, false);
    assert.ok(result.isArticleConfidence >= 0.5 && result.isArticleConfidence <= 1);
    if (formats.includes("text")) assert.ok(result.bodyText.includes(description));
  }
});
