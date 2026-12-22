export interface ExtractOptions {
  /** Document mode returns best-effort content even on non-articles. */
  mode?: "article" | "document";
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

export interface DocumentResult extends ExtractionResult {
  /** Cleaned HTML fragment. Embedded players become links. */
  content: string;
  contentMarkdown: string;
  author: string;
  published: string;
  site: string;
  domain: string;
  description: string;
  language: string;
  favicon: string;
  wordCount: number;
  /** Elapsed extraction time in milliseconds, excluding bundle loading. */
  parseTime: number;
  extractorType: "discussion" | "email" | "article" | "document";
  schemaOrgData: unknown[];
  metaTags: Array<{ name: string | null; property: string | null; content: string }>;
  image: string | null;
  images: Array<{ src: string; alt: string }>;
  embeds: Array<{ src: string }>;
  equations: Array<{ latex: string; display: boolean }>;
  /** Data labels supplied by the page, including alternate chart panels. */
  charts: Array<{ title: string; axes: string[]; series: string[]; points: string[] }>;
  codeBlocks: Array<{ language: string; code: string }>;
  footnotes: Array<{ number: number; text: string; markdown: string }>;
}

export interface DocumentOptions extends ExtractOptions {
  mode: "document";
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
export function extract(html: string, options: DocumentOptions): Promise<DocumentResult>;
export function extract(html: string, options?: ExtractOptions): Promise<ExtractionResult>;
export function extractMany(htmls: string[], options: DocumentOptions): Promise<BatchResult<Omit<DocumentResult, "modelVersion">>>;
export function extractMany(htmls: string[], options?: ExtractOptions): Promise<BatchResult>;
