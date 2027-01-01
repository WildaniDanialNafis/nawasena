"use client";

import { readApiResponse } from "@/lib/client-api-response";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import DataTable, { type DataTableBulkAction, type DataTableColumn, type DataTableFilter } from "../data-table";
import { Icon } from "../../components/site-brand";
import Link from "next/link";

const subscribeToLocation = (callback: () => void) => {
  window.addEventListener("popstate", callback);
  return () => window.removeEventListener("popstate", callback);
};
const getLocationSearch = () => {
  if (typeof window === "undefined") return "";
  const query = new URLSearchParams(window.location.search);
  return query.get("guest") || query.get("search") || "";
};
const getServerLocationSearch = () => "";

type Reservation = { id: number; user_id: number; guest_name: string; guest_email: string; room_id: number; room_name: string; room_type: string; capacity: number; check_in: string; check_out: string; status: "confirmed" | "cancelled"; created_at: string | null; order_id: string | null; payment_amount: number | string | null; payment_status: string | null; payment_type: string | null; provider_status: string | null; paid_at: string | null };
const date = (value: string) => new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`));
const dateTime = (value: string | null) => value ? new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }).format(new Date(`${value.replace(" ", "T")}Z`)) : "—";

type PendingCancellation = { ids: number[]; label: string; reason: string };

function paymentStatusText(row: Reservation): string {
  if (row.provider_status === "local_simulation_paid") return "Lunas · simulasi lokal";
  if (row.provider_status === "local_simulation_pending") return "Menunggu · simulasi lokal";
  if (row.provider_status === "local_simulation_failed") return "Gagal · simulasi lokal";
  if (row.provider_status === "local_simulation_cancelled") return "Dibatalkan · simulasi lokal";
  if (row.payment_status === "paid") return row.provider_status ? "Lunas · terverifikasi" : "Lunas · belum diverifikasi";
  if (row.payment_status === "pending") return "Menunggu pembayaran";
  if (row.payment_status === "cancelled") return "Dibatalkan";
  if (row.payment_status === "expired") return "Kedaluwarsa";
  if (row.payment_status === "failed") return "Gagal";
  if (row.payment_status === "refunded") return "Dana dikembalikan";
  if (row.payment_status === "partially_refunded") return "Pengembalian sebagian";
  return "Belum ada transaksi";
}

function paymentStatusTone(row: Reservation): string {
  if (row.provider_status?.startsWith("local_simulation_")) return "is-neutral";
  if (row.payment_status === "paid" && row.provider_status && !row.provider_status.startsWith("local_simulation_")) return "is-confirmed";
  if (row.payment_status === "pending") return "is-pending";
  return row.payment_status ? "is-cancelled" : "is-neutral";
}

export default function AdminReservationsPage() {
  const initialSearch = useSyncExternalStore(subscribeToLocation, getLocationSearch, getServerLocationSearch);
  const [rows, setRows] = useState<Reservation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const [canCancel, setCanCancel] = useState(false);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [details, setDetails] = useState<Reservation | null>(null);
  const [pendingCancellation, setPendingCancellation] = useState<PendingCancellation | null>(null);
  const [cancelReason, setCancelReason] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/admin/reservations", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const result = await readApiResponse(response);
        if (response.status === 401) { window.location.replace("/login?next=%2Fadmin%2Freservasi"); return; }
        if (response.status === 403) { window.location.replace("/admin"); return; }
        if (!response.ok || !result.success || !Array.isArray(result.reservations)) throw new Error(result.message || "Reservasi belum dapat dimuat.");
        setRows(result.reservations as Reservation[]); setCanCancel(result.can_cancel === true);
      })
      .catch((cause: unknown) => { if (!(cause instanceof Error && cause.name === "AbortError")) setError(cause instanceof Error ? cause.message : "Reservasi belum dapat dimuat."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [retry]);

  const matchesDateRange = useCallback((row: Reservation) => {
    if (dateFrom && row.check_in < dateFrom) return false;
    if (dateTo && row.check_in > dateTo) return false;
    return true;
  }, [dateFrom, dateTo]);
  const filters = useMemo<DataTableFilter<Reservation>[]>(() => [
    { key: "status", label: "Status", options: [{ value: "confirmed", label: "Dikonfirmasi" }, { value: "cancelled", label: "Dibatalkan" }], getValue: (row) => row.status },
    { key: "room_type", label: "Tipe kamar", options: [...new Set(rows.map((row) => row.room_type))].sort().map((value) => ({ value, label: value })), getValue: (row) => row.room_type },
  ], [rows]);
  const columns = useMemo<DataTableColumn<Reservation>[]>(() => [
    { key: "id", label: "Kode", render: (row) => <strong>#{String(row.id).padStart(4, "0")}</strong>, sortValue: (row) => row.id, exportValue: (row) => row.id },
    { key: "guest", label: "Tamu", render: (row) => <><strong>{row.guest_name}</strong><small>{row.guest_email}</small></>, sortValue: (row) => row.guest_name, exportValue: (row) => `${row.guest_name} <${row.guest_email}>` },
    { key: "room", label: "Kamar", render: (row) => <><strong>{row.room_name}</strong><small>{row.room_type} · #{row.room_id}</small></>, sortValue: (row) => row.room_name, exportValue: (row) => `${row.room_name} (${row.room_type})` },
    { key: "check_in", label: "Check-in", render: (row) => date(row.check_in), sortValue: (row) => row.check_in },
    { key: "check_out", label: "Check-out", render: (row) => date(row.check_out), sortValue: (row) => row.check_out },
    { key: "nights", label: "Malam", render: (row) => `${Math.max(0, Math.round((Date.parse(`${row.check_out}T00:00:00Z`) - Date.parse(`${row.check_in}T00:00:00Z`)) / 86400000))} malam`, sortValue: (row) => Math.max(0, Math.round((Date.parse(`${row.check_out}T00:00:00Z`) - Date.parse(`${row.check_in}T00:00:00Z`)) / 86400000)), hiddenByDefault: true },
    { key: "status", label: "Status reservasi", render: (row) => <span className={`admin-status ${row.status === "confirmed" ? "is-confirmed" : "is-cancelled"}`}>{row.status === "confirmed" ? "Dikonfirmasi" : "Dibatalkan"}</span>, sortValue: (row) => row.status },
    { key: "payment", label: "Pembayaran", render: (row) => <><span className={`admin-status ${paymentStatusTone(row)}`}>{paymentStatusText(row)}</span><small>{row.payment_amount != null ? new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(Number(row.payment_amount)) : "—"}{row.payment_type ? ` · ${row.payment_type.replaceAll("_", " ")}` : ""}</small></>, sortValue: (row) => row.payment_status ?? "unpaid", exportValue: (row) => `${row.payment_status ?? "unpaid"} ${row.payment_amount == null ? "" : row.payment_amount}` },
    { key: "created_at", label: "Dibuat", render: (row) => dateTime(row.created_at), sortValue: (row) => row.created_at ?? "", hiddenByDefault: true },
  ], []);

  const commitCancellation = useCallback(async (ids: number[], reason: string): Promise<boolean> => {
    if (busy || !ids.length) return false;
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/admin/reservations", { method: "PATCH", headers: { "content-type": "application/json" }, cache: "no-store", body: JSON.stringify({ ids, status: "cancelled", reason }) });
      const result = await readApiResponse(response);
      if (response.status === 401) { window.location.replace("/login?next=%2Fadmin%2Freservasi"); return false; }
      if (!response.ok || !result.success) throw new Error(result.message || "Reservasi belum berhasil dibatalkan.");
      setNotice(result.message || `${ids.length} reservasi dibatalkan.`);
      setPendingCancellation(null); setCancelReason(""); setLoading(true); setError(""); setRetry((value) => value + 1);
      return true;
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Reservasi belum berhasil dibatalkan."); return false; }
    finally { setBusy(false); }
  }, [busy]);

  const bulkActions = useMemo<DataTableBulkAction<Reservation>[]>(() => canCancel ? [{
    key: "cancel-confirmed", label: "Batalkan reservasi terpilih", destructive: true,
    confirmMessage: (selected) => `Batalkan ${selected.length} reservasi yang dipilih? Semua reservasi harus masih berstatus dikonfirmasi; jika ada yang berubah, seluruh tindakan massal dibatalkan.`,
    onRun: async (selected) => {
      const ids = selected.filter((row) => row.status === "confirmed").map((row) => row.id);
      if (!ids.length) throw new Error("Pilih minimal satu reservasi yang masih berstatus dikonfirmasi.");
      if (!await commitCancellation(ids, "Pembatalan massal melalui panel admin.")) throw new Error("Pembatalan massal belum berhasil.");
    },
  }] : [], [canCancel, commitCancellation]);
  const confirmed = rows.filter((item) => item.status === "confirmed").length;
  const cancelled = rows.length - confirmed;

  return <div className="admin-page">
    <div className="admin-page-heading"><div><p className="section-kicker">OPERASIONAL RESERVASI</p><h1>Kelola reservasi</h1><p>Pantau status reservasi dan pembayaran, tinjau invoice, ekspor, serta kelola pembatalan sesuai izin.</p></div><button className="button button-outline admin-refresh" type="button" disabled={loading} onClick={() => { setLoading(true); setError(""); setRetry((value) => value + 1); }}><Icon name="clock" size={16} /> Perbarui data</button></div>
    <div className="admin-list-stats"><div><span>Total reservasi</span><strong>{rows.length}</strong></div><div><span>Dikonfirmasi</span><strong>{confirmed}</strong></div><div><span>Dibatalkan</span><strong>{cancelled}</strong></div></div>
    {notice && <p className="admin-success" role="status">{notice}</p>}{error && <p className="admin-inline-error" role="alert">{error}</p>}
    <section className="admin-panel-card"><div className="admin-panel-heading"><div><p className="section-kicker">DAFTAR RESERVASI</p><h2>Semua reservasi</h2><p>API saat ini memuat hingga 500 reservasi terbaru; ekspor CSV meliputi semua data yang termuat dan lolos filter.</p></div></div>
      <DataTable key={initialSearch} rows={rows} columns={columns} getRowId={(row) => row.id} searchableText={(row) => `${row.id} ${row.guest_name} ${row.guest_email} ${row.room_name} ${row.room_type} ${row.room_id} ${row.check_in} ${row.check_out} ${row.status} ${row.payment_status ?? "belum dibayar"} ${row.order_id ?? ""}`} searchPlaceholder="Cari kode, tamu, email, atau kamar…" initialSearch={initialSearch} filters={filters} externalFilter={matchesDateRange} externalFilterActive={Boolean(dateFrom || dateTo)} onClearExternalFilter={() => { setDateFrom(""); setDateTo(""); }} toolbarEnd={<div className="data-table-date-range"><label>Dari check-in<input type="date" value={dateFrom} max={dateTo || undefined} onChange={(event) => setDateFrom(event.target.value)} /></label><label>Sampai check-in<input type="date" value={dateTo} min={dateFrom || undefined} onChange={(event) => setDateTo(event.target.value)} /></label><button type="button" className="data-table-clear-date" disabled={!dateFrom && !dateTo} onClick={() => { setDateFrom(""); setDateTo(""); }}>Reset tanggal</button></div>} bulkActions={bulkActions} renderRowActions={(row) => <div><button type="button" onClick={() => setDetails(row)}>Detail</button>{row.id >= 51 && <Link href={`/invoice/${row.id}`} target="_blank" rel="noreferrer">Invoice</Link>}{canCancel && row.status === "confirmed" && <button type="button" className="is-destructive" disabled={busy} onClick={() => { setPendingCancellation({ ids: [row.id], label: `Reservasi #${row.id} — ${row.guest_name}`, reason: "" }); setCancelReason(""); }}>Batalkan</button>}</div>} loading={loading} error={error && !rows.length ? error : ""} onRetry={() => { setLoading(true); setError(""); setRetry((value) => value + 1); }} caption="Daftar reservasi" initialPageSize={10} emptyTitle="Tidak ada reservasi yang cocok" emptyDescription="Ubah pencarian, rentang check-in, atau filter status." />
      <p className="admin-helper-text">Pembatalan massal bersifat atomik untuk seluruh daftar terpilih. Data tidak dihapus. Snapshot operasional dapat berubah, tetapi CSV penelitian tersimpan tidak diubah.</p>
    </section>

    {details && <div className="data-table-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setDetails(null); }}><section className="data-table-modal" role="dialog" aria-modal="true" aria-labelledby="reservation-details-heading"><div className="data-table-modal-heading"><div><p className="section-kicker">DETAIL RESERVASI</p><h2 id="reservation-details-heading">Reservasi #{String(details.id).padStart(4, "0")}</h2></div><button type="button" className="admin-icon-button" aria-label="Tutup detail" onClick={() => setDetails(null)}>×</button></div><dl className="data-table-detail-grid"><div><dt>Nama tamu</dt><dd>{details.guest_name}</dd></div><div><dt>Email tamu</dt><dd>{details.guest_email}</dd></div><div><dt>Kamar</dt><dd>{details.room_name} · {details.room_type}</dd></div><div><dt>Kapasitas kamar</dt><dd>{details.capacity} tamu</dd></div><div><dt>Check-in</dt><dd>{date(details.check_in)}</dd></div><div><dt>Check-out</dt><dd>{date(details.check_out)}</dd></div><div><dt>Status reservasi</dt><dd>{details.status === "confirmed" ? "Dikonfirmasi" : "Dibatalkan"}</dd></div><div><dt>Status pembayaran</dt><dd>{paymentStatusText(details)}</dd></div><div><dt>Total pembayaran</dt><dd>{details.payment_amount == null ? "Belum ada nominal transaksi" : new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(Number(details.payment_amount))}</dd></div>{details.order_id && <div><dt>Order ID</dt><dd>{details.order_id}</dd></div>}{details.payment_type && <div><dt>Metode pembayaran</dt><dd>{details.payment_type.replaceAll("_", " ")}</dd></div>}{details.paid_at && <div><dt>Dibayar pada</dt><dd>{dateTime(details.paid_at)}</dd></div>}<div><dt>Dibuat</dt><dd>{dateTime(details.created_at)}</dd></div></dl><div className="admin-form-actions"><button type="button" className="button button-outline" onClick={() => setDetails(null)}>Tutup detail</button>{details.id >= 51 && <Link className="button button-outline" href={`/invoice/${details.id}`} target="_blank" rel="noreferrer">Buka invoice</Link>}{canCancel && details.status === "confirmed" && <button type="button" className="button button-primary" onClick={() => { setPendingCancellation({ ids: [details.id], label: `Reservasi #${details.id} — ${details.guest_name}`, reason: "" }); setCancelReason(""); setDetails(null); }}>Batalkan reservasi</button>}</div></section></div>}
    {pendingCancellation && <div className="data-table-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setPendingCancellation(null); }}><section className="data-table-modal" role="dialog" aria-modal="true" aria-labelledby="cancel-reservation-heading"><div className="data-table-modal-heading"><div><p className="section-kicker">KONFIRMASI PEMBATALAN RESERVASI</p><h2 id="cancel-reservation-heading">Batalkan reservasi?</h2></div><button type="button" className="admin-icon-button" aria-label="Tutup konfirmasi" disabled={busy} onClick={() => setPendingCancellation(null)}>×</button></div><p className="data-table-modal-copy">{pendingCancellation.ids.length === 1 ? pendingCancellation.label : `${pendingCancellation.ids.length} reservasi terpilih`} akan diubah ke status dibatalkan. Perubahan dicatat di audit log.</p><label className="admin-field"><span>Alasan pembatalan (opsional)</span><textarea rows={3} maxLength={500} value={cancelReason} onChange={(event) => setCancelReason(event.target.value)} placeholder="Tuliskan alasan singkat…" /></label><div className="admin-form-actions"><button type="button" className="button button-outline" disabled={busy} onClick={() => setPendingCancellation(null)}>Jangan batalkan</button><button type="button" className="button button-primary" disabled={busy} onClick={() => void commitCancellation(pendingCancellation.ids, cancelReason.trim())}>{busy ? "Memproses…" : "Konfirmasi pembatalan"}</button></div></section></div>}
  </div>;
}
