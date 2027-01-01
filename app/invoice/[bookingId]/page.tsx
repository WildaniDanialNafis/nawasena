"use client";

import { readApiResponse } from "@/lib/client-api-response";
import { use, useEffect, useState } from "react";
import Link from "next/link";
import { BrandMark, Icon } from "../../components/site-brand";
import { InvoiceSkeleton } from "../../components/ui-skeleton";

type Invoice = {
  invoice_number: string;
  booking_id: number;
  booking_status: string;
  guest_name: string;
  guest_email: string;
  room_name: string;
  room_type: string;
  capacity: number;
  check_in: string;
  check_out: string;
  nights: number;
  nightly_rate: number;
  subtotal: number;
  total: number;
  created_at: string | null;
  document_type: "receipt" | "bill" | "refund-record";
  is_paid: boolean;
  is_refund: boolean;
  environment_notice: string;
  payment: null | {
    order_id: string;
    status: string;
    payment_type: string | null;
    requested_payment_method: string | null;
    provider_status: string | null;
    transaction_id: string | null;
    created_at: string | null;
    paid_at: string | null;
    expires_at: string | null;
  };
};

const currency = (amount: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(amount);
const date = (value: string | null | undefined) => value ? new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${value.slice(0, 10)}T00:00:00.000Z`)) : "—";
const dateTime = (value: string | null | undefined) => value ? new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }).format(new Date(`${value.replace(" ", "T")}Z`)) : "—";
const paymentLabel = (status: string | undefined, providerStatus: string | null | undefined) => {
  if (providerStatus === "local_simulation_paid") return "Lunas · simulasi lokal";
  if (providerStatus === "local_simulation_pending") return "Menunggu · simulasi lokal";
  if (providerStatus === "local_simulation_failed") return "Gagal · simulasi lokal";
  if (providerStatus === "local_simulation_cancelled") return "Dibatalkan · simulasi lokal";
  switch (status) {
    case "paid": return providerStatus?.startsWith("local_simulation_") ? "Lunas · simulasi lokal" : providerStatus ? "Lunas · terverifikasi" : "Lunas · belum diverifikasi";
    case "pending": return "Menunggu pembayaran";
    case "cancelled": return "Transaksi dibatalkan";
    case "expired": return "Kedaluwarsa";
    case "failed": return "Pembayaran gagal";
    case "refunded": return "Dana dikembalikan";
    case "partially_refunded": return "Pengembalian sebagian";
    default: return "Belum ada transaksi";
  }
};

export default function InvoicePage({ params }: { params: Promise<{ bookingId: string }> }) {
  const { bookingId } = use(params);
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [viewer, setViewer] = useState<"guest" | "admin">("guest");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/invoices/${encodeURIComponent(bookingId)}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const result = await readApiResponse(response);
        if (response.status === 401) {
          window.location.replace(`/login?next=${encodeURIComponent(`/invoice/${bookingId}`)}`);
          return;
        }
        if (!response.ok || !result.success || !result.invoice) throw new Error(result.message || "Invoice belum dapat dimuat.");
        setInvoice(result.invoice as Invoice);
        setViewer(result.viewer === "admin" ? "admin" : "guest");
      })
      .catch((cause: unknown) => {
        if (cause instanceof Error && cause.name === "AbortError") return;
        setError(cause instanceof Error ? cause.message : "Invoice belum dapat dimuat.");
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [bookingId, retry]);

  useEffect(() => {
    if (invoice) document.title = `${invoice.invoice_number} · Nawasena Stay`;
  }, [invoice]);

  return (
    <main className="invoice-page">
      <div className="invoice-toolbar no-print">
        <Link href={viewer === "admin" ? "/admin/reservasi" : "/reservasi"} className="back-link"><Icon name="arrow" size={16} /> Kembali</Link>
        {invoice && <button type="button" className="button button-primary" onClick={() => window.print()}><Icon name="arrow" size={16} /> Cetak / Simpan PDF</button>}
      </div>
      {loading ? <div className="invoice-loading-region" role="status" aria-live="polite"><InvoiceSkeleton /></div> : error || !invoice ? (
        <div className="invoice-state invoice-state-error" role="alert"><strong>Dokumen belum tersedia.</strong><span>{error || "Invoice tidak ditemukan."}</span><div className="invoice-state-actions no-print"><button className="button button-primary" type="button" onClick={() => { setLoading(true); setError(""); setRetry((value) => value + 1); }}>Coba lagi</button><Link className="button button-outline" href={viewer === "admin" ? "/admin/reservasi" : "/reservasi"}>Kembali</Link></div></div>
      ) : (
        <article className="invoice-document">
          <header className="invoice-document-head">
            <div className="invoice-brand"><BrandMark /><div><strong>nawasena</strong><span>STAY · SURABAYA</span></div></div>
            <div className="invoice-head-meta"><span className={`invoice-type ${invoice.is_paid ? "is-paid" : "is-unpaid"}`}>{invoice.is_paid ? "BUKTI PEMBAYARAN" : invoice.is_refund ? "CATATAN PENGEMBALIAN DANA" : "RINCIAN TAGIHAN"}</span><strong>{invoice.invoice_number}</strong><small>Reservasi #{String(invoice.booking_id).padStart(4, "0")}</small></div>
          </header>
          <div className="invoice-title-block"><p className="section-kicker">DOKUMEN RESERVASI</p><h1>{invoice.is_refund ? "Invoice & catatan pengembalian dana" : invoice.is_paid ? "Invoice & bukti pembayaran" : "Invoice sementara"}</h1><p>{invoice.is_refund ? "Status transaksi menunjukkan pengembalian dana penuh atau sebagian. Nominal refund perlu merujuk pada detail transaksi provider." : invoice.is_paid ? "Pembayaran tercatat pada sistem. Simpan dokumen ini untuk referensi reservasi." : "Dokumen ini merupakan rincian tagihan; status lunas hanya diberikan setelah pembayaran terverifikasi di Midtrans Sandbox."}</p></div>
          <div className="invoice-parties">
            <section><span>DITERBITKAN OLEH</span><strong>Nawasena Stay</strong><p>Penginapan · Surabaya, Jawa Timur</p><p>Dokumen digital prototipe skripsi</p></section>
            <section><span>DITAGIHKAN KEPADA</span><strong>{invoice.guest_name}</strong><p>{invoice.guest_email}</p><p>Reservasi dibuat: {dateTime(invoice.created_at)}</p></section>
          </div>
          <section className="invoice-stay-summary" aria-label="Ringkasan menginap">
            <div><span>Kamar</span><strong>{invoice.room_name} · {invoice.room_type}</strong></div>
            <div><span>Check-in</span><strong>{date(invoice.check_in)}</strong></div>
            <div><span>Check-out</span><strong>{date(invoice.check_out)}</strong></div>
            <div><span>Durasi</span><strong>{invoice.nights} malam · maks. {invoice.capacity} tamu</strong></div>
          </section>
          <div className="invoice-line-table-wrap"><table className="invoice-line-table"><thead><tr><th>Deskripsi</th><th>Tarif</th><th>Malam</th><th className="align-right">Jumlah</th></tr></thead><tbody><tr><td><strong>Akomodasi {invoice.room_type}</strong><small>{invoice.room_name} · #{invoice.booking_id}</small></td><td>{currency(invoice.nightly_rate)}</td><td>{invoice.nights}</td><td className="align-right">{currency(invoice.total)}</td></tr></tbody></table></div>
          <section className="invoice-total-area"><div className="invoice-total-breakdown"><div><span>Subtotal akomodasi</span><strong>{currency(invoice.subtotal)}</strong></div><div><span>Biaya tambahan</span><strong>{currency(0)}</strong></div><div className="invoice-grand-total"><span>Total tagihan</span><strong>{currency(invoice.total)}</strong></div></div><div className={`invoice-payment-status ${invoice.is_paid ? "is-paid" : invoice.is_refund ? "is-refund" : "is-unpaid"}`}><span>Status pembayaran</span><strong>{paymentLabel(invoice.payment?.status, invoice.payment?.provider_status)}</strong>{invoice.payment?.paid_at && <small>Dikonfirmasi: {dateTime(invoice.payment.paid_at)}</small>}</div></section>
          {invoice.payment && <section className="invoice-payment-detail"><h2>Referensi pembayaran</h2><dl><div><dt>Order ID</dt><dd>{invoice.payment.order_id}</dd></div><div><dt>Metode pembayaran</dt><dd>{invoice.payment.payment_type?.replaceAll("_", " ") || (invoice.payment.requested_payment_method && invoice.payment.requested_payment_method !== "all" ? invoice.payment.requested_payment_method.replaceAll("_", " ") : "Ditentukan saat checkout")}</dd></div>{invoice.payment.transaction_id && <div><dt>ID transaksi</dt><dd>{invoice.payment.transaction_id}</dd></div>}<div><dt>Transaksi dibuat</dt><dd>{dateTime(invoice.payment.created_at)}</dd></div>{invoice.payment.expires_at && invoice.payment.status === "pending" && <div><dt>Batas waktu</dt><dd>{dateTime(invoice.payment.expires_at)}</dd></div>}</dl></section>}
          <div className="invoice-important-note"><strong>Informasi pembayaran</strong><p>{invoice.environment_notice} {invoice.payment?.provider_status?.startsWith("local_simulation_") ? "Status ini berasal dari simulasi lokal, bukan konfirmasi Midtrans." : ""}</p>{!invoice.is_paid && !invoice.is_refund && <p>Dokumen ini bukan bukti pembayaran lunas. Untuk menyelesaikan pembayaran, lanjutkan melalui halaman riwayat reservasi.</p>}{invoice.is_refund && <p>Catatan refund ini tidak menyatakan nominal dana yang dikembalikan. Gunakan detail transaksi Midtrans untuk nominal dan referensi pengembalian dana.</p>}</div>
          <footer className="invoice-document-footer"><span>Terima kasih telah memilih Nawasena Stay.</span><span>{invoice.invoice_number} · Dokumen digital</span></footer>
        </article>
      )}
    </main>
  );
}
