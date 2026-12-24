import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { extract, extractMany, ExtractError } from "../dist/index.js";
import { extractBlocks, parseHtml } from "../src/html-tree.js";
import { trimPage } from "../src/prune.js";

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

test("data and code tables stay together even with long paragraphs", () => {
  const code = body.replaceAll("</p><p>", "\n\n").slice(3, -4);
  const html = `<head><title>${title}</title></head><body><article><h1>${title}</h1>${body}
    <table><tr><th>Run</th><th>Notes</th></tr>
    <tr><td>42</td><td>${body}</td></tr></table>
    <table><tr><td>1</td><td><pre>${code}</pre></td></tr></table>
    </article></body>`;
  const blocks = extractBlocks(parseHtml(html));
  assert.deepEqual(blocks.map((b) => b.tag), ["h1", ...Array(10).fill("p"), "table", "table"]);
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

test("skip chrome while retaining article, footer bylines and structured data", () => {
  const input =
    '<script>const a="<nav>"</script><script type="application/ld+json">{}</script><nav><nav>submenu</nav>bar</nav><form><article>story</article></form><footer class="byline">Writer</footer>';
  const kept = trimPage(input);
  assert.ok(!kept.includes("submenu") && !kept.includes("const a"));
  for (const word of ["ld+json", "story", "Writer"])
    assert.ok(kept.includes(word));
  assert.equal(trimPage("<aside>no closing tag"), "<aside>no closing tag");
});

test("place nested streamed sections in document order and ignore invalid ones", () => {
  const html =
    '<main><template id="B:1"></template></main>' +
    '<div hidden id="S:1"><h1>Title</h1><template id="P:4"></template></div>' +
    '<script>throw Error();$RC("B:1","S:1")</script>' +
    '<div hidden="" id="S:2"><div><p>Body</p></div></div>' +
    '<script>$RS("S:2","P:4")</script><div hidden>Unrelated</div>';
  assert.equal(trimPage(html),
    "<main><h1>Title</h1><div><p>Body</p></div></main><div hidden>Unrelated</div>");
  const source = '<template id="P:1"></template><div hidden id="S:1">Text';
  assert.equal(trimPage(source + "</div>"), source + "</div>");
  assert.equal(trimPage(source + '<script>$RS("S:1","P:1")</script>'), source);
  assert.equal(trimPage(source + '</div><script>$RS("S:1","P:3")</script>'), source + "</div>");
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

test("article subtypes in a JSON-LD graph supply the publication day", async () => {
  const stamp = "2024-05-17T09:00:00+02:00";
  const schema = {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "Organization", datePublished: "2020-01-01" },
      { "@type": "AdvertiserContentArticle", headline: title, datePublished: stamp,
        dateCreated: "2024-05-12", dateModified: "2024-05-19" },
    ],
  };
  const html = `<script type="application/ld+json">${JSON.stringify(schema)}</script>
    <article><h1>${title}</h1>${body}</article>`;
  for (const formats of [["text"], ["markdown"]]) {
    const result = await extract(html, { formats });
    assert.equal(result.publishedAt, "2024-05-17");
    assert.equal(result.publishedAtRaw, stamp);
  }
});

test("visible Ukrainian and Russian datelines work without structured metadata", async () => {
  for (const [raw, iso] of [
    ["22 грудня 2026", "2026-12-22"],
    ["29 ФЕВРАЛЯ 2024", "2024-02-29"],
    ["31 квітня 2025", null],
  ]) {
    const html = `<article><h1>${title}</h1><div><span>Дата:</span> ${raw}</div>${body}</article>`;
    const result = await extract(html);
    assert.equal(result.publishedAt, iso);
    assert.equal(result.publishedAtRaw, iso ? raw : null);
  }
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
  for (const formats of [["text"], ["markdown"]]) {
    const r = await extract(html, { formats });
    assert.equal(r.isArticle, true);
    assert.equal(r.title, title);
    assert.equal(r.publishedAt, "2011-03-01");
    assert.equal(r.publishedAtRaw, "March 2011");
    if (formats[0] === "text") {
      assert.doesNotMatch(r.bodyText, /startup funding|March 2011/);
      assert.match(r.bodyText, /experiment 0/);
      assert.match(r.bodyText, /experiment 9/);
      assert.match(r.bodyText, /An earlier note/);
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

test("recovers anti-FOUC visibility:hidden WeChat-style stories, data-src images, script dates and CJK spacing", async () => {
  const html = `<html><head>
    <meta property="og:title" content="全新译本《挪威的森林》（1）">
    <meta property="og:article:author" content="村上春树">
    <meta property="og:type" content="article">
  </head><body>
    <h1 id="activity-name">全新译本《挪威的森林》（1）</h1>
    <em id="publish_time"></em>
    <div class="rich_media_content" id="js_content" style="visibility: hidden; opacity: 0;">
      <p><font>我三十七岁，那时正坐在波音747客机的座椅上。巨大的机身穿过厚厚的雨云向下降，即将在</font><font><span>汉堡机场</span></font><font>着陆。</font></p>
      <section><img data-src="https://mmbiz.qpic.cn/example/640?wx_fmt=webp" alt=""></section>
      <p><font>飞机一着陆，禁烟标识就熄灭了，天花板的音箱里开始轻声流淌出背景音乐。流逝的时光、再也无法挽回的</font><font><span>思念</span></font><font>。</font></p>
      <p>为了不让头脑胀裂开，我弯下身子，两只手掩住脸庞，身体一动不动。不久，空姐走了过来问我身体是否舒服。</p>
      <p>飞机完全停下来后，人们解开安全带，开始从行李架里取出包和外套。在这个过程中，我一直身处于那片草原。</p>
    </div>
    <script>var ct = "1797920564"; var d = { create_time: '2026-12-22 14:22' };</script>
  </body></html>`;
  const r = await extract(html, {
    url: "https://mp.weixin.qq.com/s/example",
    formats: ["text", "markdown"],
  });
  assert.equal(r.isArticle, true);
  assert.equal(r.title, "全新译本《挪威的森林》（1）");
  assert.deepEqual(r.authors, ["村上春树"]);
  assert.equal(r.publishedAt, "2026-12-22");
  assert.equal(r.publishedAtRaw, "2026-12-22 14:22");
  assert.equal(r.images.length, 1);
  assert.match(r.images[0].src, /^https:\/\/mmbiz\.qpic\.cn\/example\/640/);
  assert.match(r.bodyText, /即将在汉堡机场着陆/);
  assert.match(r.bodyText, /再也无法挽回的思念。/);
  assert.match(r.markdown, /!\[\]\(https:\/\/mmbiz\.qpic\.cn\/example\/640/);
});

test("survives stray </html> after header, CJK underscore titles and hyphenated ISO timestamps", async () => {
  const paras = Array.from(
    { length: 6 },
    (_, i) =>
      `<p>（${i + 1}）各地区、各有关部门要深入贯彻落实党中央、国务院决策部署，推动做好科技金融、绿色金融、普惠金融、养老金融、数字金融“五篇大文章”，完善金融服务体系与政策协同机制。</p>`,
  ).join("");
  const html = `<html><head>
    <title>国务院办公厅关于做好金融“五篇大文章”的指导意见_国务院文件_中国政府网</title>
    <meta name="firstpublishedtime" content="2025-03-05-17:00:00">
  </head><body>
    <div class="header"><ul><li>首页</li><li>简</li><li>繁</li></ul></div>
    </html>
    <div class="container">
      <div class="pchide"><h2>索 引 号：</h2><p>000014349/2025-00030</p></div>
      <table><tbody><tr><td>
        <div id="UCAP-CONTENT">
          <p>各省、自治区、直辖市人民政府，国务院各部委、各直属机构：</p>
          ${paras}
          <p>国务院办公厅</p>
          <p>2025年3月2日</p>
          <p>（此件公开发布）</p>
        </div>
      </td></tr></tbody></table>
    </div>
  </body></html>`;
  const r = await extract(html, {
    url: "https://www.gov.cn/zhengce/zhengceku/202503/content_7010605.htm",
    formats: ["text", "markdown"],
  });
  assert.equal(r.isArticle, true);
  assert.equal(r.title, "国务院办公厅关于做好金融“五篇大文章”的指导意见");
  assert.equal(r.publishedAt, "2025-03-05");
  assert.match(r.bodyText, /五篇大文章/);
  assert.match(r.bodyText, /此件公开发布/);
  assert.doesNotMatch(r.markdown, /索 引 号/);
});

test("unwraps multi-row CJK framing tables into paragraphs without emitting table markup", async () => {
  const articles = Array.from(
    { length: 6 },
    (_, i) =>
      `<p>第${i + 1}条 为规范人民币跨境支付系统业务行为，防范支付风险，保障运营机构和参与者的合法权益，根据有关法律法规制定本规则。</p>`,
  ).join("");
  const html = `<html><head>
    <title>中国人民银行关于印发《人民币跨境支付系统业务规则》的通知</title>
    <meta name="PubDate" content="2025-12-26">
  </head><body>
    <table><tbody>
      <tr><td><div id="zoom">
        <p>中国人民银行上海总部，各省、自治区、直辖市及计划单列市分行，各商业银行及清算机构：</p>
        ${articles}
        <p>本规则自2026年2月1日起施行。</p>
      </div></td></tr>
      <tr><td></td><td>打印本页 关闭窗口</td></tr>
    </tbody></table>
  </body></html>`;
  const r = await extract(html, {
    url: "https://nanjing.pbc.gov.cn/tiaofasi/example/index.html",
    formats: ["text", "markdown"],
  });
  assert.equal(r.isArticle, true);
  assert.equal(r.publishedAt, "2025-12-26");
  assert.ok(r.bodyBlockIds.length >= 6);
  assert.match(r.bodyText, /第6条/);
  assert.doesNotMatch(r.bodyText, /打印本页|关闭窗口/);
  assert.doesNotMatch(r.markdown, /\| --- \|/);
});

test("ignores embedded <article> widgets and noisy finance/crypto chrome in text and markdown", async () => {
  const html = `<html><head>
    <title>Base and Arbitrum Race to Quantum-Proof Wallets</title>
    <meta property="og:type" content="article">
    <meta property="article:published_time" content="2026-12-19T12:00:00Z">
  </head><body><main>
    <header>
      <h1>Base and Arbitrum Race to Quantum-Proof Wallets</h1>
      <ul><li><button><span>Ethereum</span><span>▼ -2.69%</span><span>Trade</span></button></li></ul>
    </header>
    <div class="post-content">
      <h2><button>Summary Hide Show</button></h2>
      ${body}
      <p>[adinserter block="1"]</p>
      <div class="PredictPage_root__abc"><article><p>Markets via Jupiter. Odds are not certainty.</p><p>$188.03K</p></article></div>
      <p><em><strong>Related: </strong></em><a href="https://example.com/other">Another crypto story you might like</a></p>
      <div id="article-pitch" class="article-pitch-placement"><h2>Where to invest $1,000 right now</h2><p>Join our stock advisor newsletter today for ten top stock picks.</p></div>
      <section aria-label="Newsletter subscription"><h3>Start your day with market news</h3><a href="/newsletters">Subscribe</a></section>
      <section><h2>Daily Debrief Newsletter</h2><p>Start every day with the top news stories right now, plus original features and podcasts.</p></section>
      <div data-testid="article-disclaimer" class="ct-prose-disclaimer">This news article is produced in accordance with our editorial policy.</div>
    </div>
  </main></body></html>`;
  const r = await extract(html, {
    url: "https://example.com/crypto/quantum-wallets",
    formats: ["text", "markdown"],
  });
  assert.equal(r.isArticle, true);
  assert.match(r.bodyText, /experiment 0/);
  assert.match(r.bodyText, /experiment 9/);
  assert.match(r.markdown, /experiment 0/);
  assert.match(r.markdown, /experiment 9/);
  for (const noise of [
    /Ethereum.*Trade/,
    /Summary Hide Show/,
    /adinserter/,
    /Markets via Jupiter/,
    /Another crypto story/,
    /Where to invest/,
    /Daily Debrief Newsletter/,
    /editorial policy/,
  ]) {
    assert.doesNotMatch(r.bodyText, noise);
    assert.doesNotMatch(r.markdown, noise);
  }
});

test("prefers promulgation date over effective date and trims leading list-wrapped title and dateline", async () => {
  const paras = Array.from(
    { length: 6 },
    (_, i) =>
      `<p>第${i + 1}条 金融机构销售金融产品应当坚持适当性管理原则，充分了解客户需求与风险承受能力，切实维护金融消费者合法权益。</p>`,
  ).join("");
  const html = `<html><head>
    <title>金融机构产品适当性管理办法</title>
  </head><body>
    <div class="content">
      <ul>
        <li class="doc-title">金融机构产品适当性管理办法</li>
        <li class="doc-meta">发布时间：2025-07-11 信息来源：金融监管总局</li>
      </ul>
      <p>现公布《金融机构产品适当性管理办法》，自2026年2月1日起施行。</p>
      ${paras}
    </div>
  </body></html>`;
  const t = await extract(html, {
    url: "https://www.nfra.gov.cn/cn/view/pages/rulesDetail.html?docId=1217183",
  });
  assert.equal(t.isArticle, true);
  assert.equal(t.title, "金融机构产品适当性管理办法");
  assert.equal(t.publishedAt, "2025-07-11");
  assert.doesNotMatch(t.bodyText, /^金融机构产品适当性管理办法/);
  assert.doesNotMatch(t.bodyText, /信息来源：金融监管总局/);
  assert.match(t.bodyText, /第6条/);
  const r = await extract(html, {
    url: "https://www.nfra.gov.cn/cn/view/pages/rulesDetail.html?docId=1217183",
    formats: ["text", "markdown"],
  });
  assert.equal(r.publishedAt, "2025-07-11");
  assert.doesNotMatch(r.markdown, /信息来源：金融监管总局/);
  assert.match(r.markdown, /第6条/);
});
