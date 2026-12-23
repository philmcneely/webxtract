import { readFileSync } from "node:fs";
import { resolve } from "node:path";
const args = process.argv.slice(2);
const timingOnly = args[0] !== "--parity";
if (!timingOnly) args.shift();
const [corpus, rounds, ...files] = args;
const builds = await Promise.all(files.map((x) => import(resolve(x))));
const pages = readFileSync(corpus, "utf8").trim().split("\n").map(JSON.parse);
const quantile = (x, q) =>
  x.slice().sort((a, b) => a - b)[Math.floor((x.length - 1) * q)];
const print = (x) =>
  [0.5, 0.9, 0.95].map((q) => quantile(x, q).toFixed(2)).join(" ");
for (const formats of [["text"], ["markdown"], ["html"], ["text", "markdown", "html"]]) {
  const timers = builds.map(() => pages.map(() => []));
  const rejected = builds.map(() => 0);
  for (let r = 0; r < +rounds; r++) {
    for (let j = r ? 0 : -32; j < pages.length; j++) {
      const k = r % 2 ? pages.length - 1 - j : j;
      const i = ((k % pages.length) + pages.length) % pages.length;
      const { html, url } = pages[i],
        opts = { url, formats };
      let base;
      for (let k = 0; k < builds.length; k++) {
        const b = (k + r + i) % builds.length;
        let data;
        const start = performance.now();
        try {
          data = await builds[b].extract(html, opts);
        } catch (e) {
          data = { error: e.code ?? e.name };
          if (j >= 0) rejected[b]++;
        }
        const took = performance.now() - start;
        if (j >= 0) timers[b][i].push(took);
        if (!timingOnly && !r) {
          const { modelVersion, parseTime, ...value } = data;
          if (!k) base = value;
          else if (
            !Object.keys({ ...base, ...value }).every(
              (f) => JSON.stringify(value[f]) === JSON.stringify(base[f]),
            )
          ) {
            console.log(
              "diff",
              formats,
              i,
              Object.keys({ ...base, ...value }).filter(
                (f) => JSON.stringify(value[f]) !== JSON.stringify(base[f]),
              ),
            );
            process.exitCode = 1;
          }
        }
      }
    }
  }
  timers.forEach((rows, j) =>
    console.log(
      formats,
      files[j],
      pages.length,
      rejected[j],
      print(rows.map((x) => quantile(x, 0.5))),
    ),
  );
}
