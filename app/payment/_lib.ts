import { createHash, timingSafeEqual } from "node:crypto";
import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";

export type PaymentState =
  | "pending"
  | "paid"
  | "cancelled"
  | "expired"
  | "failed"
  | "refunded"
  | "partially_refunded";

export type PaymentRecord = RowDataPacket & {
  id: number;
  booking_id: number;
  order_id: string;
  amount: number | string;
  status: PaymentState;
  provider_status: string | null;
  requested_payment_method: string;
  payment_type: string | null;
  transaction_id: string | null;
  snap_token: string | null;
  redirect_url: string | null;
  expires_at: string | null;
  created_at: string;
};

export type MidtransEnvironment = "sandbox";
export type DevelopmentPaymentMode = "local-simulation" | "sandbox";

export type MidtransConfig = {
  merchantId: string;
  clientKey: string;
  serverKey: string;
  environment: MidtransEnvironment;
};

export class MidtransStatusApiError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = "MidtransStatusApiError";
    this.statusCode = statusCode;
  }
}

export type MidtransStatusResponse = {
  order_id?: string;
  merchant_id?: string;
  status_code?: string;
  gross_amount?: string;
  transaction_status?: string;
  transaction_id?: string;
  payment_type?: string;
  fraud_status?: string;
  settlement_time?: string;
  expiry_time?: string;
};

export class PaymentConfigError extends Error {
  constructor() {
    super("Mode pembayaran tidak valid. Development default memakai NAWASENA_PAYMENT_MODE=local-simulation. Untuk Snap Sandbox, set NAWASENA_PAYMENT_MODE=sandbox, isi Merchant ID dan pasangan key dari Dashboard Sandbox, serta pastikan kedua flag Production bernilai false.");
    this.name = "PaymentConfigError";
  }
}

/**
 * In local development, missing Sandbox keys fall back to a clearly-labelled
 * local simulator. The simulator never calls Midtrans and cannot be enabled in
 * a production runtime. Real Midtrans calls require explicit Sandbox mode and
 * a complete, valid Sandbox key pair.
 */
export function getDevelopmentPaymentMode(): DevelopmentPaymentMode {
  if (process.env.NODE_ENV === "production") {
    throw new PaymentConfigError();
  }
  const requestedMode = (process.env.NAWASENA_PAYMENT_MODE ?? "local-simulation").trim().toLowerCase();
  if (requestedMode === "local-simulation") return "local-simulation";
  if (requestedMode === "sandbox") {
    try {
      getMidtransConfig();
      return "sandbox";
    } catch {
      // A missing or partial key pair falls back to a clearly labelled simulator.
      // The endpoint remains hard-locked to Sandbox; credential validity is confirmed by Midtrans.
      return "local-simulation";
    }
  }
  throw new PaymentConfigError();
}

export function getMidtransConfig(): MidtransConfig {
  const merchantId = process.env.MIDTRANS_MERCHANT_ID?.trim() ?? "";
  const clientKey = process.env.MIDTRANS_CLIENT_KEY?.trim() ?? "";
  const serverKey = process.env.MIDTRANS_SERVER_KEY?.trim() ?? "";
  const modeValue = (process.env.MIDTRANS_IS_PRODUCTION ?? "false").trim().toLowerCase();
  const publicModeValue = process.env.NEXT_PUBLIC_MIDTRANS_IS_PRODUCTION?.trim().toLowerCase();
  // This archive is development-only. Production can never be selected, even if .env is edited accidentally.
  if (modeValue !== "false" || (publicModeValue !== undefined && publicModeValue !== "false")) {
    throw new PaymentConfigError();
  }
  // Do not infer the environment solely from key prefixes: accept both the documented
  // SB-prefixed form and the user's Dashboard-issued Mid-client-/Mid-server- form.
  // Safety comes from the hard-coded Sandbox hosts and Production flags below.
  const sandboxKeysMatch = /^(?:SB-)?Mid-client-[A-Za-z0-9_-]+$/.test(clientKey)
    && /^(?:SB-)?Mid-server-[A-Za-z0-9_-]+$/.test(serverKey);
  if (!/^G[A-Za-z0-9_-]+$/.test(merchantId) || !sandboxKeysMatch) {
    throw new PaymentConfigError();
  }
  return { merchantId, clientKey, serverKey, environment: "sandbox" };
}


