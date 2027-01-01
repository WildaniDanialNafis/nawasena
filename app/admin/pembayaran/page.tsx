"use client";

import { readApiResponse } from "@/lib/client-api-response";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Icon } from "../../components/site-brand";
import { StatusBadge, type StatusTone } from "../../components/ui-primitives";
import DataTable, { type DataTableColumn, type DataTableFilter } from "../data-table";

type PaymentStatus = "unpaid" | "pending" | "paid" | "cancelled" | "expired" | "failed" | "refunded" | "partially_refunded";
type PaymentRow = {
  row_id: string;
  payment_id: number | null;
  booking_id: number;
  order_id: string | null;
  amount: number;
  refunded_amount: number | null;
  net_amount: number | null;
  refund_checked_at: string | null;
  currency: string;
  status: PaymentStatus;
  provider_status: string | null;
  requested_payment_method: string | null;
  payment_type: string | null;
  transaction_id: string | null;
  created_at: string | null;
  updated_at: string | null;
  paid_at: string | null;
  expires_at: string | null;
  booking_status: string;
  guest_name: string;
  guest_email: string;
  room_name: string;
  room_type: string;
  check_in: string;
  check_out: string;
  is_estimate: boolean;
};
type PaymentCounts = { total: number; unpaid: number; pending: number; paid: number; verified_paid: number; verified_paid_amount: number; local_simulation: number; exceptions: number; refunds: number };

