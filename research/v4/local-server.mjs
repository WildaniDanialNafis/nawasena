import { createServer } from "node:http";
import next from "next";
import { GET as verify } from "./local-verify.mjs";
import { createResearchApi, isResearchApiPath } from "./local-api.mjs";
import { readResearchIdentity } from "./local-db-identity.mjs";

const hostname = "127.0.0.1";
const port = Number(process.env.PORT || 3100);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid local research port.");
if (process.env.NAWASENA_RESEARCH_MODE !== "true" || process.env.NAWASENA_ALLOW_REMOTE_RESEARCH === "true") {
  throw new Error("Local research server requires explicit local-only opt-in.");
}
if (process.env.DB_NAME !== "hotel_booking_research_v4") {
  throw new Error("Local research server requires the exact isolated research database.");
}
if (!["localhost", "127.0.0.1", "::1"].includes(process.env.DB_HOST || "127.0.0.1")) {
  throw new Error("Local research server requires a loopback database host.");
}

const { createStandalonePool } = await import("../../scripts/db-config.mjs");
const pool = createStandalonePool();
try { await readResearchIdentity(pool); }
catch {
  await pool.end();
  throw new Error("Local research database identity could not be verified.");
}
const dispatch = createResearchApi({ pool, verify });
const app = next({ dev: process.env.NODE_ENV !== "production", hostname, port });
const handle = app.getRequestHandler();
await app.prepare();

createServer(async (req, res) => {
  try {
    const origin = "http://" + (req.headers.host || "");
    const url = new URL(req.url || "/", origin);
    if (req.socket.remoteAddress !== hostname || ![hostname, "localhost"].includes(new URL(origin).hostname)
      || url.origin !== new URL(origin).origin || !req.url?.startsWith("/") || req.url.startsWith("//")
      || req.headers.forwarded || req.headers["x-forwarded-for"] || req.headers["x-forwarded-host"]
      || req.headers["x-forwarded-proto"] || req.headers["sec-fetch-site"] === "cross-site"
      || (req.headers.origin && req.headers.origin !== url.origin)) {
      res.writeHead(404, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ success: false, message: "Research V4 hanya tersedia secara lokal." }));
      return;
    }
    if (isResearchApiPath(url.pathname) || url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(", ") : value);
      }
      let body;
      if (req.method === "POST" && url.pathname === "/api/booking") {
        let size = 0;
        const chunks = [];
        for await (const chunk of req) {
          size += chunk.length;
          if (size <= 16384) chunks.push(chunk);
        }
        if (size > 16384) {
          res.writeHead(413, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          res.end(JSON.stringify({ success: false, message: "Body terlalu besar." }));
          return;
        }
        body = Buffer.concat(chunks);
      }
      const response = await dispatch(new Request(url, { method: req.method, headers, body }));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(await response.text());
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { "Allow": "GET, HEAD", "Cache-Control": "no-store" });
      res.end();
      return;
    }
    await handle(req, res);
  } catch {
    if (res.headersSent) { res.destroy(); return; }
    res.writeHead(500, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ success: false, message: "Local research request failed." }));
  }
}).listen(port, hostname);