export function getNightCount(checkIn: string, checkOut: string): number {
  const start = Date.parse(`${checkIn}T00:00:00.000Z`);
  const end = Date.parse(`${checkOut}T00:00:00.000Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  return Math.round((end - start) / 86_400_000);
}

/** Must stay aligned with the illustrative prices shown by the booking UI. */
export function getNightlyRate(roomType: string): number | null {
  const rates: Record<string, number> = {
    Standard: 650_000,
    Deluxe: 850_000,
    Suite: 1_450_000,
    Family: 1_250_000,
    Executive: 1_650_000,
  };
  return rates[roomType] ?? null;
}

export function getWibTimestamp(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day} ${values.hour}:${values.minute}:${values.second} +0700`;
}

export function getTodayInWib(): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function verifyNotificationSignature(
  payload: { order_id?: unknown; status_code?: unknown; gross_amount?: unknown; signature_key?: unknown },
  serverKey: string,
): boolean {
  if (
    typeof payload.order_id !== "string" ||
    typeof payload.status_code !== "string" ||
    typeof payload.gross_amount !== "string" ||
    typeof payload.signature_key !== "string"
  ) return false;

  // Midtrans signature_key is a 128-character SHA-512 hex digest. Buffer.from(..., "hex")
  // silently accepts some malformed strings, so reject non-canonical values before decoding.
  if (!/^[a-f\d]{128}$/i.test(payload.signature_key)) return false;

  const expected = createHash("sha512")
    .update(`${payload.order_id}${payload.status_code}${payload.gross_amount}${serverKey}`)
    .digest("hex");
  const actualBuffer = Buffer.from(payload.signature_key, "hex");
  const expectedBuffer = Buffer.from(expected, "hex");
  return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
}

export function mapProviderStatus(status: MidtransStatusResponse): PaymentState {
  const transactionStatus = (status.transaction_status ?? "").toLowerCase();
  const fraudStatus = (status.fraud_status ?? "").toLowerCase();

  if (transactionStatus === "settlement") return "paid";
  if (transactionStatus === "capture") return fraudStatus === "accept" ? "paid" : "pending";
  if (transactionStatus === "pending" || transactionStatus === "authorize") return "pending";
  if (transactionStatus === "cancel") return "cancelled";
  if (transactionStatus === "expire") return "expired";
  if (transactionStatus === "deny" || transactionStatus === "failure") return "failed";
  if (transactionStatus === "refund") return "refunded";
  if (transactionStatus === "partial_refund") return "partially_refunded";
  return "pending";
}

export async function findPaymentByOrderId(orderId: string): Promise<PaymentRecord | null> {
  const [rows] = await getPool().execute<PaymentRecord[]>(
    `SELECT id, booking_id, order_id, amount, status, provider_status, requested_payment_method, payment_type,
            transaction_id, snap_token, redirect_url, expires_at, created_at
     FROM payment_transactions WHERE order_id = ? LIMIT 1`,
    [orderId],
  );
  return rows[0] ?? null;
}

export async function findLatestPaymentByBookingId(bookingId: number): Promise<PaymentRecord | null> {
  const [rows] = await getPool().execute<PaymentRecord[]>(
    `SELECT id, booking_id, order_id, amount, status, provider_status, requested_payment_method, payment_type,
            transaction_id, snap_token, redirect_url, expires_at, created_at
     FROM payment_transactions WHERE booking_id = ? ORDER BY id DESC LIMIT 1`,
    [bookingId],
  );
  return rows[0] ?? null;
}

function isAllowedStatusAdvance(current: PaymentState, next: PaymentState): boolean {
  if (current === next) return true;
  if (current === "paid") return next === "refunded" || next === "partially_refunded";
  if (current === "refunded") return false;
  // A partial refund may later complete, but can never revert to a paid state.
  if (current === "partially_refunded") return next === "refunded";
  // A confirmed settlement must not be overwritten by a delayed pending callback.
  if (next === "pending" && ["cancelled", "expired", "failed"].includes(current)) return false;
  return true;
}

export async function syncPaymentWithMidtrans(orderId: string): Promise<PaymentRecord> {
  const config = getMidtransConfig();
  const local = await findPaymentByOrderId(orderId);
  if (!local) throw new Error("Transaksi pembayaran tidak ditemukan.");

  const apiHost = "https://api.sandbox.midtrans.com";
  const response = await fetch(
    `${apiHost}/v2/${encodeURIComponent(orderId)}/status`,
    {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Basic ${Buffer.from(`${config.serverKey}:`).toString("base64")}`,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
    },
  );
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new MidtransStatusApiError(
      response.status,
      `Midtrans status API mengembalikan HTTP ${response.status}${body ? `: ${body.slice(0, 240)}` : ""}.`,
    );
  }

  const providerStatus = await response.json() as MidtransStatusResponse;
  if (providerStatus.order_id !== orderId) throw new Error("Order ID dari Midtrans tidak cocok.");
  if (providerStatus.merchant_id && providerStatus.merchant_id !== config.merchantId) {
    throw new Error("Merchant ID transaksi tidak cocok dengan konfigurasi Midtrans.");
  }
  const providerAmount = Number(providerStatus.gross_amount);
  if (!Number.isFinite(providerAmount) || Math.abs(providerAmount - Number(local.amount)) > 0.001) {
    throw new Error("Nominal transaksi dari Midtrans tidak cocok dengan catatan lokal.");
  }

  const nextStatus = mapProviderStatus(providerStatus);
  // Provider status requests can overlap (manual refresh + webhook). Lock and re-read
  // the row before applying a status to prevent an older pending response overwriting paid.
  const connection = await getPool().getConnection();
  try {
    await connection.beginTransaction();
    const [currentRows] = await connection.execute<(RowDataPacket & {
      status: PaymentState;
      amount: number | string;
      expires_at: string | null;
      provider_status: string | null;
      transaction_id: string | null;
      payment_type: string | null;
    })[]>(
      `SELECT status, amount, expires_at, provider_status, transaction_id, payment_type
       FROM payment_transactions WHERE order_id = ? FOR UPDATE`,
      [orderId],
    );
    const current = currentRows[0];
    if (!current) throw new Error("Transaksi pembayaran tidak ditemukan saat sinkronisasi.");
    if (Math.abs(providerAmount - Number(current.amount)) > 0.001) {
      throw new Error("Nominal transaksi berubah selama sinkronisasi provider.");
    }

    // The provider is authoritative. A local deadline does not prove the remote
    // transaction expired: only a Midtrans `expire` response can advance it to expired.
    const effectiveStatus = nextStatus;
    const canAdvance = isAllowedStatusAdvance(current.status, effectiveStatus);
    const finalStatus = canAdvance ? effectiveStatus : current.status;
    // If a stale provider read is disallowed by the transition rules, keep its metadata
    // as well as the stronger persisted state (e.g. never label a paid row as pending).
    const providerStateIsCurrent = canAdvance || effectiveStatus === current.status;
    await connection.execute(
      `UPDATE payment_transactions
       SET status = ?, provider_status = ?, transaction_id = ?, payment_type = ?,
           paid_at = CASE WHEN ? = 'paid' THEN COALESCE(paid_at, UTC_TIMESTAMP()) ELSE paid_at END,
           last_checked_at = UTC_TIMESTAMP()
       WHERE order_id = ?`,
      [
        finalStatus,
        providerStateIsCurrent ? (providerStatus.transaction_status ?? current.provider_status) : current.provider_status,
        providerStateIsCurrent ? (providerStatus.transaction_id ?? current.transaction_id) : current.transaction_id,
        providerStateIsCurrent ? (providerStatus.payment_type ?? current.payment_type) : current.payment_type,
        finalStatus,
        orderId,
      ],
    );
    await connection.commit();
  } catch (error) {
    try { await connection.rollback(); } catch { /* Preserve the original provider/database error. */ }
    throw error;
  } finally {
    connection.release();
  }

  const refreshed = await findPaymentByOrderId(orderId);
  if (!refreshed) throw new Error("Catatan transaksi hilang setelah sinkronisasi.");
  return refreshed;
}

export function isPaymentTableMissing(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: string }).code;
  return code === "ER_NO_SUCH_TABLE" || code === "ER_BAD_TABLE_ERROR";
}

export function safePaymentView(payment: PaymentRecord) {
  return {
    booking_id: Number(payment.booking_id),
    order_id: payment.order_id,
    amount: Number(payment.amount),
    status: payment.status,
    payment_type: payment.payment_type,
    requested_payment_method: payment.requested_payment_method || "all",
    provider_status: payment.provider_status,
    expires_at: payment.expires_at,
    created_at: payment.created_at,
  };
}
