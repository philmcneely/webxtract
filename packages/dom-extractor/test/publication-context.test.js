import test from "node:test";
import assert from "node:assert/strict";
import { extract } from "../dist/index.js";

const url = "https://fieldwork.example/journal/tides";
const rich = { url, formats: ["text", "html", "markdown"] };
const prose = [
  "The team recorded the height of each wave at the harbor over a full season. We compared those readings with the measurements collected by a station on the other side of the bay.",
  "A second group measured how the shoreline changed after a storm. Their work helped explain why the two datasets differ across locations.",
  "We repeated the experiment with new equipment and published the results so that other observers could compare their own findings.",
]
  .map((s) => "<p>" + s + "</p>")
  .join("");
const page = (body, head = "") =>
  "<html><head><title>Tides</title>" +
  head +
  "</head><body><main><article><h1>Tides</h1>" +
  body +
  "</article></main></body></html>";
for (const [name, other] of [
  [
    "footnote",
    "<p><b><sup>7</sup> Note 2021-05-09:</b> The original sensor failed.</p>",
  ],
  [
    "bibliography",
    '<ol class="references"><li><cite>Ocean Survey</cite>. January 4, 2019.</li></ol>',
  ],
  [
    "related card",
    '<section class="related-news"><a href="/rain">Rain</a><time datetime="2025-01-04">January 4, 2025</time></section>',
  ],
  ["revision", "<p><small>Survey team. Last updated: 4 May 2022</small></p>"],
  [
    "modified itemprop",
    '<time itemprop="dateModified" datetime="2021-04-11">April 11, 2021</time>',
  ],
  [
    "revision label",
    '<p>Revised on <time datetime="2024-03-02">March 2, 2024</time></p>',
  ],
])
  test(name + " does not independently establish publication", async () => {
    for (const options of [rich, { url }]) {
      const r = await extract(page(other + prose), options);
      assert.equal(r.publishedAt, null);
      assert.equal(r.publishedAtRaw, null);
      if (options === rich) assert.equal(r.published, "");
    }
  });
