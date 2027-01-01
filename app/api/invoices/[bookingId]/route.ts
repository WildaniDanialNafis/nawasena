import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2/promise";
import { getPool } from "@/lib/db";
import { adminHasPermission, getCurrentAdmin } from "@/lib/admin-auth";
import { getDevelopmentPaymentMode, getNightCount, getNightlyRate, isPaymentTableMissing, syncPaymentWithMidtrans } from "@/app/payment/_lib";

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

type InvoiceRow = RowDataPacket & {
  id: number;
  user_id: number;
  guest_name: string;
  guest_email: string;
  room_id: number;
  room_name: string;
  room_type: string;
  capacity: number;
  check_in: string;
  check_out: string;
  booking_status: string;
  booking_created_at: string | null;
  order_id: string | null;
  amount: number | string | null;
  payment_status: string | null;
  payment_type: string | null;
  requested_payment_method: string | null;
  provider_status: string | null;
  transaction_id: string | null;
  payment_created_at: string | null;
  paid_at: string | null;
  expires_at: string | null;
};

async function readInvoiceRow(bookingId: number): Promise<InvoiceRow | null> {
  const [rows] = await getPool().execute<InvoiceRow[]>(
    `SELECT b.id, b.user_id, u.name AS guest_name, u.email AS guest_email,
            b.room_id, r.name AS room_name, r.type AS room_type, r.capacity,
            DATE_FORMAT(b.check_in, '%Y-%m-%d') AS check_in,
            DATE_FORMAT(b.check_out, '%Y-%m-%d') AS check_out,
            b.status AS booking_status,
            DATE_FORMAT(b.created_at, '%Y-%m-%dT%H:%i:%s') AS booking_created_at,
            p.order_id, p.amount, p.status AS payment_status, p.payment_type, p.requested_payment_method,
            p.provider_status, p.transaction_id,
            DATE_FORMAT(p.created_at, '%Y-%m-%dT%H:%i:%s') AS payment_created_at,
            DATE_FORMAT(p.paid_at, '%Y-%m-%dT%H:%i:%s') AS paid_at,
            DATE_FORMAT(p.expires_at, '%Y-%m-%dT%H:%i:%s') AS expires_at
     FROM bookings b
     INNER JOIN users u ON u.id = b.user_id
     INNER JOIN rooms r ON r.id = b.room_id
     LEFT JOIN (
       SELECT pt.* FROM payment_transactions pt
       INNER JOIN (SELECT booking_id, MAX(id) AS latest_id FROM payment_transactions GROUP BY booking_id) latest
         ON latest.latest_id = pt.id
     ) p ON p.booking_id = b.id
     WHERE b.id = ? LIMIT 1`,
    [bookingId],
  );
  return rows[0] ?? null;
}

export async function GET(_request: Request, context: { params: Promise<{ bookingId: string }> }) {
  const { bookingId: bookingIdRaw } = await context.params;
  const bookingId = Number(bookingIdRaw);
  if (!Number.isSafeInteger(bookingId) || bookingId < 1) return json({ success: false, message: "Nomor reservasi tidak valid." }, 400);

  let adminAccess = false;
  try {
    const admin = await getCurrentAdmin();
    if (admin) {
      if (!adminHasPermission(admin, "reservations.view") && !adminHasPermission(admin, "payments.view")) return json({ success: false, message: "Izin melihat invoice tidak mencukupi." }, 403);
      adminAccess = true;
    }

    let row = await readInvoiceRow(bookingId);
    if (!row || (!adminAccess && !(Number(row.user_id) === 1 && Number(row.id) >= 51))) {
      return json({ success: false, message: "Invoice atau reservasi tidak ditemukan." }, 404);
    }

    // Reconcile every external state that can still change (pending, paid, or partial
    // refund) with the provider. This lets invoice refresh recover a missed webhook.
    // The invoice remains readable if the provider API is temporarily unavailable.
    const localSimulation = String(row.provider_status ?? "").startsWith("local_simulation_");
    const knownLocalCreationFailure = ["creation_failed", "creation_not_found"].includes(String(row.provider_status ?? ""));
    if (row.order_id && !localSimulation && !knownLocalCreationFailure) {
      try {
        await syncPaymentWithMidtrans(row.order_id);
        row = (await readInvoiceRow(bookingId)) ?? row;
      } catch (error) {
        console.warn("Invoice payment status sync skipped:", error instanceof Error ? error.message : "provider unavailable");
      }
    }

    const nights = getNightCount(row.check_in, row.check_out);
    const nightlyRate = getNightlyRate(row.room_type);
    if (!nights || nightlyRate === null) return json({ success: false, message: "Tarif invoice untuk reservasi ini belum tersedia." }, 422);
    const amount = row.amount == null ? nightlyRate * nights : Number(row.amount);
    const isLocalSimulation = String(row.provider_status ?? "").startsWith("local_simulation_");
    const confirmedProviderStatuses = new Set(["settlement", "capture"]);
    const isPaid = row.payment_status === "paid" && confirmedProviderStatuses.has(String(row.provider_status ?? "").toLowerCase()) && !isLocalSimulation;
    const isRefund = row.payment_status === "refunded" || row.payment_status === "partially_refunded";
    let paymentEnvironment: "sandbox" | "local-simulation" = row.order_id && row.provider_status && !isLocalSimulation ? "sandbox" : "local-simulation";
    if (paymentEnvironment !== "sandbox") {
      try { paymentEnvironment = getDevelopmentPaymentMode(); } catch { /* Fail closed to a clearly labelled local simulation notice. */ }
    }
    const environmentNotice = paymentEnvironment === "sandbox"
      ? "Prototipe skripsi · Midtrans Sandbox. Transaksi uji tidak menimbulkan tagihan nyata."
      : "Prototipe skripsi · simulasi pembayaran lokal. Tidak ada permintaan transaksi ke Midtrans dan tidak ada dana yang berpindah.";
    return json({
      success: true,
      viewer: adminAccess ? "admin" : "guest",
      invoice: {
        invoice_number: `NWS-INV-${String(row.id).padStart(6, "0")}`,
        booking_id: Number(row.id),
        booking_status: row.booking_status,
        guest_name: row.guest_name,
        guest_email: row.guest_email,
        room_id: Number(row.room_id),
        room_name: row.room_name,
        room_type: row.room_type,
        capacity: Number(row.capacity),
        check_in: row.check_in,
        check_out: row.check_out,
        nights,
        nightly_rate: nightlyRate,
        subtotal: amount,
        total: amount,
        created_at: row.booking_created_at,
        payment_environment: paymentEnvironment,
        payment: row.order_id ? {
          order_id: row.order_id,
          status: row.payment_status ?? "pending",
          payment_type: row.payment_type,
          requested_payment_method: row.requested_payment_method ?? "all",
          provider_status: row.provider_status,
          transaction_id: row.transaction_id,
          created_at: row.payment_created_at,
          paid_at: row.paid_at,
          expires_at: row.expires_at,
        } : null,
        document_type: isPaid ? "receipt" : isRefund ? "refund-record" : "bill",
        is_paid: isPaid,
        is_refund: isRefund,
        environment_notice: environmentNotice,
      },
    });
  } catch (error) {
    if (isPaymentTableMissing(error)) return json({ success: false, message: "Ledger pembayaran belum disiapkan. Jalankan scripts/start-development.sh untuk memigrasikan skema." }, 503);
    console.error("GET /api/invoices/[bookingId] failed:", error);
    return json({ success: false, message: "Invoice belum dapat dimuat. Coba muat ulang beberapa saat lagi." }, 500);
  }
}
