// Emit independent reference labels. No output from another extractor,
// publisher identifier, or reference text is passed to the feature code.
import { reference } from "./reference.mjs";
import { lines } from "./lines.mjs";
import { tokens } from "./bench/compatibility.mjs";

const { features } = await reference("features.js");
for await (const line of lines(process.argv[2])) {
  const { html, body, url } = JSON.parse(line);
  const words = tokens(body);
  if (!words.length) continue;
  const ref = " " + words.join(" ") + " ";
  const freq = new Map();
  for (const t of words) freq.set(t, (freq.get(t) || 0) + 1);
  const page = features(html, false, url);
  for (const b of page.blocks) {
    const ts = tokens(b.text);
    // Match short labels in order. Allow small formatting differences
    // in longer paragraphs while respecting repeated token counts.
    const seen = new Map();
    let hits = 0;
    for (const t of ts) {
      const n = (seen.get(t) || 0) + 1;
      seen.set(t, n);
      if (n <= freq.get(t)) hits++;
    }
    const y = ts.length >= 5
      ? hits >= 0.8 * ts.length
      : ts.length > 0 && ref.includes(" " + ts.join(" ") + " ");
    const weight = Math.min(b.wordCount, 100) ** 0.75 / Math.max(80, words.length) ** 0.6;
    console.log(JSON.stringify([page.body[b.blockId].x, +y, weight]));
  }
}
