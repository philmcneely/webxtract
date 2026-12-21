import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { extractV2 } from "../tiny.mjs";
const [root, split, dest] = process.argv.slice(2);
if (!["valid", "train"].includes(split))
  throw Error("Use the locked evaluator for other splits");
const rows = JSON.parse(fs.readFileSync(path.join(root, split + ".json")));
const out = [];
for (const r of rows) {
  let b = fs.readFileSync(path.resolve(root, r.path));
  if (r.path.endsWith(".gz")) b = gunzipSync(b);
  if (createHash("sha256").update(b).digest("hex") !== r.sha256)
    throw Error(r.id);
  out.push(await extractV2(b.toString(), { url: r.url }));
}
fs.writeFileSync(dest, JSON.stringify(out));
