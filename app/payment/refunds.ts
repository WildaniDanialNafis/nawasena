import { createHash } from "node:crypto";

export type MidtransRefundItem = Record<string, unknown>;
export type MidtransRefundStatus = { transaction_status?: string; refund_amount?: string | number; refunds?: MidtransRefundItem[] };
export type ParsedRefundEvent = { key: string; amount: number; payload: string };
export type RefundSnapshot = { total: number | null; events: ParsedRefundEvent[] };

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function refundIdentity(item: MidtransRefundItem): string {
  for (const field of ["refund_key", "refund_chargeback_uuid", "refund_chargeback_id"]) {
    const value = item[field];
    if (typeof value === "string" && value.trim()) return `${field}:${value.trim()}`;
    if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return `${field}:${value}`;
  }
  throw new Error("Entri refund Midtrans tidak memiliki refund_key atau ID provider yang stabil.");
}

/** Parse the documented Legacy Core API Get Status refund response. */
export function parseMidtransRefundSnapshot(provider: MidtransRefundStatus, grossAmount: number): RefundSnapshot {
  if (!Number.isSafeInteger(grossAmount) || grossAmount <= 0) throw new Error("Nominal transaksi lokal tidak valid untuk rekonsiliasi refund.");
  const status = (provider.transaction_status ?? "").toLowerCase();
  const hasTotal = provider.refund_amount !== undefined;
  if ((status === "refund" || status === "partial_refund") && !hasTotal) throw new Error("Midtrans tidak menyertakan refund_amount untuk transaksi refund.");
  let total: number | null = null;
  if (hasTotal) {
    total = Number(provider.refund_amount);
    if (!Number.isSafeInteger(total) || total < 0 || total > grossAmount) throw new Error("Nominal refund Midtrans tidak valid atau melebihi nominal transaksi.");
  }
  if (status === "refund" && total !== grossAmount) throw new Error("Status refund penuh Midtrans tidak cocok dengan total nominal refund.");
  if (status === "partial_refund" && (total === null || total <= 0 || total >= grossAmount)) throw new Error("Status refund sebagian Midtrans tidak cocok dengan total nominal refund.");
  if (provider.refunds !== undefined && !Array.isArray(provider.refunds)) throw new Error("Riwayat refund Midtrans memiliki format yang tidak valid.");
  const seen = new Set<string>();
  const events = (provider.refunds ?? []).map((raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Entri riwayat refund Midtrans tidak valid.");
    const item = raw as MidtransRefundItem;
    const identity = refundIdentity(item);
    const key = createHash("sha256").update(identity).digest("hex");
    if (seen.has(key)) throw new Error("Riwayat refund Midtrans memuat identitas refund duplikat.");
    seen.add(key);
    const amount = Number(item.refund_amount);
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > grossAmount) throw new Error("Nominal pada riwayat refund Midtrans tidak valid.");
    return { key, amount, payload: stableJson(item) };
  });
  if (provider.refunds !== undefined) {
    const eventTotal = events.reduce((sum, event) => sum + event.amount, 0);
    if (!Number.isSafeInteger(eventTotal) || total === null || eventTotal !== total) throw new Error("Jumlah refund per event Midtrans tidak cocok dengan refund_amount kumulatif.");
  }
  return { total, events };
}
