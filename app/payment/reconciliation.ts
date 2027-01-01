import { d1Batch, d1First, type D1Database } from "@/lib/d1";
import { parseMidtransRefundSnapshot } from "./refunds";
import type { MidtransStatusResponse, PaymentRecord } from "./_lib";

/** Persist a Get Status response through the production D1 path; network access stays outside. */
export async function reconcileMidtransPayment(
  db: D1Database,
  orderId: string,
  local: PaymentRecord,
  providerStatus: MidtransStatusResponse,
  merchantId: string,
): Promise<PaymentRecord> {
  if (providerStatus.order_id !== orderId) throw new Error("Order ID dari Midtrans tidak cocok.");
  if (providerStatus.merchant_id && providerStatus.merchant_id !== merchantId) {
    throw new Error("Merchant ID transaksi tidak cocok dengan konfigurasi Midtrans.");
  }
  const providerAmount = Number(providerStatus.gross_amount);
  if (!Number.isFinite(providerAmount) || Math.abs(providerAmount - Number(local.amount)) > 0.001) {
    throw new Error("Nominal transaksi dari Midtrans tidak cocok dengan catatan lokal.");
  }

  const nextStatus = mapProviderStatus(providerStatus);
  const refundSnapshot = parseMidtransRefundSnapshot(providerStatus, providerAmount);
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
         refund_checked_at = CASE WHEN ? IS NULL OR (refund_amount IS NOT NULL AND refund_amount > ?) THEN refund_checked_at ELSE ${checkedAt} END,
         last_checked_at = ${checkedAt},
         updated_at = ${checkedAt}
     WHERE order_id = ? AND ABS(amount - ?) <= 0.001`).bind(
    ...[
      ...transitionBindings(), nextStatus,
      ...transitionBindings(), providerStatus.transaction_status ?? null,
      ...transitionBindings(), providerStatus.transaction_id ?? null,
      ...transitionBindings(), providerStatus.payment_type ?? null,
      ...transitionBindings(), nextStatus,
      refundSnapshot.total, refundSnapshot.total, refundSnapshot.total, refundSnapshot.total, refundSnapshot.total,
      orderId, providerAmount,
    ],
  );
  await d1Batch(db, [...eventStatements, paymentUpdate]);

  const refreshed = await d1First<PaymentRecord>(db,
    `SELECT id, booking_id, order_id, amount, status, provider_status, requested_payment_method, payment_type,
            transaction_id, snap_token, redirect_url, expires_at, created_at
     FROM payment_transactions WHERE order_id = ? LIMIT 1`, [orderId]);
  if (!refreshed) throw new Error("Catatan transaksi hilang setelah sinkronisasi.");
  if (Math.abs(providerAmount - Number(refreshed.amount)) > 0.001) {
    throw new Error("Nominal transaksi berubah selama sinkronisasi provider.");
  }
  return refreshed;
}

function mapProviderStatus(status: MidtransStatusResponse): PaymentRecord["status"] {
  const transactionStatus = (status.transaction_status ?? "").trim().toLowerCase();
  const fraudStatus = (status.fraud_status ?? "").trim().toLowerCase();
  if (transactionStatus === "settlement") return "paid";
  if (transactionStatus === "capture") {
    if (fraudStatus === "accept") return "paid";
    if (fraudStatus === "challenge") return "pending";
    if (fraudStatus === "deny") return "failed";
    throw new Error("Status fraud Midtrans tidak didukung untuk transaksi capture.");
  }
  if (transactionStatus === "pending" || transactionStatus === "authorize") return "pending";
  if (transactionStatus === "cancel") return "cancelled";
  if (transactionStatus === "expire") return "expired";
  if (transactionStatus === "deny" || transactionStatus === "failure") return "failed";
  if (transactionStatus === "refund") return "refunded";
  if (transactionStatus === "partial_refund") return "partially_refunded";
  throw new Error(`Status transaksi Midtrans tidak didukung: ${transactionStatus || "(kosong)"}.`);
}
