// Use private local manifests. Never follow URLs in the saved HTML.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { extractV2 } from "./tiny.mjs";
const file = path.resolve(process.argv[2]);
const cases = JSON.parse(fs.readFileSync(file));
const output = [];
for (const r of cases) {
  if (r.split === "train") throw Error("Training input in evaluation manifest");
  const raw = fs.readFileSync(path.resolve(path.dirname(file), r.path));
  if (createHash("sha256").update(raw).digest("hex") !== r.sha256)
    throw Error("HTML hash mismatch");
  const y = await extractV2(raw.toString(), { url: r.url });
  output.push({ ...r, y });
}
fs.mkdirSync("results", { recursive: true });
fs.writeFileSync("results/predictions.json", JSON.stringify(output));
