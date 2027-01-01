import { createServer } from "node:http";
import next from "next";
import { GET as verify } from "./local-verify.mjs";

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

const app = next({ dev: process.env.NODE_ENV !== "production", hostname, port });
const handle = app.getRequestHandler();
await app.prepare();

createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || hostname}`);
    if (req.method === "GET" && url.pathname === "/api/verify") {
      if (req.socket.remoteAddress !== hostname || ![hostname, "localhost"].includes(url.hostname)
        || req.headers["x-forwarded-for"] || req.headers["x-forwarded-host"]) {
        res.writeHead(404, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ success: false, message: "Endpoint verifikasi hanya tersedia untuk Research V4 lokal." }));
        return;
      }
      const response = await verify(new Request(url));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(await response.text());
      return;
    }
    await handle(req, res);
  } catch {
    if (res.headersSent) { res.destroy(); return; }
    res.writeHead(500, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ success: false, message: "Local research request failed." }));
  }
}).listen(port, hostname);
