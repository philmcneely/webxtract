import fs from "node:fs";
import { plain } from "./compatibility.mjs";
const dir = process.argv[2];
for (const file of fs
  .readdirSync(dir + "/tests/fixtures")
  .filter((x) => x.endsWith(".html"))
  .sort()) {
  const html = fs.readFileSync(dir + "/tests/fixtures/" + file, "utf8"),
    id = file.slice(0, -5);
  const comment = html.match(/<!--\s*(\{"url":.*?\})\s*-->/);
  const url = comment
    ? JSON.parse(comment[1]).url
    : "https://" + id.replace(/^[a-z]+--/, "");
  const markdown = fs
    .readFileSync(dir + "/tests/expected/" + id + ".md", "utf8")
    .match(/^```json\r?\n[\s\S]+?\r?\n```\r?\n\r?\n([\s\S]*)$/)[1];
  console.log(
    JSON.stringify({ id, html, url, markdown, body: plain(markdown) }),
  );
}