const STATUS_LABELS: Record<PaymentStatus, string> = {
  unpaid: "Belum ada transaksi",
  pending: "Menunggu pembayaran",
  paid: "Lunas",
  cancelled: "Dibatalkan",
  expired: "Kedaluwarsa",
  failed: "Gagal",
  refunded: "Dana dikembalikan",
  partially_refunded: "Pengembalian sebagian",
};
const STATUS_OPTIONS = Object.entries(STATUS_LABELS).map(([value, label]) => ({ value, label }));
const currency = (value: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(value);
const dateTime = (value: string | null) => value ? new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }).format(new Date(`${value.replace(" ", "T")}Z`)) : "—";
const date = (value: string) => new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`));
const humanize = (value: string | null) => value ? value.replaceAll("_", " ").replaceAll("local simulation", "simulasi lokal") : "Belum dipilih";

function statusLabel(row: PaymentRow) {
  if (row.provider_status === "local_simulation_paid") return "Lunas · simulasi lokal";
  if (row.provider_status === "local_simulation_pending") return "Menunggu · simulasi lokal";
  if (row.provider_status === "local_simulation_failed") return "Gagal · simulasi lokal";
  if (row.provider_status === "local_simulation_cancelled") return "Dibatalkan · simulasi lokal";
  if (row.status === "paid") return ["settlement", "capture"].includes(String(row.provider_status ?? "").toLowerCase()) ? "Lunas · terverifikasi" : "Lunas · perlu verifikasi";
  return STATUS_LABELS[row.status] ?? row.status;
}

function statusTone(row: PaymentRow): StatusTone {
  if (row.provider_status?.startsWith("local_simulation_")) return "neutral";
  if (row.status === "paid") return ["settlement", "capture"].includes(String(row.provider_status ?? "").toLowerCase()) ? "success" : "info";
  if (row.status === "pending" || row.status === "unpaid") return "warning";
  if (row.status === "refunded" || row.status === "partially_refunded") return "info";
  return "danger";
}

export default function AdminPaymentsPage() {
  const [rows, setRows] = useState<PaymentRow[]>([]);
  const [counts, setCounts] = useState<PaymentCounts>({ total: 0, unpaid: 0, pending: 0, paid: 0, verified_paid: 0, verified_paid_amount: 0, local_simulation: 0, exceptions: 0, refunds: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [lastLoaded, setLastLoaded] = useState("");
  const [syncingOrderId, setSyncingOrderId] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/admin/payments", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const result = await readApiResponse(response);
        if (response.status === 401) { window.location.replace("/login?next=%2Fadmin%2Fpembayaran"); return; }
        if (response.status === 403) { window.location.replace("/admin"); return; }
        if (!response.ok || !result.success || !Array.isArray(result.payments)) throw new Error(result.message || "Daftar pembayaran belum dapat dimuat.");
        if (controller.signal.aborted) return;
        setRows(result.payments as PaymentRow[]);
        setCounts(result.counts as PaymentCounts);
        setLastLoaded(new Date().toISOString());
      })
      .catch((cause: unknown) => { if (!(cause instanceof Error && cause.name === "AbortError")) setError(cause instanceof Error ? cause.message : "Daftar pembayaran belum dapat dimuat."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [retry]);

  async function reconcileProviderStatus(orderId: string) {
    if (syncingOrderId) return;
    setSyncingOrderId(orderId);
    setSyncNotice("");
    try {
      const response = await fetch(`/payment?order_id=${encodeURIComponent(orderId)}`, { cache: "no-store" });
      const result = await readApiResponse(response) as {
        success?: boolean;
        message?: string;
        payment?: { status?: string; provider_status?: string | null };
        status_sync?: "checked" | "unavailable" | "local" | "not_required";
      };
      if (!response.ok || !result.success || !result.payment) {
        throw new Error(result.message || "Status provider belum dapat diperiksa.");
      }
      if (result.status_sync === "unavailable") {
        setSyncNotice("Midtrans belum bisa dihubungi. Status terakhir yang tersimpan tetap ditampilkan; coba periksa kembali nanti.");
      } else if (result.status_sync === "checked") {
        setSyncNotice(`Status provider berhasil diperiksa: ${result.payment.status ?? "tidak diketahui"}. Tabel sedang diperbarui.`);
      } else {
        setSyncNotice("Transaksi ini tidak memerlukan pemeriksaan provider eksternal.");
      }
      setLoading(true);
      setRetry((value) => value + 1);
    } catch (cause) {
      setSyncNotice(cause instanceof Error ? cause.message : "Status provider belum dapat diperiksa.");
    } finally {
      setSyncingOrderId(null);
    }
  }

  const filters = useMemo<DataTableFilter<PaymentRow>[]>(() => [{
    key: "status", label: "Status pembayaran", options: STATUS_OPTIONS,
    getValue: (row) => row.status,
  }, {
    key: "booking", label: "Status reservasi", options: [{ value: "confirmed", label: "Dikonfirmasi" }, { value: "cancelled", label: "Dibatalkan" }],
    getValue: (row) => row.booking_status,
  }], []);

  const columns = useMemo<DataTableColumn<PaymentRow>[]>(() => [
    { key: "order_id", label: "Transaksi / Order ID", render: (row) => <div className="payment-order-cell"><strong>{row.order_id ?? "Belum ada transaksi"}</strong><small>{row.payment_id ? `ID transaksi #${row.payment_id}` : `Reservasi #${row.booking_id}`}</small></div>, sortValue: (row) => row.order_id ?? `unpaid-${row.booking_id}`, exportValue: (row) => row.order_id ?? "Belum ada transaksi" },
    { key: "booking_id", label: "Tamu & reservasi", render: (row) => <div className="payment-guest-cell"><strong>{row.guest_name}</strong><small>{row.guest_email}</small><small>#{String(row.booking_id).padStart(4, "0")} · {row.room_name} ({row.room_type})</small></div>, sortValue: (row) => row.booking_id, exportValue: (row) => `#${row.booking_id} · ${row.guest_name} · ${row.guest_email}` },
    { key: "stay_dates", label: "Periode menginap", render: (row) => <div className="payment-stay-cell"><strong>{date(row.check_in)}</strong><small>Sampai {date(row.check_out)}</small></div>, sortValue: (row) => row.check_in, exportValue: (row) => `${row.check_in} – ${row.check_out}` },
    { key: "amount", label: "Nominal", render: (row) => <div className="payment-amount-cell"><strong>{currency(row.amount)}</strong>{row.is_estimate && <small>Estimasi tagihan</small>}</div>, sortValue: (row) => row.amount, exportValue: (row) => row.amount },
    { key: "refunded_amount", label: "Dana dikembalikan", render: (row) => <div className="payment-amount-cell"><strong>{row.refunded_amount === null ? "Belum direkonsiliasi" : currency(row.refunded_amount)}</strong><small>{row.refund_checked_at ? `Provider diperiksa ${dateTime(row.refund_checked_at)}` : "Belum ada bukti refund provider"}</small></div>, sortValue: (row) => row.refunded_amount ?? -1, exportValue: (row) => row.refunded_amount ?? "belum direkonsiliasi" },
    { key: "net_amount", label: "Nominal bersih", render: (row) => <strong>{row.net_amount === null ? "Belum diketahui" : currency(row.net_amount)}</strong>, sortValue: (row) => row.net_amount ?? -1, exportValue: (row) => row.net_amount ?? "belum diketahui" },
    { key: "status", label: "Status pembayaran", render: (row) => <div className="payment-status-cell"><StatusBadge tone={statusTone(row)} className="payment-status-pill">{statusLabel(row)}</StatusBadge>{row.provider_status && !row.provider_status.startsWith("local_simulation_") && <small>{humanize(row.provider_status)}</small>}</div>, sortValue: (row) => row.status, exportValue: (row) => `${row.status}${row.provider_status ? ` / ${row.provider_status}` : ""}` },
    { key: "payment_type", label: "Metode", render: (row) => <div className="payment-guest-cell"><strong>{row.provider_status?.startsWith("local_simulation_") ? "Simulasi lokal" : row.payment_type ? humanize(row.payment_type) : row.requested_payment_method && row.requested_payment_method !== "all" ? humanize(row.requested_payment_method) : "Semua metode"}</strong>{row.payment_type && row.requested_payment_method && row.requested_payment_method !== "all" && <small>Pilihan awal: {humanize(row.requested_payment_method)}</small>}</div>, sortValue: (row) => row.payment_type ?? row.requested_payment_method ?? "", exportValue: (row) => row.payment_type ?? (row.provider_status?.startsWith("local_simulation_") ? "simulasi lokal" : row.requested_payment_method ?? "all") },
    { key: "created_at", label: "Dibuat", render: (row) => dateTime(row.created_at), sortValue: (row) => row.created_at ?? "", exportValue: (row) => row.created_at ?? "—" },
    { key: "paid_at", label: "Dibayar", render: (row) => dateTime(row.paid_at), sortValue: (row) => row.paid_at ?? "", exportValue: (row) => row.paid_at ?? "—", hiddenByDefault: true },
    { key: "expires_at", label: "Kedaluwarsa", render: (row) => dateTime(row.expires_at), sortValue: (row) => row.expires_at ?? "", exportValue: (row) => row.expires_at ?? "—", hiddenByDefault: true },
    { key: "provider_status", label: "Status provider", render: (row) => <span>{humanize(row.provider_status)}</span>, sortValue: (row) => row.provider_status ?? "", exportValue: (row) => row.provider_status ?? "—", hiddenByDefault: true },
    { key: "transaction_id", label: "ID provider", render: (row) => <span>{row.transaction_id ?? "—"}</span>, sortValue: (row) => row.transaction_id ?? "", exportValue: (row) => row.transaction_id ?? "—", hiddenByDefault: true },
  ], []);

  const verifiedPaidAmount = currency(counts.verified_paid_amount);
  const verifiedPaidStats = `${counts.verified_paid} transaksi terverifikasi`;
  const searchText = useCallback((row: PaymentRow) => [row.payment_id, row.booking_id, row.order_id, row.transaction_id, row.guest_name, row.guest_email, row.room_name, row.room_type, row.status, row.provider_status, row.payment_type, row.requested_payment_method, row.refunded_amount, row.net_amount].filter(Boolean).join(" "), []);

  return <div className="admin-page">
    <div className="admin-page-heading"><div><p className="section-kicker">KEUANGAN & TRANSAKSI</p><h1>Pembayaran</h1><p>Pantau seluruh percobaan transaksi, status provider, metode pembayaran, serta invoice setiap reservasi.</p></div><button className="button button-outline admin-refresh" type="button" disabled={loading} onClick={() => { setLoading(true); setError(""); setRetry((value) => value + 1); }}><Icon name="clock" size={16} /> Perbarui data</button></div>

    {error && <div className="admin-inline-error" role="alert">{error}</div>}

    <div className="admin-list-stats payment-admin-stats">
      <div><span>Belum ada transaksi</span><strong>{counts.unpaid}</strong><small>Reservasi terkonfirmasi tanpa percobaan pembayaran</small></div>
      <div><span>Menunggu pembayaran</span><strong>{counts.pending}</strong><small>Transaksi pending</small></div>
      <div><span>Lunas terverifikasi</span><strong>{counts.verified_paid}</strong><small>{verifiedPaidStats}</small></div>
      <div><span>Nominal terverifikasi</span><strong className="payment-stat-amount">{verifiedPaidAmount}</strong><small>Belum termasuk simulasi lokal</small></div>
      <div><span>Gagal / batal / kedaluwarsa</span><strong>{counts.exceptions}</strong><small>Perlu ditinjau jika tamu melapor</small></div>
      <div><span>Refund</span><strong>{counts.refunds}</strong><small>Refund penuh atau sebagian</small></div>
    </div>

    <section className="admin-panel-card payment-admin-panel"><div className="admin-panel-heading"><div><p className="section-kicker">MONITOR TRANSAKSI</p><h2>Riwayat pembayaran dan tagihan</h2><p>Setiap percobaan pembayaran tampil terpisah; reservasi tanpa transaksi diberi status belum ada transaksi. Filter, pencarian, dan ekspor CSV berlaku pada data yang termuat.</p></div></div>
      {syncNotice && <p className="payment-last-loaded" role="status" aria-live="polite">{syncNotice}</p>}
      {lastLoaded && <p className="payment-last-loaded">Data diperbarui {dateTime(lastLoaded.replace("T", " ").slice(0, 19))} · maksimum 1.000 percobaan transaksi dan 500 reservasi tanpa transaksi.</p>}
      <DataTable rows={rows} columns={columns} getRowId={(row) => row.row_id} searchableText={searchText} searchPlaceholder="Cari order ID, nomor reservasi, tamu, atau transaksi…" filters={filters} renderRowActions={(row) => <div className="payment-row-actions"><Link href={`/invoice/${row.booking_id}`} target="_blank" rel="noreferrer">Invoice</Link>{row.order_id && !row.provider_status?.startsWith("local_simulation_") && !["creation_failed", "creation_not_found"].includes(String(row.provider_status ?? "")) && <button type="button" disabled={syncingOrderId !== null} onClick={() => { const orderId = row.order_id; if (orderId) void reconcileProviderStatus(orderId); }}>{syncingOrderId === row.order_id ? "Memeriksa…" : "Periksa status"}</button>}{row.order_id && <button type="button" onClick={() => { void navigator.clipboard?.writeText(row.order_id ?? ""); }}>Salin order ID</button>}</div>} loading={loading} error={error && !rows.length ? error : ""} onRetry={() => { setLoading(true); setError(""); setRetry((value) => value + 1); }} caption="Riwayat pembayaran" initialPageSize={25} emptyTitle="Belum ada data pembayaran" emptyDescription="Transaksi dan reservasi tanpa pembayaran akan muncul di sini jika sudah tersedia." />
    </section>
    <p className="payment-simulation-note" role="note">Terdeteksi {counts.local_simulation} record simulasi lokal. Status ini ditandai secara terpisah dan tidak dihitung sebagai pemasukan terverifikasi.</p>
    <p className="admin-helper-text">Status pembayaran tidak dapat diedit manual dari dashboard. Status resmi mengikuti notifikasi Midtrans; pembukaan invoice transaksi pending juga mencoba menyinkronkan status provider. Data simulasi lokal ditandai dan tidak dihitung sebagai pemasukan terverifikasi. Untuk reservasi tanpa transaksi, nominal ditampilkan sebagai estimasi tarif prototipe. {lastLoaded ? `Pembaruan terakhir: ${dateTime(lastLoaded.replace("T", " ").slice(0, 19))}.` : ""}</p>
  </div>;
}
