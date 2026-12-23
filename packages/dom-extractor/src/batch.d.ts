import type { ExtractionResult, RichResult, ExtractOptions } from "./index.js";

type Pages = ReadonlyArray<{ html: string; url?: string | null }>;
type Options = { workers?: number; mode?: ExtractOptions["mode"] };
type Results<T> = Promise<Array<{ result: T } | { error: string }>>;

export function extractMany(pages: Pages, options: Options & { mode: "rich" }): Results<RichResult>;
export function extractMany(pages: Pages, options?: Options): Results<ExtractionResult>;
