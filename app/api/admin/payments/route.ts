import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { adminHasPermission, getCurrentAdmin } from "@/lib/admin-auth";
import { getNightCount, getNightlyRate, isPaymentTableMissing } from "@/app/payment/_lib";

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

type PaymentRow = RowDataPacket & {
  payment_id: number | null;
  booking_id: number;
  order_id: string | null;
  amount: number | string | null;
  payment_status: string | null;
  provider_status: string | null;
  requested_payment_method: string | null;
  payment_type: string | null;
  transaction_id: string | null;
  currency?: string | null;
  created_at: string | null;
  updated_at?: string | null;
  paid_at: string | null;
  expires_at: string | null;
  booking_status: string;
  guest_name: string;
  guest_email: string;
  room_name: string;
  room_type: string;
  check_in: string;
  check_out: string;
  booking_created_at: string | null;
};

function shapeTransaction(row: PaymentRow) {
  return {
    row_id: `payment-${Number(row.payment_id)}`,
    payment_id: Number(row.payment_id),
    booking_id: Number(row.booking_id),
    order_id: row.order_id,
    amount: Number(row.amount ?? 0),
    currency: row.currency ?? "IDR",
    status: row.payment_status ?? "unpaid",
    provider_status: row.provider_status,
    requested_payment_method: row.requested_payment_method,
    payment_type: row.payment_type,
    transaction_id: row.transaction_id,
    created_at: row.created_at,
    updated_at: row.updated_at ?? null,
    paid_at: row.paid_at,
    expires_at: row.expires_at,
    booking_status: row.booking_status,
    guest_name: row.guest_name,
    guest_email: row.guest_email,
    room_name: row.room_name,
    room_type: row.room_type,
    check_in: row.check_in,
    check_out: row.check_out,
    is_estimate: false,
  };
}

function shapeUnpaidBooking(row: PaymentRow) {
  const nights = getNightCount(row.check_in, row.check_out);
  const rate = getNightlyRate(row.room_type);
  return {
    row_id: `unpaid-${Number(row.booking_id)}`,
    payment_id: null,
    booking_id: Number(row.booking_id),
    order_id: null,
    amount: rate === null ? 0 : rate * nights,
    currency: "IDR",
    status: "unpaid",
    provider_status: null,
    payment_type: null,
    transaction_id: null,
    created_at: row.booking_created_at,
    updated_at: null,
    paid_at: null,
    expires_at: null,
    booking_status: row.booking_status,
    guest_name: row.guest_name,
    guest_email: row.guest_email,
    room_name: row.room_name,
    room_type: row.room_type,
    check_in: row.check_in,
    check_out: row.check_out,
    is_estimate: true,
  };
}

