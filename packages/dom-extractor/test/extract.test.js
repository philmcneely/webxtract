import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { extract, extractMany, ExtractError } from "../dist/index.js";
import { chooseBlocks } from "../src/selection.js";

import { reference } from "../research/v10/reference.mjs";

test("each standalone runtime stays under 100 decimal KB gzipped", () => {
  for (const file of ["../dist/index.js", "../dist/browser.js"]) {
    const bytes = gzipSync(readFileSync(new URL(file, import.meta.url)), { level: 9 }).length;
    assert.ok(bytes < 100000, file + " weighs " + bytes + " bytes gzipped");
  }
});

test("rejects invalid or oversized inputs", async () => {
  for (const bad of [
    "",
    null,
    "https://example.com",
    "<html>" + "a".repeat(10485760),
  ]) {
    await assert.rejects(() => extract(bad), ExtractError);
  }
});

test("long gap suppresses weak suggestions but permits a second strong region", () => {
  const b = Array.from({ length: 24 }, () => ({
    tag: "p",
    context: { inArticle: true },
    wordCount: 50,
    linkWordCount: 0,
  }));
  const p = new Float32Array(24);
  p[0] = 0.9;
  p[20] = 0.6;
  p[22] = 0.95;
  assert.deepEqual(chooseBlocks(b, p, 0.5), [0, 22]);
});

const title = "Using a queue to distribute work across many machines";
const body = Array.from(
  { length: 10 },
  (_, i) =>
    "<p>In experiment " +
    i +
    " each worker takes a message off the queue and processes it. We can control the number of jobs in flight by adjusting the number of available workers.</p>",
).join("");

for (const name of [null, "Tae Kim"]) {
  test("extracts article " + (name ? "with credit" : "without credit"), async () => {
    const html =
      "<html><head><title>" +
      title +
      "</title>" +
      (name ? '<meta name="author" content="' + name + '">' : "") +
      "</head><body><article><h1>" +
      title +
      "</h1>" +
      (name
        ? '<p class="byline">By <a rel="author">' + name + "</a></p>"
        : "") +
      '<time datetime="2025-04-10">April 10, 2025</time>' +
      body +
      "</article><footer>Post on LinkedIn</footer></body></html>";
    const result = await extract(html, {
      url: "https://example.com/blog/distributing-work",
    });
    assert.equal(result.isArticle, true);
    assert.equal(result.title, title);
    assert.equal(result.publishedAt, "2025-04-10");
    assert.deepEqual(result.authors, name ? [name] : []);
    assert.ok(result.authorPresence >= 0 && result.authorPresence <= 1);
    assert.match(result.bodyText, /experiment 9/);
    assert.doesNotMatch(result.bodyText, /LinkedIn/);
  });
}

for (const separator of ["paragraphs", "breaks"]) {
  test("recovers prose from a one-row layout table with " + separator, async () => {
    const prose = separator === "paragraphs" ? body :
      "<font>September 2026<br><br>" +
      body.replaceAll("</p><p>", "<br> \n <br>").slice(3, -4) + "</font>";
    const html = `<html><head><title>${title}</title></head><body>
      <table><tr><td><a href="/">Home</a></td>
      <td><img alt="${title}">${prose}</td></tr></table></body></html>`;
    const r = await extract(html, { url: "https://example.org/essay.html" });
    assert.equal(r.isArticle, true);
    assert.equal(r.title, title);
    assert.equal(r.bodyBlockIds.length, 10);
    assert.equal(r.bodyText, body.replaceAll("</p><p>", "\n\n").slice(3, -4));
  });
}

test("data and code tables stay together even with long paragraphs", async () => {
  const code = body.replaceAll("</p><p>", "\n\n").slice(3, -4);
  const html = `<head><title>${title}</title></head><body><article><h1>${title}</h1>${body}
    <table><tr><th>Run</th><th>Notes</th></tr>
    <tr><td>42</td><td>${body}</td></tr></table>
    <table><tr><td>1</td><td><pre>${code}</pre></td></tr></table>
    </article></body>`;
  const { features } = await reference("features.js");
  const trace = features(html, false);
  assert.deepEqual(trace.blocks.map(b => b.tag), ["h1", ...Array(10).fill("p"), "table", "table"]);
});

test("extractMany handles mixed valid and invalid pages", async () => {
  const html = readFileSync(new URL("../../../examples/article.html", import.meta.url), "utf8");
  const batch = await extractMany([html, "not html"], {
    url: "https://example.org/blog/batched-writes",
  });
  assert.equal(batch.results.length, 2);
  assert.equal(batch.results[0].status, "ok");
  assert.equal(batch.results[0].result.title, "Why we batched our writes");
  assert.deepEqual(batch.results[0].result.authors, ["Tae Kim"]);
  assert.equal(batch.results[1].status, "error");
});

