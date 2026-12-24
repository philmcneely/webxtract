// Only emit known keys. JSON strings are double-quoted YAML scalars. Escape
// the remaining YAML control characters and line breaks, including NEL.
function quote(text) {
  return JSON.stringify(text).replace(/[\x7f-\x9f\u2028\u2029\ufffe\uffff]/g,
    c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
}

export function withFrontmatter(result, url, markdown) {
  let source;
  if (url) {
    try {
      const page = new URL(url);
      if (/^https?:$/.test(page.protocol) && !page.username && !page.password)
        source = url;
    } catch {
      // A missing or invalid caller URL should not suppress the other fields.
    }
  }
  const { title, author, site, publishedAt: published, domain, language, wordCount } = result;
  let header = "---\n";
  for (const [key, value] of Object.entries({ title, author, site, published, source, domain, language })) {
    if (value) header += key + ": " + quote(value) + "\n";
  }
  return header + "word_count: " + wordCount + "\n---\n\n" + markdown;
}
