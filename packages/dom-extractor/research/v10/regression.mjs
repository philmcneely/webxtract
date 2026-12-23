// Run the package's existing tests against a private v10 build, with no fixture edits.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import {fileURLToPath} from "node:url";
const pkg=fileURLToPath(new URL("../../",import.meta.url));
const dir = fs.mkdtempSync(pkg + "check-");
try {
  const cases = fs
    .readdirSync(pkg + "test")
    .filter((x) => x.endsWith(".test.js"));
  for (const name of cases) {
    const text = fs.readFileSync(pkg + "test/" + name, "utf8");
    fs.writeFileSync(
      dir + "/" + name,
      text
        .replaceAll("../dist/batch.js", "../research/v10/build/batch.mjs")
        .replaceAll(
          'from "../dist/index.js"',
          'from "../research/v10/build/node.mjs"',
        ),
    );
  }
  const r = spawnSync(
    process.execPath,
    ["--test", ...cases.map((x) => dir + "/" + x)],
    { cwd: pkg, stdio: "inherit" },
  );
  process.exitCode = r.status ?? 1;
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
