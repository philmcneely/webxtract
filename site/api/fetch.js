const MAX_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 10_000;

// Some older articles use single-byte punctuation and omit a charset.
function decodeHtml(bytes, contentType) {
  const charset = /\bcharset\s*=\s*["']?([\w.-]+)/i;
  const header = contentType?.match(charset);
  const meta = bytes.subarray(0, 1024).toString("latin1").match(/<meta\b[^>]*\bcharset\s*=[^>]*>/i);
  const encoding = header?.[1] || meta?.[0].match(charset)?.[1] || "utf-8";
  let decoder;
  try {
    decoder = new TextDecoder(encoding, { fatal: true });
  } catch {
    decoder = new TextDecoder("utf-8", { fatal: true });
  }
  try {
    return decoder.decode(bytes, { stream: true }) + decoder.decode();
  } catch {
    const fallback = new TextDecoder("windows-1252");
    return fallback.decode(bytes, { stream: true }) + fallback.decode();
  }
}

function isSafeHttpUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  const host = u.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".local") ||
    host === "0.0.0.0" ||
    host === "::1" ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    return null;
  }
  return u;
}

export default async function handler(req, res) {
  const target = isSafeHttpUrl(req.query?.url || "");
  if (!target) {
    res.status(400).json({ error: "Provide a valid public http(s) URL." });
    return;
  }

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try {
    const upstream = await fetch(target.href, {
      redirect: "follow",
      signal: ac.signal,
      headers: {
        "user-agent":
          "Mozilla/5.0 (compatible; webxtract-demo/1.0; +https://github.com/taehnkim/webxtract)",
        accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
      },
    });
    if (!upstream.ok) {
      res.status(502).json({ error: `Upstream returned HTTP ${upstream.status}` });
      return;
    }
    const buf = Buffer.from(await upstream.arrayBuffer());
    if (buf.length > MAX_BYTES) {
      res.status(413).json({ error: "Page HTML exceeds 5 MB limit." });
      return;
    }
    res.setHeader("content-type", "application/json; charset=utf-8");
    res.setHeader("cache-control", "no-store");
    res.status(200).json({ url: upstream.url || target.href, html: decodeHtml(buf, upstream.headers.get("content-type")) });
  } catch (err) {
    res.status(502).json({ error: err?.name === "AbortError" ? "Fetch timed out." : String(err?.message || err) });
  } finally {
    clearTimeout(timer);
  }
}
