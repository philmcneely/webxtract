import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fetchHandler from "./api/fetch.js";

const dir = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 4173);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".bin": "application/octet-stream",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
};

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);

  if (urlObj.pathname === "/api/fetch") {
    const query = Object.fromEntries(urlObj.searchParams.entries());
    const wrappedRes = {
      setHeader: (k, v) => res.setHeader(k, v),
      status: (code) => {
        res.statusCode = code;
        return wrappedRes;
      },
      json: (payload) => {
        if (!res.getHeader("content-type")) {
          res.setHeader("content-type", "application/json; charset=utf-8");
        }
        res.end(JSON.stringify(payload));
      },
    };
    await fetchHandler({ query }, wrappedRes);
    return;
  }

  const rel = urlObj.pathname === "/" ? "/index.html" : urlObj.pathname;
  const full = path.resolve(dir, "." + rel);
  if (!full.startsWith(dir) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("Not found");
    return;
  }
  const ext = path.extname(full);
  res.writeHead(200, { "content-type": MIME[ext] || "application/octet-stream" });
  fs.createReadStream(full).pipe(res);
});

server.listen(port, "127.0.0.1", () => {
  console.log(`webxtract site serving at http://127.0.0.1:${port}/`);
});