test("independent page metadata survives repeated evidence in a citation", async () => {
  const r = await extract(
    page(
      prose +
        '<footer class="references"><time datetime="2020-03-10">March 10</time></footer>',
      '<meta property="article:published_time" content="2020-03-10">',
    ),
    rich,
  );
  assert.equal(r.publishedAt, "2020-03-10");
});
test("cards on a collection do not supply the publication date", async () => {
  const cards = ["Marsh", "River", "Coast"]
    .map(
      (name, i) =>
        '<article><h2><a href="/' +
        name +
        '">' +
        name +
        '</a></h2><time datetime="2023-07-0' +
        (i + 1) +
        '">July</time><p>More observations and weekly field notes.</p></article>',
    )
    .join("");
  const r = await extract(
    "<main><h1>Weekly bulletins</h1>" + cards + "</main>",
    rich,
  );
  assert.equal(r.publishedAt, null);
  const story = await extract(
    page(
      '<time datetime="2020-02-02">February 2, 2020</time>' +
        prose +
        "<aside>" +
        cards +
        "</aside>",
    ),
    rich,
  );
  assert.equal(story.publishedAt, "2020-02-02");
});
test("publisher guesses respect the host, section labels and explicit branding", async () => {
  for (const [title, site] of [
    ["Fieldwork - Rainfall outlook", "fieldwork.example"],
    ["Ocean depth - Reference", "fieldwork.example"],
    ["Ocean depth - Maritime Review", "Maritime Review"],
  ]) {
    const r = await extract(
      "<title>" + title + "</title><article>" + prose + "</article>",
      rich,
    );
    assert.equal(r.site, site);
  }
  const r = await extract(
    page(prose, '<meta property="og:site_name" content="Reference">'),
    rich,
  );
  assert.equal(r.site, "Reference");
});
test("portable links preserve video and social destinations without image markup", async () => {
  const sources = [
    "https://www.youtube-nocookie.com/embed/z3a",
    "https://platform.twitter.com/embed/Tweet.html?id=411",
    "https://player.vimeo.com/video/234?h=h1&title=0",
  ];
  const r = await extract(
    page(
      prose + sources.map((v) => '<iframe src="' + v + '"></iframe>').join(""),
    ),
    rich,
  );
  assert.deepEqual(
    r.embeds.map((e) => e.src),
    [
      "https://www.youtube.com/watch?v=z3a",
      "https://x.com/i/status/411",
      sources[2],
    ],
  );
  for (const e of r.embeds) assert.ok(r.markdown.includes("](" + e.src + ")"));
  assert.doesNotMatch(r.markdown, /!\[/);
  assert.doesNotMatch(r.html, /<img|<iframe/);
  assert.equal(r.html.match(/<a href=/g).length, 3);
});
test("a visible summary, full-size illustration and internal prose survive wrapped layouts", async () => {
  const lead =
    "A seasonal survey of the northern shore provides a rare look at sediment patterns in shallow bays.";
  const detail =
    'A second set of observations is also available in the <a href="/log">station log</a> for groups extending the study to other bays.';
  const html = page(
    '<section><img src="data:image/png;base64,xxx" alt="Tides"><img width="800" src="/bay.jpg" alt="Bay cross section"></section><div><p>' +
      lead +
      "</p></div><div>" +
      prose +
      "<div><div><p>" +
      detail +
      "</p></div></div>" +
      prose +
      "</div>",
    '<meta name="description" content="' + lead + '">',
  );
  const doc = await extract(html, rich);
  assert.ok(doc.bodyText.includes(lead));
  assert.match(doc.bodyText, /observations is also available/);
  assert.match(doc.markdown, /bay\.jpg/);
  assert.doesNotMatch(doc.markdown, /base64/);
  const unseen = await extract(
    page(prose, '<meta name="description" content="' + lead + '">'),
    rich,
  );
  assert.ok(!unseen.markdown.includes(lead));
});
test("a latest edit on the page cannot displace the original publication timestamp", async () => {
  const html = page(
    "<p>Last updated: September 15, 2022</p>" + prose,
    '<meta property="article:published_time" content="2021-04-06T13:00:00Z">',
  );
  for (const options of [rich, { url }])
    assert.equal((await extract(html, options)).publishedAt, "2021-04-06");
});
test("the current post can own a date in a feed with other posts", async () => {
  const feed =
    '<main><h1>Community</h1><article><a href="/journal/tides"><time datetime="2021-08-15">August 15</time></a><p>Local observations</p></article><article><a href="/other"><time datetime="2024-10-02">October 2</time></a></article></main>';
  assert.equal((await extract(feed, rich)).publishedAt, "2021-08-15");
});

test("an article with multiple paragraphs can own a date between smaller entries", async () => {
  const card =
    '<article><h2><a href="/survey">Survey</a></h2><p>Older field report</p></article>';
  const r = await extract(
    "<main>" +
      card +
      '<article><h2>Tides</h2><time datetime="2023-06-15">June 15, 2023</time>' +
      prose +
      "</article>" +
      card +
      "</main>",
    rich,
  );
  assert.equal(r.publishedAt, "2023-06-15");
});
test("a player in structured announcement markup is also a link", async () => {
  const data = JSON.stringify([
    {
      announcement_body: {
        headline: "Survey",
        body: 'First recording [previewyoutube="ocean"][/previewyoutube]',
      },
    },
  ]);
  const r = await extract(
    "<div data-partnereventstore='" + data + "'></div>",
    rich,
  );
  assert.match(
    r.markdown,
    /\[YouTube\]\(https:\/\/www\.youtube\.com\/watch\?v=ocean\)/,
  );
  assert.doesNotMatch(r.markdown, /!\[/);
});
