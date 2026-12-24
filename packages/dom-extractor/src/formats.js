// The text-only path keeps the article filter. Rich outputs share one tree.
export function outputFormats(options) {
  if (options?.mode !== undefined)
    throw new TypeError("Use formats instead of mode");
  if (options?.frontmatter !== undefined && typeof options.frontmatter !== "boolean")
    throw new TypeError("frontmatter must be a boolean");
  const formats = options?.formats;
  if (formats === undefined) return { text: true, rich: false };
  if (!Array.isArray(formats) || !formats.length)
    throw new TypeError("Expected a nonempty formats array");
  for (const name of formats) {
    if (name !== "text" && name !== "html" && name !== "markdown")
      throw new TypeError("Expected text, markdown or html");
  }
  const html = formats.includes("html");
  const markdown = formats.includes("markdown");
  return { text: formats.includes("text"), html, markdown, rich: html || markdown };
}
