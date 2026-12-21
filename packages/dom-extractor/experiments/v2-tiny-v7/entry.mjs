import { extractWithBundle } from "./src/index.js";
import { limits } from "./src/compact.js";
const model = {
  manifest: {
    gbdt_groups: ["date"],
    author_uses_stage1: true,
    thresholds: limits,
  },
};
export async function extractV2(html, { url = null } = {}) {
  if (
    typeof html !== "string" ||
    !html.trim() ||
    Buffer.byteLength(html) > 10485760 ||
    !/<[a-zA-Z][^>]*>/u.test(html)
  )
    throw Error("Expected HTML up to 10 MB");
  return {
    modelVersion: "v2-tiny-7",
    ...extractWithBundle(html, model, { url }),
  };
}