export async function GET(request: Request) {
  // Route handlers using cookies() must remain request-time in Cache Components builds.
  void request.url;
  try {
    const admin = await getCurrentAdmin();
    if (!admin) return json({ success: false, message: "Silakan masuk sebagai admin." }, 401);
    if (!adminHasPermission(admin, "payments.view")) return json({ success: false, message: "Permission melihat pembayaran tidak mencukupi." }, 403);

    const pool = getPool();
    // List every payment attempt, not only the most recent one, so failed/retried
    // orders remain auditable. IDs 1–50 are fixed experiment fixtures and excluded.
    const [transactionRows] = await pool.query<PaymentRow[]>(
      `SELECT p.id AS payment_id, p.booking_id, p.order_id, p.amount, p.currency,
              p.status AS payment_status, p.provider_status, p.requested_payment_method, p.payment_type, p.transaction_id,
              DATE_FORMAT(p.created_at, '%Y-%m-%dT%H:%i:%s') AS created_at,
              DATE_FORMAT(p.updated_at, '%Y-%m-%dT%H:%i:%s') AS updated_at,
              DATE_FORMAT(p.paid_at, '%Y-%m-%dT%H:%i:%s') AS paid_at,
              DATE_FORMAT(p.expires_at, '%Y-%m-%dT%H:%i:%s') AS expires_at,
              b.status AS booking_status, u.name AS guest_name, u.email AS guest_email,
              r.name AS room_name, r.type AS room_type,
              DATE_FORMAT(b.check_in, '%Y-%m-%d') AS check_in,
              DATE_FORMAT(b.check_out, '%Y-%m-%d') AS check_out,
              DATE_FORMAT(b.created_at, '%Y-%m-%dT%H:%i:%s') AS booking_created_at
       FROM payment_transactions p
       INNER JOIN bookings b ON b.id = p.booking_id
       INNER JOIN users u ON u.id = b.user_id
       INNER JOIN rooms r ON r.id = b.room_id
       WHERE b.id >= 51 AND b.user_id = 1
       ORDER BY p.created_at DESC, p.id DESC LIMIT 1000`,
    );

    // Confirmed bookings with no payment attempt are included as unpaid/awaiting payment.
    // Estimated amounts mirror the booking/invoice rate table and are labelled as estimates.
    const [unpaidRows] = await pool.query<PaymentRow[]>(
      `SELECT NULL AS payment_id, b.id AS booking_id, NULL AS order_id, NULL AS amount, 'IDR' AS currency,
              NULL AS payment_status, NULL AS provider_status, NULL AS requested_payment_method, NULL AS payment_type, NULL AS transaction_id,
              NULL AS created_at, NULL AS updated_at, NULL AS paid_at, NULL AS expires_at,
              b.status AS booking_status, u.name AS guest_name, u.email AS guest_email,
              r.name AS room_name, r.type AS room_type,
              DATE_FORMAT(b.check_in, '%Y-%m-%d') AS check_in,
              DATE_FORMAT(b.check_out, '%Y-%m-%d') AS check_out,
              DATE_FORMAT(b.created_at, '%Y-%m-%dT%H:%i:%s') AS booking_created_at
       FROM bookings b
       INNER JOIN users u ON u.id = b.user_id
       INNER JOIN rooms r ON r.id = b.room_id
       WHERE b.id >= 51 AND b.user_id = 1 AND b.status = 'confirmed'
         AND NOT EXISTS (SELECT 1 FROM payment_transactions p WHERE p.booking_id = b.id)
       ORDER BY b.created_at DESC, b.id DESC LIMIT 500`,
    );

    const transactions = transactionRows.map(shapeTransaction);
    const unpaidBookings = unpaidRows.map(shapeUnpaidBooking);
    const payments = [...transactions, ...unpaidBookings].sort((a, b) => {
      const aDate = Date.parse(a.created_at ?? "") || 0;
      const bDate = Date.parse(b.created_at ?? "") || 0;
      return bDate - aDate || b.booking_id - a.booking_id;
    });
    const count = (status: string) => payments.filter((item) => item.status === status).length;
    const verifiedPaid = payments.filter((item) => item.status === "paid" && ["settlement", "capture"].includes(String(item.provider_status ?? "").toLowerCase()));
    const localSimulation = payments.filter((item) => String(item.provider_status ?? "").startsWith("local_simulation_"));
    const refundStatuses = new Set(["refunded", "partially_refunded"]);
    const exceptionStatuses = new Set(["cancelled", "expired", "failed"]);
    return json({
      success: true,
      payments,
      counts: {
        total: payments.length,
        unpaid: count("unpaid"),
        pending: count("pending"),
        paid: count("paid"),
        verified_paid: verifiedPaid.length,
        verified_paid_amount: verifiedPaid.reduce((sum, item) => sum + item.amount, 0),
        local_simulation: localSimulation.length,
        exceptions: payments.filter((item) => exceptionStatuses.has(item.status)).length,
        refunds: payments.filter((item) => refundStatuses.has(item.status)).length,
      },
      limits: { payment_attempts: 1000, unpaid_bookings: 500 },
      note: "Hanya reservasi pada akun tamu demo yang ditampilkan; booking milik fixture/load-test penelitian dikecualikan. ID reservasi 1–50 tidak ditampilkan. Nilai tanpa transaksi adalah estimasi tarif prototipe.",
    });
  } catch (error) {
    if (isPaymentTableMissing(error)) return json({ success: false, message: "Ledger pembayaran belum tersedia. Jalankan scripts/start-development.sh untuk menyiapkan database." }, 503);
    console.error("GET /api/admin/payments failed:", error);
    return json({ success: false, message: "Data pembayaran belum dapat dimuat. Coba perbarui beberapa saat lagi." }, 500);
  }
}
