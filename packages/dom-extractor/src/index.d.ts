export interface ExtractOptions {
  url?: string | null;
}

export interface ExtractionResult {
  modelVersion: string;
  isArticle: boolean;
  isArticleConfidence: number;
  title: string | null;
  titleConfidence: number;
  authors: string[];
  authorConfidences: number[];
  bylineConfidence: number;
  authorPresence: number | null;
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
