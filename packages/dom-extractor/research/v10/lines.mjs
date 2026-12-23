import fs from "node:fs";
// JSON strings may contain U+2028 and U+2029. Split only on LF.
export async function* lines(file) {
  let pending = "";
  for await (const chunk of fs.createReadStream(file, { encoding: "utf8" })) {
    const parts = chunk.split("\n");
    parts[0] = pending + parts[0];
    pending = parts.pop();
    yield* parts;
  }
  if (pending) yield pending;
}
