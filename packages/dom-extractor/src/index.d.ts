export type Include = "html" | "source" | "debug";

export interface ExtractOptions {
  include?: readonly Include[];
  url?: string | null;
}

export interface ExtractedField {
  /** Extracted semantic plain text, or null if absent / non-article. */
  text: string | null;
  /** Model probability score in [0, 1], rounded to four decimal places. */
  confidence: number;
}

export interface ExtractedDateField extends ExtractedField {
  /** Canonical publication date in YYYY-MM-DD form, or null if absent. */
  iso: string | null;
}

export interface ExtractedBylineField extends ExtractedField {
  /** Individual cleaned author names (empty array if no authors). */
  authors: string[];
}

export interface ExtractedFields {
  title: ExtractedField;
  body: ExtractedField;
  date: ExtractedDateField;
  byline: ExtractedBylineField;
}

export interface ExtractionResult {
  modelVersion: string;
  isArticle: boolean;
  isArticleConfidence: number;
  fields: ExtractedFields;
  debug?: {
    bodyBlockIds: number[];
    authorConfidences: number[];
  };
}

export interface V2ExtractionResult {
  modelVersion: string;
  isArticle: boolean;
  isArticleConfidence: number;
  title: string | null;
  titleConfidence: number;
  authors: string[];
  authorConfidences: number[];
  bylineConfidence: number;
  publishedAt: string | null;
  publishedAtRaw: string | null;
  publishedAtConfidence: number;
  bodyText: string | null;
  bodyConfidence: number;
  bodyBlockIds: number[];
}

export interface BatchItemResult<T = Omit<ExtractionResult, "modelVersion">> {
  status: "ok";
  result: T;
}

export interface BatchItemError {
  status: "error";
  error: { code: string; message: string };
}

export interface BatchResult<T = Omit<ExtractionResult, "modelVersion">> {
  modelVersion: string;
  results: (BatchItemResult<T> | BatchItemError)[];
}

export class ExtractError extends Error {
  readonly code: string;
  constructor(code: string, message: string);
}

export const modelVersion: string;
export function extract(html: string, options?: ExtractOptions): Promise<ExtractionResult>;
export function extractMany(htmls: string[], options?: ExtractOptions): Promise<BatchResult>;
export function extractV2(html: string, options?: ExtractOptions): Promise<V2ExtractionResult>;
export function extractManyV2(
  htmls: string[],
  options?: ExtractOptions
): Promise<BatchResult<Omit<V2ExtractionResult, "modelVersion">>>;
