// Generate one row per labelled HTML document using the frozen block heads.
import { reference } from "./reference.mjs";
import { lines } from "./lines.mjs";
import { pageFeatures } from "./page.js";
import { body } from "./forest.js";

const { features } = await reference("features.js");
for await (const line of lines(process.argv[2])) {
  const { html, url, article, group, weight = 1 } = JSON.parse(line);
  if (typeof article !== "boolean" || !group || !(weight > 0))
    throw Error("Expected an article label, publisher group and positive weight");
  const f = features(html, false, url);
  const x = pageFeatures(f, f.body.map(row => body(row.x)));
  if (!x.every(Number.isFinite)) throw Error("Non-finite page features");
  console.log(JSON.stringify([x, +article, group, weight]));
}
