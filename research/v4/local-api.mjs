import { isBookingMode, isValidIsoDate, parseBookingInput, bookingNightCount, MAX_BOOKING_NIGHTS, BOOKING_DURATION_MESSAGE } from "../../lib/booking-validation.ts";
import { readResearchIdentity, RESEARCH_DB } from "./local-db-identity.mjs";

const routes = new Map([
  ["/api/health", "GET"], ["/api/rooms", "GET"], ["/api/availability", "GET"],
  ["/api/booking", "POST"], ["/api/verify", "GET"],
]);
const json = (body, status = 200, headers = {}) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
const error = (message, status, code) => json({ success: false, message, ...(code ? { code } : {}) }, status);
const roomSql = "SELECT id, status FROM rooms WHERE id = ?";
const conflictSql = "SELECT id FROM bookings WHERE room_id = ? AND status = 'confirmed' AND check_in < ? AND check_out > ? LIMIT 1";
const insertSql = "INSERT INTO bookings (user_id, room_id, check_in, check_out, status) VALUES (?, ?, ?, ?, 'confirmed')";
export const BOOKING_TRANSACTION_ISOLATION = "READ-COMMITTED";
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function isResearchApiPath(pathname) {
  return routes.has(pathname);
}

export function createResearchApi({ pool, verify, wait = delay, raceDelay = Number.parseInt(process.env.S1_RACE_DELAY_MS ?? "50", 10) }) {
  async function booking(request, url) {
    const mode = url.searchParams.get("mode") ?? "s2";
    if (!isBookingMode(mode)) return error("mode harus salah satu dari s0, s1, atau s2.", 400, "INVALID_MODE");
    if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      return error("Body harus berupa JSON.", 415, "INVALID_CONTENT_TYPE");
    }
    let body;
    try { body = await request.json(); }
    catch { return error("Body harus berupa JSON yang valid.", 400, "INVALID_JSON"); }
    const parsed = parseBookingInput(body);
    if (!parsed.ok) return error(parsed.message, 400, "INVALID_INPUT");
    const b = parsed.value;
    let connection;
    let transactionOpen = false;
    const reject = async (response) => {
      if (transactionOpen) {
        await connection.rollback();
        transactionOpen = false;
      }
      return response;
    };
    try {
      connection = await pool.getConnection();
      // All strategies use the same isolation and autocommit session contract.
      // READ COMMITTED avoids stale consistent reads and unnecessary range gap
      // locks; S2 also reads conflicts explicitly as a locking/current read.
      try {
        await connection.query("SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED");
        const [sessions] = await connection.execute("SELECT @@session.transaction_isolation AS isolation_level, @@session.autocommit AS autocommit");
        if (sessions[0]?.isolation_level !== BOOKING_TRANSACTION_ISOLATION || Number(sessions[0]?.autocommit) !== 1) {
          throw new Error("Research booking session does not satisfy the isolation/autocommit contract.");
        }
      } catch (cause) {
        connection.destroy();
        connection = undefined;
        throw cause;
      }
      const [users] = await connection.execute("SELECT id FROM users WHERE id = ? LIMIT 1", [b.user_id]);
      if (!users.length) return error("user_id tidak ditemukan.", 400, "USER_NOT_FOUND");
      if (mode === "s2") {
        // Treat an ambiguous BEGIN failure as requiring rollback too.
        transactionOpen = true;
        await connection.beginTransaction();
      }
      const [rooms] = await connection.execute(
        roomSql + (mode === "s2" ? " FOR UPDATE" : " LIMIT 1"), [b.room_id],
      );
      if (!rooms.length) return await reject(error("room_id tidak ditemukan.", 400, "ROOM_NOT_FOUND"));
      if (rooms[0].status !== "available") return await reject(error("Kamar tidak tersedia.", 409, "ROOM_UNAVAILABLE"));
      // S0 skips conflict checking. S1 deliberately keeps separate auto-commit
      // statements and the race window. S2 holds the room lock through commit.
      if (mode !== "s0") {
        const [conflicts] = await connection.execute(conflictSql + (mode === "s2" ? " FOR UPDATE" : ""), [b.room_id, b.check_out, b.check_in]);
        if (conflicts.length) return await reject(error("Kamar sudah dipesan", 409, "BOOKING_CONFLICT"));
      }
      if (mode === "s1" && Number.isFinite(raceDelay) && raceDelay > 0) await wait(Math.min(raceDelay, 1000));
      const [result] = await connection.execute(insertSql, [b.user_id, b.room_id, b.check_in, b.check_out]);
      if (transactionOpen) {
        await connection.commit();
        transactionOpen = false;
      }
      return json({ success: true, mode, booking_id: result.insertId, message: "Pemesanan berhasil" }, 201);
    } catch (cause) {
      if (transactionOpen && connection) {
        try { await connection.rollback(); }
        catch {
          connection.destroy();
          connection = undefined;
        }
      }
      if (cause?.code === "ER_NO_REFERENCED_ROW_2") return error("user_id atau room_id tidak ditemukan.", 400, "INVALID_REFERENCE");
      return error("Terjadi kesalahan pada basis data.", 500, "DATABASE_ERROR");
    } finally {
      connection?.release();
    }
  }

  return async function dispatch(request) {
    const url = new URL(request.url);
    if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
        || url.username || url.password || request.headers.has("forwarded")
        || request.headers.has("x-forwarded-for") || request.headers.has("x-forwarded-host")
        || request.headers.has("x-forwarded-proto")
        || request.headers.get("sec-fetch-site") === "cross-site"
        || (request.headers.has("origin") && request.headers.get("origin") !== url.origin)) {
      return error("Research V4 hanya tersedia secara lokal.", 404);
    }
    const method = routes.get(url.pathname);
    if (!method) return error("Endpoint tidak ditemukan.", 404);
    if (method !== request.method) return json({ success: false, message: "Metode tidak diizinkan." }, 405, { Allow: method });
    if (url.pathname === "/api/booking") return booking(request, url);
    if (url.pathname === "/api/verify") return verify(request, pool);
    try {
      if (url.pathname === "/api/health") {
        const identity = await readResearchIdentity(pool);
        return json({ success: true, status: "ready", service: "nawasena-stay", version: "4.0.1",
          database: "mysql", database_name: RESEARCH_DB, database_identity: identity,
          booking_transaction_isolation: BOOKING_TRANSACTION_ISOLATION,
          node_env: process.env.NODE_ENV || "development" });
      }
      if (url.pathname === "/api/rooms") {
        const [rooms] = await pool.execute("SELECT id, name, type, capacity, status FROM rooms ORDER BY id ASC");
        return json({ success: true, rooms });
      }
      const checkIn = url.searchParams.get("check_in");
      const checkOut = url.searchParams.get("check_out");
      if (!isValidIsoDate(checkIn) || !isValidIsoDate(checkOut) || checkOut <= checkIn) {
        return error("check_in dan check_out wajib berupa tanggal valid; check_out harus setelah check_in.", 400);
      }
      if (bookingNightCount(checkIn, checkOut) > MAX_BOOKING_NIGHTS) {
        return error(BOOKING_DURATION_MESSAGE, 400);
      }
      const [rooms] = await pool.execute(
        "SELECT r.id, r.name, r.type, r.capacity, r.status FROM rooms r"
        + " WHERE r.status = 'available' AND NOT EXISTS (SELECT 1 FROM bookings b"
        + " WHERE b.room_id = r.id AND b.status = 'confirmed' AND b.check_in < ? AND b.check_out > ?)"
        + " ORDER BY r.id ASC", [checkOut, checkIn],
      );
      return json({ success: true, check_in: checkIn, check_out: checkOut, rooms });
    } catch {
      return url.pathname === "/api/health"
        ? json({ success: false, status: "not_ready", service: "nawasena-stay", version: "4.0.1" }, 503)
        : error("Terjadi kesalahan pada basis data.", 500);
    }
  };
}
