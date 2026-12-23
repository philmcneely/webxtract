// Load the original dense vectors without the production build's feature
// elimination, packed slot remapping, tokenizer or entity substitutions.
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

export async function reference(entry) {
  const pkg = fileURLToPath(new URL("../../", import.meta.url));
  const { outputFiles } = await build({
    entryPoints: [pkg + "research/v10/" + entry],
    alias: {
      htmlparser2: pkg + "node_modules/htmlparser2/dist/esm/Parser.js",
      entitiesDirect: pkg + "node_modules/entities/dist/esm/decode.js",
    },
    platform: "node",
    bundle: true,
    format: "esm",
    write: false,
  });
  return import(
    "data:text/javascript;base64," +
      Buffer.from(outputFiles[0].contents).toString("base64")
  );
}
