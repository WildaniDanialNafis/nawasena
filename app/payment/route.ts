import { randomInt } from "node:crypto";
import { NextResponse } from "next/server";
import { d1All, d1First, d1Run } from "@/lib/d1";
import { getRequestD1 } from "@/lib/d1-context";
import {
  findLatestPaymentByBookingId,
  findPaymentByOrderId,
  getNightCount,
  getNightlyRate,
  getMidtransConfig,
  getDevelopmentPaymentMode,
  getTodayInWib,
  getWibTimestamp,
  isPaymentTableMissing,
  MidtransStatusApiError,
  safePaymentView,
  syncPaymentWithMidtrans,
  type PaymentRecord,
} from "./_lib";

const jsonError = (message: string, status: number, code?: string) =>
  NextResponse.json({ success: false, message, ...(code ? { code } : {}) }, { status, headers: { "Cache-Control": "no-store" } });

const PAYMENT_METHODS = [
  "all", "bank_transfer", "bca_va", "bni_va", "bri_va", "permata_va", "echannel",
  "other_qris", "gopay", "shopeepay", "credit_card",
] as const;
type CheckoutPaymentMethod = typeof PAYMENT_METHODS[number];

class SnapCreateError extends Error {
  readonly outcome: "rejected" | "unknown";

  constructor(message: string, outcome: "rejected" | "unknown") {
    super(message);
    this.name = "SnapCreateError";
    this.outcome = outcome;
  }
}

const ENABLED_PAYMENT_METHODS: Partial<Record<CheckoutPaymentMethod, string[]>> = {
  bank_transfer: ["bank_transfer"],
  bca_va: ["bca_va"],
  bni_va: ["bni_va"],
  bri_va: ["bri_va"],
  permata_va: ["permata_va"],
  echannel: ["echannel"],
  other_qris: ["other_qris"],
  gopay: ["gopay"],
  shopeepay: ["shopeepay"],
  credit_card: ["credit_card"],
};

function parsePaymentMethod(value: unknown): CheckoutPaymentMethod | null {
  return typeof value === "string" && (PAYMENT_METHODS as readonly string[]).includes(value)
    ? value as CheckoutPaymentMethod
    : null;
}

function isFutureUtcDatabaseDate(value: string | Date | null): boolean {
  if (!value) return false;
  const raw = value instanceof Date ? value.toISOString() : value.trim();
  if (!raw) return false;
  const normalized = raw.includes("T") ? raw : raw.replace(" ", "T");
  const hasTimezone = /(?:Z|[+-][0-9]{2}:?[0-9]{2})$/i.test(normalized);
  const timestamp = Date.parse(hasTimezone ? normalized : `${normalized}Z`);
  return Number.isFinite(timestamp) && timestamp > Date.now();
}

function getPublicApplicationOrigin(request: Request): string {
  // The ngrok launcher discovers a fresh HTTPS URL and injects it before Next.js starts.
  // Avoid relying on request.url behind a TLS-terminating reverse proxy, where the
  // internal scheme can be HTTP even though the visitor uses HTTPS.
  const configured = process.env.NGROK_PUBLIC_URL?.trim();
  if (!configured) return new URL(request.url).origin;

  const publicUrl = new URL(configured);
  if (
    publicUrl.protocol !== "https:" ||
    publicUrl.username ||
    publicUrl.password ||
    publicUrl.pathname !== "/" ||
    publicUrl.search ||
    publicUrl.hash
  ) {
    throw new Error("NGROK_PUBLIC_URL harus berupa origin HTTPS tanpa path, query, atau kredensial.");
  }
  return publicUrl.origin;
}

function isSameOriginRequest(request: Request): boolean {
  // Accept the origin from the active page (local Next.js or configured HTTPS ngrok),
  // while still rejecting arbitrary cross-origin POSTs. Behind a TLS-terminating
  // tunnel request.url can be localhost/http, so the configured public origin is also trusted.
  const originHeader = request.headers.get("origin");
  if (!originHeader) return false;

  let origin: string;
  try { origin = new URL(originHeader).origin; } catch { return false; }

  const allowedOrigins = new Set<string>();
  try { allowedOrigins.add(new URL(request.url).origin); } catch { /* Invalid request URL is rejected below. */ }
  try { allowedOrigins.add(getPublicApplicationOrigin(request)); } catch { return false; }

  if (process.env.NODE_ENV !== "production") {
    const port = process.env.PORT || "3000";
    allowedOrigins.add(`http://localhost:${port}`);
    allowedOrigins.add(`http://127.0.0.1:${port}`);
    allowedOrigins.add(`http://[::1]:${port}`);
  }

  return allowedOrigins.has(origin);
}

