import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { setImmediate } from "node:timers/promises";
const [root, which] = process.argv.slice(2);
const digest = (b) => createHash("sha256").update(b).digest("hex");
const input = fs.readFileSync(path.join(root, "blind.json"));
if (digest(input) !== fs.readFileSync("results/blind.sha", "utf8").trim())
  throw Error("unexpected benchmark");
const rows = JSON.parse(input);
async function adapter() {
  if (["v7", "v8", "large"].includes(which)) {
    const { extractV2 } = await import(
      which === "v8"
        ? "../tiny.mjs"
        : which === "v7"
          ? "../../v2-tiny-v7/tiny.mjs"
          : process.env.LARGE_JS
    );
    return async (html, url) => {
      const a = await extractV2(html, { url });
      return {
        title: a.title,
        body: a.bodyText,
        author: a.authors,
        date: a.publishedAt,
        presence: a.authorPresence,
        rejected: !a.isArticle,
      };
    };
  }
  if (which === "readability") {
    const { Readability } = await import("@mozilla/readability");
    const { JSDOM, VirtualConsole } = await import("jsdom");
    return (html, url) => {
      const dom = new JSDOM(html, {
        url,
        virtualConsole: new VirtualConsole(),
      });
      try {
        const a = new Readability(dom.window.document).parse();
        return {
          title: a?.title,
          body: a?.textContent,
          author: a?.byline,
          date: a?.publishedTime,
          rejected: !a,
        };
      } finally {
        dom.window.close();
      }
    };
  }
  if (which === "extractus") {
    const { extractFromHtml } = await import("@extractus/article-extractor");
    const { textFromHtml } = await import("./html-text.mjs");
    return async (html, url) => {
      const a = await extractFromHtml(html, url);
      return {
        title: a?.title,
        body: textFromHtml(a?.content),
        author: a?.author,
        date: a?.published,
        rejected: !a,
      };
    };
  }
  throw Error("Unknown extractor");
}
const extract = await adapter(),
  out = [];
function load(r) {
  let raw = fs.readFileSync(path.resolve(root, r.path));
  if (r.path.endsWith(".gz")) raw = gunzipSync(raw);
  if (digest(raw) !== r.sha256) throw Error("HTML changed");
  return raw.toString();
}
for (const r of JSON.parse(
  fs.readFileSync(path.join(root, "valid.json")),
).slice(0, 10))
  await extract(load(r), r.url);
for (const r of rows) {
  const html = load(r),
    start = performance.now();
  try {
    out.push({
      id: r.id,
      ...(await extract(html, r.url)),
      ms: performance.now() - start,
    });
  } catch (e) {
    out.push({ id: r.id, error: e.name, ms: performance.now() - start });
  }
  if (out.length % 25 === 0) await setImmediate();
}
fs.writeFileSync("results/" + which + ".json", JSON.stringify(out), {
  flag: "wx",
});
console.log(which, out.length, out.filter((v) => v.error).length);