import { trimPage } from "../src/prune.js";
import { spanFeatures } from "../src/boundary.js";
import { extractMany as parallel } from "../dist/batch.js";
test("skip chrome while retaining article, footer bylines and structured data", () => {
  const input =
    '<script>const a="<nav>"</script><script type="application/ld+json">{}</script><nav><nav>submenu</nav>bar</nav><form><article>story</article></form><footer class="byline">Writer</footer>';
  const kept = trimPage(input);
  assert.ok(!kept.includes("submenu") && !kept.includes("const a"));
  for (const word of ["ld+json", "story", "Writer"])
    assert.ok(kept.includes(word));
  assert.equal(trimPage("<aside>no closing tag"), "<aside>no closing tag");
});
test("span features use the correct neighbors and never divide by zero", () => {
  const p = [0.2, 0.9, 0.5],
    z = spanFeatures(
      p,
      p.map(() => new Array(29).fill(0)),
    );
  assert.equal(z.length, 135);
  assert.ok(z.every(Number.isFinite));
  assert.ok(Math.abs(z[49] - 0.2) < 1e-6);
  assert.equal(z[50], 0.5);
  assert.ok(spanFeatures([0], [new Array(29).fill(0)]).every(Number.isFinite));
});
test("worker results match single-page inference in order and errors are isolated", async () => {
  const html = "<html><body><p>Example</p></body></html>";
  const batch = await parallel([{ html }, { html: "" }, { html }], {
    workers: 2,
  });
  assert.deepEqual(batch[0].result, await extract(html));
  assert.ok(batch[1].error);
  assert.deepEqual(batch[2], batch[0]);
  assert.deepEqual(await parallel([]), []);
});

test("place nested streamed sections in document order without executing JS", () => {
  const html =
    '<main><template id="B:1"></template></main>' +
    '<div hidden id="S:1"><h1>Title</h1><template id="P:4"></template></div>' +
    '<script>throw Error();$RC("B:1","S:1")</script>' +
    '<div hidden="" id="S:2"><div><p>Body</p></div></div>' +
    '<script>$RS("S:2","P:4")</script><div hidden>Unrelated</div>';
  assert.equal(trimPage(html),
    "<main><h1>Title</h1><div><p>Body</p></div></main><div hidden>Unrelated</div>");
});

test("ignore unmatched, unclosed and unconfirmed streamed segments", () => {
  const source = '<template id="P:1"></template><div hidden id="S:1">Text';
  assert.equal(trimPage(source + '</div>'), source + '</div>');
  assert.equal(trimPage(source + '<script>$RS("S:1","P:1")</script>'), source);
  assert.equal(trimPage(source + '</div><script>$RS("S:1","P:3")</script>'), source + '</div>');
});

test("packaged extractor recovers streamed prose and decodes named entities", async () => {
  const text = body.replace("experiment 2", "experiment 2 &copy; &euro;");
  const html = '<article><h1>' + title + '</h1><template id="P:1"></template></article>' +
    '<div hidden id="S:1">' + text + '</div><script>$RS("S:1","P:1")</script>';
  const result = await extract(html);
  assert.equal(result.isArticle, true);
  assert.match(result.bodyText, /experiment 2 © €/);
  assert.match(result.bodyText, /experiment 9/);
});

function block(text, flag, tag = "p") {
  return {
    tag, text, wordCount: 40, linkWordCount: 0,
    context: { inArticle: true, chromeClassFlags: new Set(flag ? [flag] : []) },
  };
}

test("remove repeated runs while preserving short repeats and standalone stories", () => {
  const rows = ["a", "b", "c", "a", "b", "c", "d", "a"].map(x => block(x));
  rows.push(block("comment", "comment"), block("recommendation", "related"));
  const select = b => chooseBlocks(b, b.map(() => 0.99), 0.5);
  assert.deepEqual(select(rows), [0, 1, 2, 6, 7]);
  assert.deepEqual(select(rows.slice(-2)), [0, 1]);
});

test("restore a series of tables under headings, leave isolated panels alone", () => {
  const h = block("Plan", null, "h3"), table = block("Data", null, "table");
  const select = b => chooseBlocks(b, [0.94, 0.3, 0.87, 0.3], 0.5, [1, 0.8, 1, 0.8]);
  assert.deepEqual(select([h, table]), [0]);
  assert.deepEqual(select([h, table, h, table]), [0, 1, 2, 3]);
  assert.deepEqual(select([h, table, h, { ...table, isHidden: true }]), [0, 1, 2]);
});

