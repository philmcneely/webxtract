import { extractWithBundle } from "./engine.js";
import { limits } from "./compact.js";

export const modelVersion = __WEBXTRACT_VERSION__;
const MAX_INPUT_BYTES = 10 * 1024 * 1024;
const model = {
  manifest: {
    gbdt_groups: ["date"],
    author_uses_stage1: true,
    thresholds: limits,
  },
};

export class ExtractError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ExtractError";
    this.code = code;
  }
}

function validateHtml(html) {
  if (typeof html !== "string") {
    throw new ExtractError("invalidInput", "html must be a string");
  }
  if (!html.trim()) {
    throw new ExtractError("emptyInput", "html is empty");
  }
  if (Buffer.byteLength(html, "utf8") > MAX_INPUT_BYTES) {
    throw new ExtractError("inputTooLarge", "html exceeds the 10 MB limit");
  }
  if (!/<[a-zA-Z][^>]*>/u.test(html)) {
    throw new ExtractError("parseError", "HTML has no usable DOM elements");
  }
}

export async function extract(html, options = {}) {
  validateHtml(html);
  const url = options?.url ?? null;
  if (url !== null && typeof url !== "string") {
    throw new TypeError("url must be a string or null");
  }
  return {
    modelVersion,
    ...extractWithBundle(html, model, {
      url,
      formats: options?.formats,
      mode: options?.mode,
    }),
  };
}

export async function extractMany(htmls, options = {}) {
  if (!Array.isArray(htmls)) {
    throw new ExtractError("invalidInput", "htmls must be an array of strings");
  }
  const results = [];
  for (const html of htmls) {
    try {
      const { modelVersion: _, ...result } = await extract(html, options);
      results.push({ status: "ok", result });
    } catch (error) {
      results.push({
        status: "error",
        error: {
          code: error instanceof ExtractError ? error.code : "internalError",
          message: error?.message ?? String(error),
        },
      });
    }
  }
  return { modelVersion, results };
}
