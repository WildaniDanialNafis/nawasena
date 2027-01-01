import { createHash, timingSafeEqual } from "node:crypto";
import { d1Batch, d1First } from "@/lib/d1";
import { getRequestD1 } from "@/lib/d1-context";

export type PaymentState =
  | "pending"
  | "paid"
  | "cancelled"
  | "expired"
  | "failed"
  | "refunded"
  | "partially_refunded";

export type PaymentRecord = {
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
  refund_amount?: number | string;
  refunds?: Array<Record<string, unknown>>;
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
  const db = await getRequestD1();
  return d1First<PaymentRecord>(
    db,
    `SELECT id, booking_id, order_id, amount, status, provider_status, requested_payment_method, payment_type,
            transaction_id, snap_token, redirect_url, expires_at, created_at
     FROM payment_transactions WHERE order_id = ? LIMIT 1`,
    [orderId],
  );
}

export async function findLatestPaymentByBookingId(bookingId: number): Promise<PaymentRecord | null> {
  const db = await getRequestD1();
  return d1First<PaymentRecord>(
    db,
    `SELECT id, booking_id, order_id, amount, status, provider_status, requested_payment_method, payment_type,
            transaction_id, snap_token, redirect_url, expires_at, created_at
     FROM payment_transactions WHERE booking_id = ? ORDER BY id DESC LIMIT 1`,
    [bookingId],
  );
}


function stableRefundJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableRefundJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableRefundJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
type RefundSnapshot = { total: number | null; events: Array<{ key: string; amount: number | null; payload: string }> };
function parseRefundSnapshot(provider: MidtransStatusResponse, grossAmount: number): RefundSnapshot {
  const transactionStatus = (provider.transaction_status ?? "").toLowerCase();
  const hasTotal = provider.refund_amount !== undefined;
  if ((transactionStatus === "refund" || transactionStatus === "partial_refund") && !hasTotal) throw new Error("Midtrans tidak menyertakan refund_amount untuk transaksi refund.");
  let total: number | null = null;
  if (hasTotal) {
    total = Number(provider.refund_amount);
    if (!Number.isSafeInteger(total) || total < 0 || total > grossAmount) throw new Error("Nominal refund Midtrans tidak valid atau melebihi nominal transaksi.");
  }
  if (transactionStatus === "refund" && total !== grossAmount) throw new Error("Status refund penuh Midtrans tidak cocok dengan total nominal refund.");
  if (transactionStatus === "partial_refund" && (total === null || total <= 0 || total >= grossAmount)) throw new Error("Status refund sebagian Midtrans tidak cocok dengan total nominal refund.");
  if (provider.refunds !== undefined && !Array.isArray(provider.refunds)) throw new Error("Riwayat refund Midtrans memiliki format yang tidak valid.");
  const events = (provider.refunds ?? []).map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("Entri riwayat refund Midtrans tidak valid.");
    const payload = stableRefundJson(item);
    const rawAmount = (item as Record<string, unknown>).amount;
    let amount: number | null = null;
    if (rawAmount !== undefined) {
      amount = Number(rawAmount);
      if (!Number.isSafeInteger(amount) || amount <= 0 || amount > grossAmount) throw new Error("Nominal pada riwayat refund Midtrans tidak valid.");
    }
    return { key: createHash("sha256").update(payload).digest("hex"), amount, payload };
  });
  return { total, events };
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
  const refundSnapshot = parseRefundSnapshot(providerStatus, providerAmount);
  // Provider status is authoritative: a local deadline never expires a transaction.
  // Only a Midtrans "expire" response maps to expired in mapProviderStatus().
  // D1 has no interactive row locks. Guard each transition in the UPDATE itself
  // so concurrent or stale provider reads cannot overwrite a stronger stored state.
  const db = await getRequestD1();
  const allowedTransition = `(status = ? OR
    (status <> 'refunded'
      AND (status <> 'paid' OR ? IN ('refunded', 'partially_refunded'))
      AND (status <> 'partially_refunded' OR ? = 'refunded')
      AND (? <> 'pending' OR status NOT IN ('cancelled', 'expired', 'failed'))))`;
  const checkedAt = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
  const transitionBindings = () => [nextStatus, nextStatus, nextStatus, nextStatus];

  const eventStatements = refundSnapshot.events.map((event) => db.prepare(
    `INSERT OR IGNORE INTO payment_refund_events
       (payment_id, provider_refund_key, amount, payload_json)
     SELECT id, ?, ?, ? FROM payment_transactions WHERE order_id = ?`,
  ).bind(event.key, event.amount, event.payload, orderId));
  const paymentUpdate = db.prepare(
    `UPDATE payment_transactions
     SET status = CASE WHEN ${allowedTransition} THEN ? ELSE status END,
         provider_status = CASE WHEN ${allowedTransition} THEN COALESCE(?, provider_status) ELSE provider_status END,
         transaction_id = CASE WHEN ${allowedTransition} THEN COALESCE(?, transaction_id) ELSE transaction_id END,
         payment_type = CASE WHEN ${allowedTransition} THEN COALESCE(?, payment_type) ELSE payment_type END,
         paid_at = CASE
           WHEN status = 'paid' OR (${allowedTransition} AND ? = 'paid')
           THEN COALESCE(paid_at, ${checkedAt})
           ELSE paid_at
         END,
         refund_amount = CASE WHEN ? IS NULL THEN refund_amount WHEN refund_amount IS NULL OR refund_amount <= ? THEN ? ELSE refund_amount END,
         refund_checked_at = CASE WHEN ? IS NULL THEN refund_checked_at ELSE ${checkedAt} END,
         last_checked_at = ${checkedAt},
         updated_at = ${checkedAt}
     WHERE order_id = ? AND ABS(amount - ?) <= 0.001`).bind(
    ...[
      ...transitionBindings(), nextStatus,
      ...transitionBindings(), providerStatus.transaction_status ?? null,
      ...transitionBindings(), providerStatus.transaction_id ?? null,
      ...transitionBindings(), providerStatus.payment_type ?? null,
      ...transitionBindings(), nextStatus,
      refundSnapshot.total, refundSnapshot.total, refundSnapshot.total, refundSnapshot.total,
      orderId, providerAmount,
    ],
  );
  await d1Batch(db, [...eventStatements, paymentUpdate]);

  const refreshed = await findPaymentByOrderId(orderId);
  if (!refreshed) throw new Error("Catatan transaksi hilang setelah sinkronisasi.");
  if (Math.abs(providerAmount - Number(refreshed.amount)) > 0.001) {
    throw new Error("Nominal transaksi berubah selama sinkronisasi provider.");
  }
  return refreshed;
}

export function isPaymentTableMissing(error: unknown): boolean {
  const candidate = error && typeof error === "object"
    ? error as { code?: string; message?: string }
    : {};
  const message = typeof candidate.message === "string" ? candidate.message : String(error ?? "");
  return candidate.code === "ER_NO_SUCH_TABLE"
    || candidate.code === "ER_BAD_TABLE_ERROR"
    || /no such table: *payment_transactions|payment_transactions.*(not found|does not exist)/i.test(message);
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
