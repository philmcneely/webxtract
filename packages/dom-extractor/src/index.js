import v2Bundle from "./v2-model.generated.js";
import { extractWithBundle } from "./v2/index.js";

export const modelVersion = v2Bundle.manifest?.schema_version ?? "v2-semantic-3.0";
const MAX_INPUT_BYTES = 10 * 1024 * 1024;
const BATCH_SIZE = 100;
const INCLUDES = new Set(["html", "source", "debug"]);
const ALLOWED_OPTIONS = new Set(["include", "url"]);

export class ExtractError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ExtractError";
    this.code = code;
  }
}

function parseOptions(options) {
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("options must be an object");
  }
  if (Object.keys(options).some((key) => !ALLOWED_OPTIONS.has(key))) {
    throw new TypeError('supported options are "include" and "url"');
  }
  const values = options.include ?? [];
  if (!Array.isArray(values) || values.some((value) => !INCLUDES.has(value))) {
    throw new TypeError('include must contain only "html", "source", and "debug"');
  }
  const url = options.url ?? null;
  if (url !== null && typeof url !== "string") {
    throw new TypeError("url must be a string or null");
  }
  return { includes: new Set(values), url };
}

function validateHtml(html) {
  if (typeof html !== "string") throw new ExtractError("invalidInput", "html must be a string");
  if (!html.trim()) throw new ExtractError("emptyInput", "html is empty");
  if (Buffer.byteLength(html, "utf8") > MAX_INPUT_BYTES) {
    throw new ExtractError("inputTooLarge", "html exceeds the 10 MB limit");
  }
  if (!/<[a-zA-Z][^>]*>/u.test(html)) {
    throw new ExtractError("parseError", "HTML has no usable DOM elements");
  }
}

function asExtractError(error, fallbackCode) {
  if (error instanceof ExtractError) return error;
  return new ExtractError(
    fallbackCode,
    `${fallbackCode === "internalError" ? "Unexpected error" : "Model error"}: ${error?.message ?? String(error)}`
  );
}

function runV2Raw(html, url) {
  validateHtml(html);
  try {
    return extractWithBundle(html, v2Bundle, { url });
  } catch (error) {
    if (error instanceof ExtractError) throw error;
    throw new ExtractError("inferenceError", `Model scoring failed: ${error?.message ?? String(error)}`);
  }
}

function formatLegacyCompatible(raw, includes) {
  const fields = {
    title: {
      text: raw.title,
      confidence: raw.titleConfidence,
    },
    body: {
      text: raw.bodyText,
      confidence: raw.bodyConfidence,
    },
    date: {
      text: raw.publishedAtRaw ?? raw.publishedAt,
      confidence: raw.publishedAtConfidence,
      iso: raw.publishedAt,
    },
    byline: {
      text: raw.authors.length > 0 ? raw.authors.join(", ") : null,
      authors: raw.authors,
      confidence: raw.bylineConfidence,
    },
  };
  const result = {
    isArticle: raw.isArticle,
    isArticleConfidence: raw.isArticleConfidence,
    fields,
  };
  if (includes.has("debug")) {
    result.debug = {
      bodyBlockIds: raw.bodyBlockIds,
      authorConfidences: raw.authorConfidences,
    };
  }
  return result;
}

/** Extract article fields from one full page of decoded HTML using the V2 semantic model. */
export async function extract(html, options = {}) {
  const { includes, url } = parseOptions(options);
  try {
    const raw = runV2Raw(html, url);
    return { modelVersion, ...formatLegacyCompatible(raw, includes) };
  } catch (error) {
    throw asExtractError(error, "internalError");
  }
}

/** Extract pages in input order; an invalid page does not stop the batch. */
export async function extractMany(htmls, options = {}) {
  const { includes, url } = parseOptions(options);
  if (!Array.isArray(htmls)) throw new ExtractError("invalidInput", "htmls must be an array of strings");
  const results = [];
  for (let start = 0; start < htmls.length; start += BATCH_SIZE) {
    for (const html of htmls.slice(start, start + BATCH_SIZE)) {
      try {
        const raw = runV2Raw(html, url);
        results.push({ status: "ok", result: formatLegacyCompatible(raw, includes) });
      } catch (error) {
        const typed = asExtractError(error, "internalError");
        results.push({ status: "error", error: { code: typed.code, message: typed.message } });
      }
    }
  }
  return { modelVersion, results };
}

/** Direct V2 semantic extraction API returning clean camelCase values. */
export async function extractV2(html, options = {}) {
  const { url } = parseOptions(options);
  try {
    return { modelVersion, ...runV2Raw(html, url) };
  } catch (error) {
    throw asExtractError(error, "internalError");
  }
}

/** Direct batch V2 semantic extraction API. */
export async function extractManyV2(htmls, options = {}) {
  const { url } = parseOptions(options);
  if (!Array.isArray(htmls)) throw new ExtractError("invalidInput", "htmls must be an array of strings");
  const results = [];
  for (let start = 0; start < htmls.length; start += BATCH_SIZE) {
    for (const html of htmls.slice(start, start + BATCH_SIZE)) {
      try {
        results.push({ status: "ok", result: runV2Raw(html, url) });
      } catch (error) {
        const typed = asExtractError(error, "internalError");
        results.push({ status: "error", error: { code: typed.code, message: typed.message } });
      }
    }
  }
  return { modelVersion, results };
}
