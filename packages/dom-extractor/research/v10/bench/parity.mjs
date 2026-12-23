// Compare all public fields including confidences, block IDs and rich output.
import { resolve } from "node:path";
import { lines } from "../lines.mjs";
import { reference as loadSource } from "../reference.mjs";
import { isDeepStrictEqual } from "node:util";
const [reference, node, browser, ...corpora] = process.argv.slice(2);
const builds = await Promise.all(
  [reference, node, browser].map((file) =>
    file === "--source" ? loadSource("index.js") : import(resolve(file)),
  ),
);
let count = 0;
async function check(html, url) {
  count++;
  for (const formats of [["text"], ["markdown"], ["html"], ["text", "markdown", "html"]]) {
    const values = [];
    for (const { extract } of builds) {
      const { modelVersion, parseTime, ...result } = await extract(html, {
        formats,
        url,
      });
      values.push(result);
    }
    for (const value of values.slice(1)) {
      if (!isDeepStrictEqual(values[0], value)) {
        const keys = Object.keys({ ...value, ...values[0] }).filter(
          (k) => !isDeepStrictEqual(values[0][k], value[k]),
        );
        throw Error(
          "Mismatch at " + count + " in " + formats + ": " + keys.join(", "),
        );
      }
    }
  }
}
let seed = 103;
const pick = (items) =>
  items[(seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % items.length];
const tokens = [
  "\u200b",
  "𐀀",
  "naïve",
  "\t",
  "\u00a0",
  "\n",
  "&notit;",
  "&amp=",
  "&lt",
  "&#x80;",
  "&NotEqualTilde;",
  "&fjlig;",
  "&unknown;",
  "'",
  "<",
  "\u0301",
  "👩‍💻",
  "a",
  "&",
  " >",
  '"',
  " le 8/9/21 ",
  " 2020年3月12日 ",
  "A\u030A",
  " März 3, 2023 ",
  "12 de julio de 2012",
];
for (let i = 0; i < 320; i++) {
  const value = Array.from({ length: i % 79 }, () => pick(tokens)).join("");
  const tag = pick([
    "p",
    "script",
    "time",
    "textarea",
    "span",
    "pre",
    "li",
    "b",
    "table",
    "title",
  ]);
  await check(
    "<html><title>" +
      value +
      "</title><body><article><h1>" +
      value +
      "</h1><" +
      tag +
      ' class="' +
      value +
      "\" data-id='" +
      value +
      "'>" +
      value +
      "</" +
      tag +
      "><p>Sample article. " +
      value,
    "https://example.org/",
  );
}
console.log("Matched synthetic pages", count);
for (const file of corpora) {
  const before = count;
  for await (const line of lines(file)) {
    const { html, url } = JSON.parse(line);
    await check(html, url);
  }
  console.log("Matched", file, count - before);
}