async function createSnapTransaction(input: {
  orderId: string;
  bookingId: number;
  amount: number;
  roomId: number;
  roomType: string;
  nightlyRate: number;
  nights: number;
  origin: string;
  serverKey: string;
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  notificationUrl?: string;
  paymentMethod: CheckoutPaymentMethod;
}) {
  const snapHost = "https://app.sandbox.midtrans.com";
  let response: Response;
  try {
    response = await fetch(`${snapHost}/snap/v1/transactions`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: `Basic ${Buffer.from(`${input.serverKey}:`).toString("base64")}`,
        ...(input.notificationUrl ? { "X-Override-Notification": input.notificationUrl } : {}),
      },
      body: JSON.stringify({
      transaction_details: { order_id: input.orderId, gross_amount: input.amount },
      item_details: [{
        id: `room-${input.roomId}`,
        price: input.nightlyRate,
        quantity: input.nights,
        name: `Nawasena Stay - ${input.roomType} (${input.nights} malam)`.slice(0, 50),
      }],
      ...(ENABLED_PAYMENT_METHODS[input.paymentMethod]
        ? { enabled_payments: ENABLED_PAYMENT_METHODS[input.paymentMethod] }
        : {}),
      customer_details: (() => {
        const nameParts = input.customerName.trim().split(/\s+/).filter(Boolean);
        const firstName = (nameParts.shift() || "Tamu").slice(0, 50);
        const lastName = nameParts.join(" ").slice(0, 50);
        return {
          first_name: firstName,
          ...(lastName ? { last_name: lastName } : {}),
          email: input.customerEmail,
          ...(input.customerPhone ? { phone: input.customerPhone } : {}),
        };
      })(),
      credit_card: { secure: true },
      callbacks: {
        finish: `${input.origin}/pembayaran?booking_id=${input.bookingId}&order_id=${encodeURIComponent(input.orderId)}&payment=finished`,
      },
      expiry: { start_time: getWibTimestamp(), unit: "hours", duration: 24 },
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    // A timeout/network failure is ambiguous: Midtrans may have accepted the
    // request even though the response never reached this process. Do not mark
    // it failed and create another order automatically.
    throw new SnapCreateError(
      "Koneksi ke Midtrans terputus sebelum hasil pembuatan transaksi diketahui. Status akan diperiksa ulang; jangan membuat tagihan lain dulu.",
      "unknown",
    );
  }

  const body = await response.json().catch(() => ({})) as {
    token?: string;
    redirect_url?: string;
    error_messages?: string[];
    message?: string;
  };
  if (!response.ok || !body.token || !body.redirect_url) {
    console.error("Midtrans Snap transaction creation failed:", response.status, body.error_messages ?? body.message ?? "Unknown response");
    if (response.status === 401 || response.status === 403) {
      throw new SnapCreateError("Autentikasi Midtrans Sandbox ditolak. Pastikan kredensial berasal dari lingkungan Sandbox yang sama.", "rejected");
    }
    if (response.status === 400 || response.status === 422) {
      throw new SnapCreateError("Midtrans menolak parameter atau metode pembayaran yang dipilih. Pastikan metode aktif pada merchant, atau pilih Semua metode.", "rejected");
    }
    throw new SnapCreateError(
      "Midtrans belum dapat memastikan hasil pembuatan transaksi. Status akan diperiksa ulang sebelum transaksi baru diizinkan.",
      "unknown",
    );
  }
  return { token: body.token, redirectUrl: body.redirect_url };
}

/**
 * GET /payment?order_id=... checks one payment with Midtrans and synchronizes its status.
 * GET /payment?booking_ids=51,52 returns the latest local payment summary for each booking.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const orderId = url.searchParams.get("order_id");
  const bookingIdsRaw = url.searchParams.get("booking_ids");
  try {
    if (orderId) {
      if (!/^NWS-[0-9]{1,18}-[0-9]{10,16}$/.test(orderId)) return jsonError("Order ID tidak valid.", 400, "INVALID_ORDER_ID");
      let payment = await findPaymentByOrderId(orderId);
      if (!payment) return jsonError("Transaksi pembayaran tidak ditemukan.", 404, "PAYMENT_NOT_FOUND");
      const knownLocalCreationFailure = ["creation_failed", "creation_not_found"].includes(String(payment.provider_status ?? ""));
      let statusSync: "checked" | "unavailable" | "local" | "not_required" = "not_required";
      if (String(payment.provider_status ?? "").startsWith("local_simulation_")) {
        statusSync = "local";
      } else if (!knownLocalCreationFailure) {
        try {
          // Explicit status checks also reconcile a missed refund webhook, not just pending orders.
          payment = await syncPaymentWithMidtrans(orderId);
          statusSync = "checked";
        } catch (error) {
          // Keep the last known state visible, but tell the caller the provider was not checked successfully.
          statusSync = "unavailable";
          console.error("GET /payment status sync failed:", error);
        }
      }
      return NextResponse.json({ success: true, payment: safePaymentView(payment), status_sync: statusSync }, { headers: { "Cache-Control": "no-store" } });
    }

    if (bookingIdsRaw !== null) {
      const ids = [...new Set(bookingIdsRaw.split(",").map((value) => Number(value)))];
      if (ids.length > 200 || ids.some((id) => !Number.isSafeInteger(id) || id < 1)) {
        return jsonError("Daftar booking ID tidak valid.", 400, "INVALID_BOOKING_IDS");
      }
      if (ids.length === 0) return NextResponse.json({ success: true, payments: {} }, { headers: { "Cache-Control": "no-store" } });
      const placeholders = ids.map(() => "?").join(", ");
      const db = await getRequestD1();
      const rows = await d1All<PaymentRecord>(
        db,
        `SELECT p.id, p.booking_id, p.order_id, p.amount, p.status, p.provider_status, p.requested_payment_method, p.payment_type,
                p.transaction_id, p.snap_token, p.redirect_url, p.expires_at, p.created_at
         FROM payment_transactions p
         INNER JOIN bookings b ON b.id = p.booking_id AND b.user_id = 1 AND b.id >= 51
         INNER JOIN (
           SELECT booking_id, MAX(id) AS latest_id
           FROM payment_transactions
           WHERE booking_id IN (${placeholders})
           GROUP BY booking_id
         ) latest ON latest.latest_id = p.id`,
        ids,
      );
      const payments: Record<string, ReturnType<typeof safePaymentView>> = {};
      for (const row of rows) payments[String(row.booking_id)] = safePaymentView(row);
      return NextResponse.json({ success: true, payments }, { headers: { "Cache-Control": "no-store" } });
    }

    return jsonError("Gunakan order_id atau booking_ids untuk memeriksa pembayaran.", 400, "MISSING_QUERY");
  } catch (error) {
    if (isPaymentTableMissing(error)) {
      return jsonError("Ledger pembayaran D1 belum disiapkan. Terapkan migrasi D1 yang tersedia sebelum membuka checkout.", 503, "PAYMENT_SCHEMA_MISSING");
    }
    console.error("GET /payment failed:", error);
    return jsonError("Status pembayaran belum dapat dimuat.", 500, "PAYMENT_STATUS_ERROR");
  }
}

async function handleLocalSimulationAction(
  action: "simulate_success" | "simulate_failure" | "simulate_cancel",
  orderId: string,
) {
  let currentMode: "local-simulation" | "sandbox";
  try {
    currentMode = getDevelopmentPaymentMode();
  } catch {
    return jsonError("Simulasi pembayaran hanya tersedia dalam mode development lokal.", 403, "LOCAL_SIMULATION_DISABLED");
  }
  if (currentMode !== "local-simulation") {
    return jsonError("Simulasi pembayaran hanya tersedia saat kredensial Sandbox tidak aktif.", 403, "LOCAL_SIMULATION_DISABLED");
  }
  if (!/^NWS-[0-9]{1,18}-[0-9]{10,16}$/.test(orderId)) {
    return jsonError("Order ID tidak valid.", 400, "INVALID_ORDER_ID");
  }

  try {
    const payment = await findPaymentByOrderId(orderId);
    if (!payment) return jsonError("Transaksi simulasi tidak ditemukan.", 404, "PAYMENT_NOT_FOUND");
    if (payment.status !== "pending" || payment.provider_status !== "local_simulation_pending") {
      return jsonError("Simulasi ini sudah diselesaikan atau tidak lagi aktif.", 409, "SIMULATION_ALREADY_FINAL");
    }

    const next = action === "simulate_success"
      ? { status: "paid", providerStatus: "local_simulation_paid" }
      : action === "simulate_failure"
        ? { status: "failed", providerStatus: "local_simulation_failed" }
        : { status: "cancelled", providerStatus: "local_simulation_cancelled" };

    const db = await getRequestD1();
    const update = await d1Run(
      db,
      `UPDATE payment_transactions
       SET status = ?, provider_status = ?, payment_type = 'local_simulation',
           paid_at = CASE WHEN ? = 'paid' THEN COALESCE(paid_at, strftime('%Y-%m-%dT%H:%M:%fZ','now')) ELSE paid_at END,
           last_checked_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'),
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
       WHERE order_id = ? AND status = 'pending' AND provider_status = 'local_simulation_pending'`,
      [next.status, next.providerStatus, next.status, orderId],
    );
    if (update.meta.changes !== 1) {
      return jsonError("Status simulasi berubah. Muat ulang halaman sebelum mencoba lagi.", 409, "SIMULATION_STATE_CHANGED");
    }
    const refreshed = await findPaymentByOrderId(orderId);
    if (!refreshed) return jsonError("Transaksi simulasi tidak ditemukan setelah pembaruan.", 404, "PAYMENT_NOT_FOUND");
    return NextResponse.json({ success: true, payment: safePaymentView(refreshed), mode: "local-simulation" }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (isPaymentTableMissing(error)) {
      return jsonError("Ledger pembayaran D1 belum disiapkan. Terapkan migrasi D1 yang tersedia sebelum membuka checkout.", 503, "PAYMENT_SCHEMA_MISSING");
    }
    console.error("POST /payment local simulation failed:", error);
    return jsonError("Simulasi pembayaran belum dapat diproses.", 500, "SIMULATION_FAILED");
  }
}

/** POST /payment starts/reuses a Sandbox Snap payment or a local-only simulation. */
export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) return jsonError("Permintaan lintas origin ditolak.", 403, "INVALID_ORIGIN");

  let body: unknown;
  try { body = await request.json(); } catch { return jsonError("Body harus berupa JSON yang valid.", 400, "INVALID_JSON"); }
  if (!body || typeof body !== "object") {
    return jsonError("Body harus berupa objek JSON.", 400, "INVALID_JSON");
  }
  const requestBody = body as { booking_id?: unknown; action?: unknown; order_id?: unknown; payment_method?: unknown };
  const parsedPaymentMethod = requestBody.payment_method === undefined ? "all" : parsePaymentMethod(requestBody.payment_method);
  if (parsedPaymentMethod === null) {
    return jsonError("Pilihan metode pembayaran tidak valid. Muat ulang halaman dan pilih metode yang tersedia.", 400, "INVALID_PAYMENT_METHOD");
  }
  if (requestBody.action !== undefined) {
    const action = requestBody.action;
    if (action !== "simulate_success" && action !== "simulate_failure" && action !== "simulate_cancel") {
      return jsonError("Aksi simulasi tidak valid.", 400, "INVALID_SIMULATION_ACTION");
    }
    if (typeof requestBody.order_id !== "string") {
      return jsonError("Order ID wajib diisi untuk aksi simulasi.", 400, "INVALID_ORDER_ID");
    }
    return handleLocalSimulationAction(action, requestBody.order_id);
  }
  if (typeof requestBody.booking_id !== "number" || !Number.isSafeInteger(requestBody.booking_id)) {
    return jsonError("booking_id wajib berupa bilangan bulat positif.", 400, "INVALID_BOOKING_ID");
  }
  const bookingId = Number(requestBody.booking_id);
  if (bookingId < 51) return jsonError("Pembayaran hanya tersedia untuk reservasi baru, bukan data seed eksperimen.", 400, "SEED_BOOKING_NOT_PAYABLE");

  let paymentMode: "local-simulation" | "sandbox";
  let config: ReturnType<typeof getMidtransConfig> | null = null;
  try {
    paymentMode = getDevelopmentPaymentMode();
    if (paymentMode === "sandbox") config = getMidtransConfig();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Konfigurasi Midtrans belum tersedia.";
    return jsonError(message, 503, "MIDTRANS_NOT_CONFIGURED");
  }

  try {
    const db = await getRequestD1();
    const booking = await d1First<Record<string, unknown>>(
      db,
      `SELECT b.id, b.user_id, b.room_id, b.check_in, b.check_out, b.status, b.created_at,
              r.name AS room_name, r.type AS room_type, u.name AS guest_name, u.email AS guest_email
       FROM bookings b
       INNER JOIN rooms r ON r.id = b.room_id
       INNER JOIN users u ON u.id = b.user_id
       WHERE b.id = ? LIMIT 1`,
      [bookingId],
    );
    if (!booking) return jsonError("Reservasi tidak ditemukan.", 404, "BOOKING_NOT_FOUND");
    // This prototype uses synthetic user ID 1 on the public booking form. IDs <= 50
    // are seed fixtures and deliberately cannot be charged through the payment flow.
    if (Number(booking.user_id) !== 1) return jsonError("Reservasi ini bukan milik akun uji publik.", 403, "BOOKING_NOT_PAYABLE");
    if (booking.status !== "confirmed") return jsonError("Hanya reservasi yang masih aktif yang dapat dibayar.", 409, "BOOKING_NOT_ACTIVE");
    if (String(booking.check_in) < getTodayInWib()) return jsonError("Tanggal check-in reservasi ini sudah lewat.", 409, "BOOKING_DATE_PASSED");

    const nightlyRate = getNightlyRate(String(booking.room_type));
    const nights = getNightCount(String(booking.check_in), String(booking.check_out));
    if (!nightlyRate || nights < 1) return jsonError("Tarif atau rentang tanggal reservasi tidak valid.", 400, "INVALID_BOOKING_PRICE");
    const amount = nightlyRate * nights;
    if (!Number.isSafeInteger(amount) || amount < 1) return jsonError("Nominal pembayaran tidak valid.", 400, "INVALID_AMOUNT");

    // Payment is only enabled if this booking does not overlap another active booking.
    // This keeps S0/S1 control data from being charged accidentally in the research UI.
    const conflicts = await d1All<{ id: number }>(
      db,
      `SELECT id FROM bookings
       WHERE room_id = ? AND id <> ? AND status = 'confirmed'
         AND check_in < ? AND check_out > ?
       LIMIT 1`,
      [Number(booking.room_id), bookingId, String(booking.check_out), String(booking.check_in)],
    );
    if (conflicts.length > 0) {
      return jsonError("Reservasi ini berbenturan dengan reservasi aktif lain; checkout pembayaran tidak dibuka.", 409, "BOOKING_CONFLICT");
    }

    let latest = await findLatestPaymentByBookingId(bookingId);
    if (latest?.status === "pending" && !isFutureUtcDatabaseDate(latest.expires_at)) {
      if (String(latest.provider_status ?? "").startsWith("local_simulation_")) {
        await d1Run(db,
          "UPDATE payment_transactions SET status = 'expired', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE order_id = ? AND status = 'pending' AND provider_status = 'local_simulation_pending'",
          [latest.order_id],
        );
        latest = await findLatestPaymentByBookingId(bookingId);
      } else {
        // Never turn a local timeout into an expired transaction. Only the provider
        // can establish that status. If it still says pending, block new orders to
        // prevent two independently payable invoices for the same reservation.
        if (paymentMode !== "sandbox" || !config) {
          return jsonError(
            "Ada transaksi Sandbox yang perlu diverifikasi. Perbaiki konfigurasi Sandbox sebelum mencoba pembayaran ulang.",
            503,
            "PAYMENT_STATUS_UNVERIFIED",
          );
        }
        try {
          latest = await syncPaymentWithMidtrans(latest.order_id);
        } catch (error) {
          if (error instanceof MidtransStatusApiError && error.statusCode === 404 && !latest.snap_token) {
            await d1Run(db,
              `UPDATE payment_transactions
               SET status = 'failed', provider_status = 'creation_not_found',
                   last_checked_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'),
                   updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
               WHERE order_id = ? AND status = 'pending' AND snap_token IS NULL`,
              [latest.order_id],
            );
            latest = await findLatestPaymentByBookingId(bookingId);
          } else {
            console.error("Expired pending payment could not be verified before retry:", error);
            return jsonError(
              "Status transaksi yang melewati batas waktu belum dapat diverifikasi ke Midtrans. Coba perbarui status lagi; jangan membuat pembayaran baru dulu.",
              503,
              "PAYMENT_STATUS_UNVERIFIED",
            );
          }
        }
        if (latest?.status === "pending") {
          return jsonError(
            "Midtrans masih melaporkan transaksi berstatus menunggu. Transaksi baru tidak dibuat untuk mencegah tagihan ganda; perbarui status kembali beberapa saat lagi.",
            503,
            "PAYMENT_STILL_PENDING",
          );
        }
      }
    }
    if (latest?.status === "pending" && latest.provider_status === "local_simulation_pending" && isFutureUtcDatabaseDate(latest.expires_at)) {
      if (paymentMode !== "local-simulation") {
        await d1Run(db,
          "UPDATE payment_transactions SET status = 'cancelled', provider_status = 'local_simulation_abandoned', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE order_id = ? AND status = 'pending'",
          [latest.order_id],
        );
        latest = await findLatestPaymentByBookingId(bookingId);
      } else {
        const simulationUrl = latest.redirect_url || `/payment/simulation?order_id=${encodeURIComponent(latest.order_id)}`;
        return NextResponse.json({
          success: true,
          environment: "local-simulation",
          payment: { ...safePaymentView(latest), token: "", redirect_url: simulationUrl },
        }, { headers: { "Cache-Control": "no-store" } });
      }
    }

    if (latest?.status === "pending" && !latest.snap_token && isFutureUtcDatabaseDate(latest.expires_at)) {
      const createdAtRaw = String(latest.created_at ?? "").trim();
      const createdAtNormalized = createdAtRaw.includes("T") ? createdAtRaw : createdAtRaw.replace(" ", "T");
      const createdAtHasTimezone = /(?:Z|[+-][0-9]{2}:?[0-9]{2})$/i.test(createdAtNormalized);
      const createdAtTimestamp = createdAtRaw
        ? Date.parse(createdAtHasTimezone ? createdAtNormalized : `${createdAtNormalized}Z`)
        : Number.NaN;
      const stuckForMs = Number.isFinite(createdAtTimestamp) ? Date.now() - createdAtTimestamp : 0;
      if (paymentMode !== "sandbox" && !String(latest.provider_status ?? "").startsWith("local_simulation_")) {
        return jsonError(
          "Transaksi eksternal sebelumnya belum memiliki tautan checkout yang dapat dipakai. Aktifkan kembali Sandbox dan periksa statusnya sebelum mencoba transaksi lain.",
          503,
          "PAYMENT_STATUS_UNVERIFIED",
        );
      }
      if (stuckForMs <= 90_000) {
        return jsonError("Transaksi pembayaran sedang disiapkan. Tunggu beberapa detik, lalu perbarui status.", 409, "PAYMENT_CREATION_IN_PROGRESS");
      }
      if (paymentMode !== "sandbox" || !config) {
        return jsonError("Status permintaan pembayaran lama belum dapat diverifikasi; tidak dibuat transaksi baru.", 503, "PAYMENT_STATUS_UNVERIFIED");
      }
      try {
        latest = await syncPaymentWithMidtrans(latest.order_id);
      } catch (error) {
        if (error instanceof MidtransStatusApiError && error.statusCode === 404) {
          await d1Run(db,
            `UPDATE payment_transactions
               SET status = 'failed', provider_status = 'creation_not_found',
                   last_checked_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'),
                   updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
               WHERE order_id = ? AND status = 'pending' AND snap_token IS NULL`,
            [latest.order_id],
          );
          latest = await findLatestPaymentByBookingId(bookingId);
        } else {
          console.error("Ambiguous Snap creation could not be reconciled:", error);
          return jsonError(
            "Hasil pembuatan transaksi belum dapat diverifikasi. Jangan membuat tagihan lain dulu; coba periksa status kembali.",
            503,
            "PAYMENT_STATUS_UNVERIFIED",
          );
        }
      }
      if (latest?.status === "pending" && !latest.snap_token) {
        return jsonError(
          "Midtrans masih mencatat transaksi pending, tetapi tautan checkout belum tersimpan. Demi mencegah tagihan ganda, transaksi baru diblokir sampai status terminal terkonfirmasi.",
          503,
          "CHECKOUT_LINK_UNAVAILABLE",
        );
      }
    }
    if (latest?.status === "pending" && latest.snap_token && isFutureUtcDatabaseDate(latest.expires_at) && paymentMode !== "sandbox") {
      return jsonError("Reservasi ini memiliki transaksi Midtrans Sandbox lama yang masih menunggu. Untuk melanjutkannya, aktifkan mode sandbox dengan kredensial Sandbox yang benar.", 409, "EXISTING_SANDBOX_PAYMENT");
    }

    if (latest?.status === "pending" && latest.snap_token && isFutureUtcDatabaseDate(latest.expires_at) && paymentMode === "sandbox") {
      if (!config) return jsonError("Konfigurasi Midtrans Sandbox belum tersedia.", 503, "MIDTRANS_NOT_CONFIGURED");
      try { latest = await syncPaymentWithMidtrans(latest.order_id); } catch (error) {
        console.error("Existing payment status sync before reuse failed:", error);
      }
      if (latest.status === "paid") {
        return NextResponse.json({ success: false, message: "Reservasi ini sudah lunas.", code: "ALREADY_PAID", payment: safePaymentView(latest) }, { status: 409 });
      }
      if (latest.status === "pending" && latest.snap_token && isFutureUtcDatabaseDate(latest.expires_at)) {
        return NextResponse.json({
          success: true,
          client_key: config.clientKey,
          environment: config.environment,
          payment: { ...safePaymentView(latest), token: latest.snap_token, redirect_url: latest.redirect_url },
        }, { headers: { "Cache-Control": "no-store" } });
      }
    }

    if (latest?.status === "paid" || latest?.status === "refunded" || latest?.status === "partially_refunded") {
      return NextResponse.json({
        success: false,
        message: latest.status === "paid" ? "Reservasi ini sudah lunas." : "Transaksi ini sudah memiliki pembayaran/pengembalian yang selesai.",
        code: "PAYMENT_ALREADY_FINAL",
        payment: safePaymentView(latest),
      }, { status: 409, headers: { "Cache-Control": "no-store" } });
    }

    let checkoutOrigin = "";
    if (paymentMode === "sandbox") {
      if (!config) return jsonError("Konfigurasi Midtrans Sandbox belum tersedia.", 503, "MIDTRANS_NOT_CONFIGURED");
      try {
        checkoutOrigin = getPublicApplicationOrigin(request);
      } catch {
        return jsonError("Alamat HTTPS publik untuk checkout tidak valid. Jalankan ulang launcher ngrok atau buka URL lokal yang benar.", 503, "PUBLIC_ORIGIN_NOT_CONFIGURED");
      }
    }

    const orderId = `NWS-${bookingId}-${Date.now()}${String(randomInt(100, 999)).padStart(3, "0")}`;
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    

    if (paymentMode === "local-simulation") {
      const simulationUrl = `/payment/simulation?order_id=${encodeURIComponent(orderId)}`;
      await d1Run(db,
        `INSERT INTO payment_transactions (booking_id, order_id, amount, status, provider_status, requested_payment_method, redirect_url, expires_at)
         VALUES (?, ?, ?, 'pending', 'local_simulation_pending', ?, ?, ?)`,
        [bookingId, orderId, amount, "all", simulationUrl, expiresAt],
      );
      const payment = await findPaymentByOrderId(orderId);
      if (!payment) throw new Error("Catatan simulasi pembayaran tidak dapat dimuat setelah dibuat.");
      return NextResponse.json({
        success: true,
        environment: "local-simulation",
        payment: { ...safePaymentView(payment), token: "", redirect_url: simulationUrl },
      }, { headers: { "Cache-Control": "no-store" } });
    }

    await d1Run(db,
      `INSERT INTO payment_transactions (booking_id, order_id, amount, status, requested_payment_method, expires_at)
       VALUES (?, ?, ?, 'pending', ?, ?)`,
      [bookingId, orderId, amount, parsedPaymentMethod, expiresAt],
    );

    if (!config) return jsonError("Konfigurasi Midtrans Sandbox belum tersedia.", 503, "MIDTRANS_NOT_CONFIGURED");

    let snap: { token: string; redirectUrl: string };
    try {
      const ngrokPublicUrl = process.env.NGROK_PUBLIC_URL?.trim();
      snap = await createSnapTransaction({
        orderId, bookingId, amount, roomId: Number(booking.room_id),
        roomType: String(booking.room_type), nightlyRate, nights,
        origin: checkoutOrigin, serverKey: config.serverKey,
        ...(ngrokPublicUrl ? { notificationUrl: `${checkoutOrigin}/payment/notification` } : {}),
        customerName: String(booking.guest_name || "Tamu Nawasena"),
        customerEmail: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(booking.guest_email ?? ""))
          ? String(booking.guest_email)
          : "tamu@example.test",
        paymentMethod: parsedPaymentMethod,
      });
    } catch (error) {
      const definitivelyRejected = error instanceof SnapCreateError && error.outcome === "rejected";
      try {
        await d1Run(db,
          `UPDATE payment_transactions
           SET status = ?, provider_status = ?, last_checked_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'),
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
           WHERE order_id = ? AND status = 'pending'`,
          [definitivelyRejected ? "failed" : "pending", definitivelyRejected ? "creation_failed" : "creation_unknown", orderId],
        );
      } catch (ledgerError) {
        console.error("Could not mark Snap creation outcome:", ledgerError);
      }
      if (!definitivelyRejected) {
        return jsonError(
          error instanceof Error ? error.message : "Hasil pembuatan transaksi belum dapat dipastikan. Jangan membuat transaksi lain dulu.",
          503,
          "PAYMENT_STATUS_UNVERIFIED",
        );
      }
      throw error;
    }

    await d1Run(db,
      "UPDATE payment_transactions SET snap_token = ?, redirect_url = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE order_id = ?",
      [snap.token, snap.redirectUrl, orderId],
    );
    const payment = await findPaymentByOrderId(orderId);
    if (!payment) throw new Error("Catatan pembayaran tidak dapat dimuat setelah transaksi dibuat.");

    return NextResponse.json({
      success: true,
      client_key: config.clientKey,
      environment: config.environment,
      payment: { ...safePaymentView(payment), token: snap.token, redirect_url: snap.redirectUrl },
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (isPaymentTableMissing(error)) {
      return jsonError("Ledger pembayaran D1 belum disiapkan. Terapkan migrasi D1 yang tersedia sebelum membuka checkout.", 503, "PAYMENT_SCHEMA_MISSING");
    }
    const dbCode = error && typeof error === "object" ? (error as { code?: string }).code : undefined;
    const dbMessage = error instanceof Error ? error.message : String(error);
    const activePaymentConflict = /UNIQUE constraint failed: *payment_transactions[.]booking_id|uq_payment_transactions_active_booking/i.test(dbMessage);
    if (dbCode === "ER_DUP_ENTRY" || activePaymentConflict) {
      try {
        const active = await findLatestPaymentByBookingId(bookingId);
        if (active?.status === "pending" && isFutureUtcDatabaseDate(active.expires_at)) {
          if (paymentMode === "sandbox" && config && active.snap_token) {
            return NextResponse.json({
              success: true,
              client_key: config.clientKey,
              environment: config.environment,
              payment: { ...safePaymentView(active), token: active.snap_token, redirect_url: active.redirect_url },
            }, { headers: { "Cache-Control": "no-store" } });
          }
          if (paymentMode === "local-simulation" && active.provider_status === "local_simulation_pending") {
            const simulationUrl = active.redirect_url || `/payment/simulation?order_id=${encodeURIComponent(active.order_id)}`;
            return NextResponse.json({
              success: true,
              environment: "local-simulation",
              payment: { ...safePaymentView(active), token: "", redirect_url: simulationUrl },
            }, { headers: { "Cache-Control": "no-store" } });
          }
        }
      } catch (recoveryError) {
        console.error("Payment duplicate recovery failed:", recoveryError);
      }
      return jsonError("Transaksi untuk reservasi ini sedang dibuat pada permintaan lain. Tunggu beberapa detik, lalu perbarui status.", 409, "PAYMENT_CREATION_IN_PROGRESS");
    }
    console.error("POST /payment failed:", error);
    const message = error instanceof Error && error.message.includes("Midtrans")
      ? error.message
      : "Pembayaran belum dapat dibuat. Periksa setup database pembayaran dan konfigurasi Sandbox.";
    return jsonError(message, 502, "PAYMENT_CREATION_FAILED");
  }
}