test("a story with no spaces between Japanese words survives the page gate", async () => {
  const paragraph =
    "東京の公園では今朝から地域の住民が集まり、新しい遊歩道に沿って木を植えました。" +
    "子どもたちは苗木の育て方を学び、来年の春にも観察を続ける予定です。";
  const paragraphs = Array.from({ length: 6 }, (_, i) =>
    "<p>第" + (i + 1) + "回の活動です。" + paragraph + "</p>");
  const heading = "地域の公園で住民が植樹";
  const result = await extract(
    '<html lang="ja"><head><title>' + heading + "</title></head><body>" +
    "<article><h1>" + heading + "</h1>" + paragraphs.join("") + "</article></body></html>",
  );
  assert.equal(result.isArticle, true);
  assert.ok(result.bodyText.includes("第1回の活動です。" + paragraph));
  assert.ok(result.bodyText.includes("第6回の活動です。" + paragraph));
});

test("a brief article keeps its ending and omits the trailing navigation", async () => {
  const lead = "Servers distribute jobs across a queue. Each worker runs one job and records the outcome.";
  const end = "An independent monitor retries work if a machine stops responding before its deadline.";
  const html = "<html><head><title>" + title + "</title></head><body>" +
    "<article><h1>" + title + "</h1><p>" + lead + "</p><p>" + end +
    "</p></article><nav><a href='/more'>Read more stories</a></nav></body></html>";
  const result = await extract(html);
  assert.ok(result.bodyText.includes(lead));
  assert.ok(result.bodyText.endsWith(end));
});

test("both entry points use this package's release and checkpoint", async () => {
  const read = path => readFileSync(new URL(path, import.meta.url));
  const { name, version } = JSON.parse(read("../package.json"));
  const browser = await import("../../../site/webxtract.browser.mjs");
  const node = await import("../dist/index.js");
  const versionId = name + "-" + version;
  assert.equal(node.modelVersion, versionId);
  assert.equal(browser.modelVersion, versionId);
  assert.deepEqual(read("../dist/browser.js"), read("../../../site/webxtract.browser.mjs"));
  const input = "<article><h1>" + title + "</h1>" + body + "</article>";
  assert.deepEqual(await node.extract(input), await browser.extract(input));
  assert.equal((await node.extractMany([input])).modelVersion, versionId);
});

test("an essay keeps its month dateline and ignores a quoted email date", async () => {
  const html = `<head><title>${title}</title></head><body>
    <table><tr><td><img></td><td><table><tr><td><font>
    <table><tr><td><img>Apply for <a href="/signup">startup funding</a></td></tr></table>
    <p>March 2011<br><br>${body.replaceAll("</p><p>", "<br><br>").slice(3, -4)}</p>
    <pre>From: Alice
Date: Fri, Jan 23, 2009
An earlier note that belongs in the essay.</pre>
    </font></td></tr></table></td></tr></table></body>`;
  const r = await extract(html);
  assert.equal(r.isArticle, true);
  assert.equal(r.title, title);
  assert.equal(r.publishedAt, "2011-03-01");
  assert.equal(r.publishedAtRaw, "March 2011");
  assert.doesNotMatch(r.bodyText, /startup funding|March 2011/);
  assert.match(r.bodyText, /experiment 0/);
  assert.match(r.bodyText, /experiment 9/);
  assert.match(r.bodyText, /An earlier note/);
});

test("month-only datelines default to day one and preserve the raw date", async () => {
  const browser = await import("../dist/browser.js");
  const html = `<article><h1>${title}</h1><p>September 2016<br><br>Opening note.</p>${body}</article>`;
  for (const run of [extract, browser.extract]) {
    for (const formats of [["text"], ["markdown"]]) {
      const result = await run(html, { formats });
      assert.equal(result.publishedAt, "2016-09-01");
      assert.equal(result.publishedAtRaw, "September 2016");
    }
  }
});

test("prefer explicit days and ignore month references in prose or archive links", async () => {
  const page = (header) => `<article><h1>${title}</h1>${header}${body}</article>`;
  const full = await extract(page("<time>March 2022</time><p>19 March 2022</p>"));
  assert.equal(full.publishedAt, "2022-03-19");
  assert.equal(full.publishedAtRaw, "19 March 2022");
  const archive = await extract(page(
    '<p>We started in March 2022.</p><p><a href="/archive">May 2022</a></p>',
  ));
  assert.equal(archive.publishedAt, null);
});
