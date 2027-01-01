"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Icon } from "../components/site-brand";
import DataTable, { type DataTableColumn, type DataTableFilter } from "./data-table";
import { AdminDashboardSkeleton } from "../components/ui-skeleton";

type Overview = {
  success: true;
  admin: { name: string; email: string; roles: string[]; permissions: string[] };
  rooms: { total: number; available: number };
  bookings: { total: number; confirmed: number; cancelled: number; check_in_today: number; check_out_today: number };
  users: { total: number };
  recent: Array<{ id: number; guest_name: string; room_name: string; room_type: string; check_in: string; check_out: string; status: string; created_at: string }>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isOverview(value: unknown): value is Overview {
  if (!isRecord(value) || value.success !== true || !isRecord(value.admin)
    || !isRecord(value.rooms) || !isRecord(value.bookings) || !isRecord(value.users)
    || !Array.isArray(value.recent)) return false;

  const admin = value.admin;
  const rooms = value.rooms;
  const bookings = value.bookings;
  const users = value.users;
  const numericFields = [
    rooms.total, rooms.available, bookings.total, bookings.confirmed,
    bookings.cancelled, bookings.check_in_today, bookings.check_out_today, users.total,
  ];
  if (typeof admin.name !== "string" || typeof admin.email !== "string"
    || !Array.isArray(admin.roles) || !admin.roles.every((item) => typeof item === "string")
    || !Array.isArray(admin.permissions) || !admin.permissions.every((item) => typeof item === "string")
    || !numericFields.every((item) => typeof item === "number" && Number.isFinite(item))) return false;

  return value.recent.every((item) => isRecord(item)
    && typeof item.id === "number"
    && ["guest_name", "room_name", "room_type", "check_in", "check_out", "status", "created_at"]
      .every((key) => typeof item[key] === "string"));
}

const count = (value: number) => new Intl.NumberFormat("id-ID").format(value);
const date = (value: string) => new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`));

export default function AdminDashboardPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const recentColumns = useMemo<DataTableColumn<NonNullable<Overview>["recent"][number]>[]>(() => [
    { key: "id", label: "Reservasi", render: (item) => <strong>#{String(item.id).padStart(4, "0")}</strong>, sortValue: (item) => item.id, exportValue: (item) => item.id },
    { key: "guest_name", label: "Tamu", render: (item) => item.guest_name, sortValue: (item) => item.guest_name },
    { key: "room", label: "Kamar", render: (item) => <><strong>{item.room_type}</strong><small>{item.room_name}</small></>, sortValue: (item) => item.room_name, exportValue: (item) => `${item.room_type} ${item.room_name}` },
    { key: "check_in", label: "Check-in", render: (item) => date(item.check_in), sortValue: (item) => item.check_in },
    { key: "check_out", label: "Check-out", render: (item) => date(item.check_out), sortValue: (item) => item.check_out },
    { key: "status", label: "Status", render: (item) => <span className={`admin-status ${item.status === "confirmed" ? "is-confirmed" : "is-cancelled"}`}>{item.status === "confirmed" ? "Dikonfirmasi" : "Dibatalkan"}</span>, sortValue: (item) => item.status },
  ], []);
  const recentFilters = useMemo<DataTableFilter<NonNullable<Overview>["recent"][number]>[]>(() => [
    { key: "status", label: "Status", options: [{ value: "confirmed", label: "Dikonfirmasi" }, { value: "cancelled", label: "Dibatalkan" }], getValue: (item) => item.status },
  ], []);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/admin/overview", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const result: unknown = await response.json();
        if (response.status === 401) { window.location.replace("/login?next=%2Fadmin"); return; }
        if (!response.ok || !isOverview(result)) {
          const message = isRecord(result) && typeof result.message === "string" ? result.message : "Ringkasan belum dapat dimuat.";
          throw new Error(message);
        }
        setData(result);
      })
      .catch((cause: unknown) => { if (!(cause instanceof Error && cause.name === "AbortError")) setError(cause instanceof Error ? cause.message : "Ringkasan belum dapat dimuat."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [retry]);

  return <div className="admin-page">
    <div className="admin-page-heading"><div><p className="section-kicker">OPERASIONAL · HARI INI</p><h1>Ringkasan operasional</h1><p>Periksa pergerakan tamu dan reservasi terbaru yang tersimpan.</p></div><button className="button button-outline admin-refresh" onClick={() => { setLoading(true); setError(""); setRetry((value) => value + 1); }} type="button"><Icon name="clock" size={16} /> Perbarui data</button></div>
    {error && !loading && <div className="admin-alert" role="alert"><strong>Ringkasan belum tersedia.</strong><span>{error}</span><button type="button" className="button button-outline" onClick={() => { setLoading(true); setError(""); setRetry((value) => value + 1); }}>Coba lagi</button></div>}
    {loading ? <AdminDashboardSkeleton /> : data ? <>
      <section className="admin-operational-list" aria-label="Ringkasan operasional hari ini">
        <div className="admin-operational-group">
          <h2>Kondisi kamar dan reservasi</h2>
          <div className="admin-operational-row"><span>Total kamar terdaftar</span><strong>{count(data.rooms.total)}</strong></div>
          <div className="admin-operational-row"><span>Kamar berstatus tersedia</span><strong className="operational-value">{count(data.rooms.available)}</strong></div>
          <div className="admin-operational-row"><span>Reservasi dikonfirmasi</span><strong>{count(data.bookings.confirmed)}</strong></div>
          <div className="admin-operational-row"><span>Seluruh reservasi tersimpan</span><strong>{count(data.bookings.total)}</strong></div>
        </div>
        <div className="admin-operational-group">
          <h2>Agenda hari ini</h2>
          <div className="admin-operational-row"><span>Check-in hari ini</span><strong className="operational-value">{count(data.bookings.check_in_today)}</strong></div>
          <div className="admin-operational-row"><span>Check-out hari ini</span><strong>{count(data.bookings.check_out_today)}</strong></div>
          <div className="admin-operational-row"><span>Pengguna terdaftar</span><strong>{count(data.users.total)}</strong></div>
          <div className="admin-operational-row"><span>Status data</span><strong className="operational-detail">Data langsung dari basis data</strong></div>
        </div>
      </section>
      <div className="admin-quick-grid">{data.admin.permissions.includes("rooms.view") && <Link href="/admin/kamar" className="admin-quick-card"><span><Icon name="bed" size={19} /></span><div><strong>Kelola kamar</strong><small>Tambah kamar, ubah kapasitas, atau status operasional.</small></div><Icon name="arrow" size={17} /></Link>}{data.admin.permissions.includes("reservations.view") && <Link href="/admin/reservasi" className="admin-quick-card"><span><Icon name="calendar" size={19} /></span><div><strong>Kelola reservasi</strong><small>Lihat pemesanan dan batalkan reservasi yang sesuai.</small></div><Icon name="arrow" size={17} /></Link>}{data.admin.permissions.includes("reservations.view") && <Link href="/admin/feedback" className="admin-quick-card"><span><Icon name="clock" size={19} /></span><div><strong>Feedback tamu</strong><small>Tinjau masukan dan kirim balasan yang terlihat di halaman reservasi.</small></div><Icon name="arrow" size={17} /></Link>}{data.admin.permissions.includes("users.view") && <Link href="/admin/pengguna" className="admin-quick-card"><span><Icon name="users" size={19} /></span><div><strong>Daftar pengguna</strong><small>Lihat data dan ringkasan aktivitas akun uji.</small></div><Icon name="arrow" size={17} /></Link>}{data.admin.permissions.includes("users.manage_roles") && <Link href="/admin/akses" className="admin-quick-card"><span><Icon name="shield" size={19} /></span><div><strong>Peran dan izin akses</strong><small>Atur akses akun internal dan tinjau hak akses.</small></div><Icon name="arrow" size={17} /></Link>}</div>
      <section className="admin-panel-card"><div className="admin-panel-heading"><div><p className="section-kicker">AKTIVITAS TERBARU</p><h2>Reservasi terbaru</h2><p>Data operasional yang tersimpan di basis data saat ini.</p></div><Link href="/admin/reservasi" className="text-link">Semua reservasi <Icon name="arrow" size={15} /></Link></div>
        <DataTable rows={data.recent} columns={recentColumns} getRowId={(item) => item.id} searchableText={(item) => `${item.id} ${item.guest_name} ${item.room_name} ${item.room_type} ${item.check_in} ${item.check_out} ${item.status}`} searchPlaceholder="Cari kode reservasi, tamu, atau kamar…" filters={recentFilters} selectable caption="Reservasi terbaru di panel operasional" initialPageSize={10} emptyTitle="Belum ada reservasi" emptyDescription="Reservasi terbaru akan muncul setelah ada pemesanan." />
      </section>
      {data.admin.permissions.includes("research.view") && <p className="admin-research-note"><Icon name="grid" size={17} /><span><strong>Eksperimen tetap terpisah.</strong> Ringkasan ini menggunakan data saat ini. Untuk kesimpulan penelitian, tetap gunakan CSV 900 percobaan yang sudah divalidasi.</span><Link href="/panel-penelitian">Panel penelitian <Icon name="arrow" size={14} /></Link></p>}
    </> : null}
  </div>;
}
