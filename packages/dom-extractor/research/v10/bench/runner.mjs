import { createInterface } from "node:readline";
import { resolve } from "node:path";
import { Socket } from "node:net";
const [lib, file, mode] = process.argv.slice(2);
globalThis.fetch = Socket.prototype.connect = () => {
  throw Error("Offline");
};
let run, format;
if (lib === "wx") {
  const { extract } = await import(resolve(file));
  // Historical checkpoints use the old mode option.
  const options = ["article", "document"].includes(mode)
    ? { mode }
    : { formats: mode.split(",") };
  run = (html, url) => extract(html, { url, ...options });
  format = (x) => [
    x.title,
    x.authors,
    x.publishedAt,
    x.html ?? x.content,
    x.bodyText,
    x.markdown ?? x.contentMarkdown,
  ];
} else if (lib === "defuddle") {
  const { Defuddle } = await import("defuddle/node");
  run = (html, url) =>
    Defuddle(html, url, { separateMarkdown: true, useAsync: false });
  format = (x) => [
    x.title,
    x.author,
    x.published,
    x.content,
    null,
    x.contentMarkdown,
  ];
} else if (lib === "extractus") {
  const { extractFromHtml } = await import("@extractus/article-extractor");
  run = (html, url) => extractFromHtml(html, url);
  format = (x) => [x.title, x.author, x.published, x.content];
} else if (lib === "fire") {
  const { extractSync } = await import("@firecrawl/html-extractor");
  run = (html) => extractSync(html, { outputText: true });
  format = (x) => [
    x.metadata?.title,
    x.metadata?.author,
    x.metadata?.publishedDate,
    null,
    x.text,
    x.markdown,
  ];
} else if (lib === "linkedom" || lib === "jsdom") {
  const { Readability } = await import("@mozilla/readability");
  if (lib === "jsdom") {
    const { JSDOM, VirtualConsole } = await import("jsdom");
    const virtualConsole = new VirtualConsole();
    run = (html, url) => {
      const d = new JSDOM(html, { url, virtualConsole });
      try {
        return new Readability(d.window.document).parse();
      } finally {
        d.window.close();
      }
    };
  } else {
    const { parseHTML } = await import("linkedom");
    run = (html, url) => {
      const { document } = parseHTML(html);
      Object.defineProperty(document, "URL", { value: url });
      return new Readability(document).parse();
    };
  }
  format = (x) => [
    x.title,
    x.byline,
    x.publishedTime,
    x.content,
    x.textContent,
  ];
} else throw Error(lib);
console.log = console.warn = () => {};
for await (const row of createInterface({ input: process.stdin })) {
  const [url, html] = JSON.parse(row);
  let x;
  const t = performance.now();
  try {
    x = await run(html, url);
  } catch {}
  const ms = performance.now() - t;
  process.stdout.write(JSON.stringify([ms, x ? format(x) : null]) + "\n");
}
