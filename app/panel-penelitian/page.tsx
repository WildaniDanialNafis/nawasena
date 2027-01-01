"use client";

import { readApiResponse } from "@/lib/client-api-response";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { BrandMark, Icon } from "../components/site-brand";
import DataTable, { type DataTableColumn, type DataTableFilter } from "../admin/data-table";

type Room = { id: number; name: string; type: string; capacity: number; status: string };
type Reservation = {
  id: number;
  user_id: number;
  guest_name: string;
  room_id: number;
  room_name: string;
  room_type: string;
  capacity: number;
  check_in: string;
  check_out: string;
  status: "confirmed" | "cancelled";
  created_at: string | null;
};
type Verification = {
  conflict_pairs: number;
  problem_booking_count: number;
  confirmed_booking_count: number;
  double_booking_denominator: number;
  double_booking_rate_percent: number;
  consistency_percent: number;
  total_booking_count: number;
  invalid_booking_count: number;
  sample_pairs: Array<{ booking_a_id: number; booking_b_id: number }>;
  sample_pairs_truncated: boolean;
};
type DashboardData = { verification: Verification; rooms: Room[]; reservations: Reservation[] };

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}T00:00:00.000Z`));
}

function formatDateTime(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value.replace(" ", "T") + (value.endsWith("Z") ? "" : "Z"));
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export default function ResearchDashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [updatedAt, setUpdatedAt] = useState("");
  const [retryCount, setRetryCount] = useState(0);
  const roomColumns = useMemo<DataTableColumn<Room>[]>(() => [
    { key: "id", label: "ID", render: (room) => <strong>#{room.id}</strong>, sortValue: (room) => room.id, exportValue: (room) => room.id },
    { key: "name", label: "Kamar", render: (room) => <><strong>{room.name}</strong><small>Kamar #{room.id}</small></>, sortValue: (room) => room.name },
    { key: "type", label: "Tipe", render: (room) => room.type, sortValue: (room) => room.type },
    { key: "capacity", label: "Kapasitas", render: (room) => `${room.capacity} tamu`, sortValue: (room) => room.capacity, align: "end" },
    { key: "status", label: "Status", render: (room) => <span className={`admin-status ${room.status === "available" ? "is-confirmed" : "is-neutral"}`}>{room.status === "available" ? "Tersedia" : room.status === "maintenance" ? "Perawatan" : "Tidak tersedia"}</span>, sortValue: (room) => room.status },
  ], []);
  const roomFilters = useMemo<DataTableFilter<Room>[]>(() => [
    { key: "status", label: "Status", options: [{ value: "available", label: "Tersedia" }, { value: "maintenance", label: "Perawatan" }, { value: "unavailable", label: "Tidak tersedia" }], getValue: (room) => room.status },
  ], []);
  const reservationColumns = useMemo<DataTableColumn<Reservation>[]>(() => [
    { key: "id", label: "Kode", render: (row) => <strong>#{String(row.id).padStart(4, "0")}</strong>, sortValue: (row) => row.id, exportValue: (row) => row.id },
    { key: "guest_name", label: "Tamu demo", render: (row) => <><strong>{row.guest_name}</strong><small>User #{row.user_id}</small></>, sortValue: (row) => row.guest_name },
    { key: "room", label: "Kamar", render: (row) => <><strong>{row.room_type}</strong><small>{row.room_name}</small></>, sortValue: (row) => row.room_name },
    { key: "check_in", label: "Check-in", render: (row) => formatDate(row.check_in), sortValue: (row) => row.check_in },
    { key: "check_out", label: "Check-out", render: (row) => formatDate(row.check_out), sortValue: (row) => row.check_out },
    { key: "status", label: "Status", render: (row) => <span className={`admin-status ${row.status === "confirmed" ? "is-confirmed" : "is-cancelled"}`}>{row.status === "confirmed" ? "Confirmed" : "Cancelled"}</span>, sortValue: (row) => row.status },
    { key: "created_at", label: "Dibuat", render: (row) => formatDateTime(row.created_at), sortValue: (row) => row.created_at ?? "", hiddenByDefault: true },
  ], []);
  const reservationFilters = useMemo<DataTableFilter<Reservation>[]>(() => [
    { key: "status", label: "Status", options: [{ value: "confirmed", label: "Confirmed" }, { value: "cancelled", label: "Cancelled" }], getValue: (row) => row.status },
  ], []);
  const pairColumns = useMemo<DataTableColumn<{ booking_a_id: number; booking_b_id: number }>[]>(() => [
    { key: "booking_a_id", label: "Booking A", render: (row) => <strong>#{row.booking_a_id}</strong>, sortValue: (row) => row.booking_a_id, exportValue: (row) => row.booking_a_id },
    { key: "booking_b_id", label: "Booking B", render: (row) => <strong>#{row.booking_b_id}</strong>, sortValue: (row) => row.booking_b_id, exportValue: (row) => row.booking_b_id },
  ], []);

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/auth/me", { cache: "no-store", signal: controller.signal })
      .then(async (authResponse) => {
        if (authResponse.status === 401) {
          window.location.replace(`/login?next=${encodeURIComponent("/panel-penelitian")}`);
          return null;
        }
        const authResult = await readApiResponse(authResponse);
        if (!authResponse.ok || !authResult.success || !authResult.admin) throw new Error(authResult.message || "Sesi belum dapat diverifikasi.");
        const permissions = authResult.admin.permissions as unknown;
        if (!Array.isArray(permissions) || !permissions.includes("research.view")) {
          window.location.replace("/admin");
          return null;
        }
        return fetch("/api/admin/research", { cache: "no-store", signal: controller.signal });
      })
      .then(async (response) => {
        if (!response) return;
        const result = await readApiResponse(response);
        if (!response.ok || !result.success || !result.verification || !Array.isArray(result.rooms) || !Array.isArray(result.reservations)) {
          throw new Error(result.message || "Data penelitian gagal dimuat.");
        }
        setData({
          verification: result.verification as Verification,
          rooms: result.rooms as Room[],
          reservations: result.reservations as Reservation[],
        });
        setUpdatedAt(new Date().toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" }));
      })
      .catch((cause: unknown) => {
        if (cause instanceof Error && cause.name === "AbortError") return;
        setError(cause instanceof Error ? cause.message : "Dashboard belum dapat dimuat.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [retryCount]);

  const verification = data?.verification;
  const hasOverlap = Boolean(verification && verification.conflict_pairs > 0);
  const confirmedRooms = data?.rooms.filter((room) => room.status === "available").length ?? 0;

  return (
    <main className="subpage-shell research-dashboard-page">
      <header className="site-header">
        <div className="page-container header-inner">
          <Link className="brand" href="/" aria-label="Nawasena Stay, beranda"><BrandMark /><span className="brand-copy"><strong>nawasena</strong><small>HOTEL · STAY · SLOW DOWN</small></span></Link>
          <nav className="main-nav" aria-label="Navigasi utama"><Link href="/">Halaman hotel</Link><Link href="/reservasi">Riwayat reservasi</Link></nav>
          <button className="header-cta" type="button" onClick={() => { setLoading(true); setError(""); setRetryCount((current) => current + 1); }} disabled={loading}><Icon name="clock" size={15} /> Perbarui data</button>
        </div>
      </header>

      <section className="subpage-hero page-container">
        <Link className="back-link" href="/"><Icon name="arrow" size={16} /> Kembali ke halaman hotel</Link>
        <p className="section-kicker">RESEARCH WORKSPACE · READ ONLY</p>
        <h1>Dashboard <em>penelitian.</em></h1>
        <p className="subpage-intro">Pantau kondisi data reservasi yang sedang tersimpan dan periksa pelanggaran interval tanpa mengubah data booking.</p>
        <div className="dashboard-snapshot-note"><Icon name="shield" size={18} /><span><strong>Snapshot database saat ini</strong><small>Angka pada halaman ini adalah kondisi live database, bukan ringkasan matriks 900 pengujian. Gunakan CSV eksperimen tervalidasi untuk analisis agregat.</small></span></div>
      </section>

      <section className="dashboard-section page-container" aria-busy={loading}>
        {error && !loading && <div className="dashboard-error" role="alert"><strong>Dashboard belum dapat diperbarui.</strong><span>{error}</span><button className="button button-primary" type="button" onClick={() => { setLoading(true); setError(""); setRetryCount((current) => current + 1); }}>Coba lagi</button></div>}
        {loading ? (
          <div className="subpage-state" role="status"><span className="large-spinner" />Memeriksa kondisi database…</div>
        ) : verification && data ? (
          <>
            <div className="dashboard-section-heading"><div><p className="section-kicker">CURRENT DATABASE CHECK</p><h2>Ringkasan integritas</h2></div><span className={`live-status ${hasOverlap ? "live-status-warning" : "live-status-ok"}`}><span />{hasOverlap ? "Overlap terdeteksi" : "Tidak ada overlap terdeteksi"}</span></div>
            <div className="metric-grid">
              <article className="metric-card"><span className="metric-label">Pasangan overlap</span><strong className={hasOverlap ? "metric-danger" : ""}>{verification.conflict_pairs.toLocaleString("id-ID")}</strong><small>Pasangan booking confirmed yang bertumpang tindih</small><span className="metric-icon"><Icon name="calendar" size={19} /></span></article>
              <article className="metric-card"><span className="metric-label">Booking terdampak</span><strong>{verification.problem_booking_count.toLocaleString("id-ID")}</strong><small>Booking unik yang masuk pasangan overlap</small><span className="metric-icon"><Icon name="users" size={19} /></span></article>
              <article className="metric-card"><span className="metric-label">Konsistensi relasional</span><strong>{verification.consistency_percent.toLocaleString("id-ID")}<i>%</i></strong><small>{verification.invalid_booking_count.toLocaleString("id-ID")} row invalid dari {verification.total_booking_count.toLocaleString("id-ID")} booking</small><span className="metric-icon"><Icon name="shield" size={19} /></span></article>
              <article className="metric-card"><span className="metric-label">Kamar berstatus tersedia</span><strong>{confirmedRooms}<i>/{data.rooms.length}</i></strong><small>Status inventory pada tabel rooms</small><span className="metric-icon"><Icon name="bed" size={19} /></span></article>
            </div>

            <div className="dashboard-lower-grid">
              <section className="dashboard-card integrity-card" aria-labelledby="integrity-heading">
                <div className="dashboard-card-heading"><div><p className="section-kicker">DATA HEALTH</p><h3 id="integrity-heading">Kondisi data booking</h3></div><span className={verification.invalid_booking_count === 0 ? "integrity-good" : "integrity-bad"}>{verification.invalid_booking_count === 0 ? "Valid" : "Perlu perhatian"}</span></div>
                <div className="integrity-large-value"><strong>{verification.consistency_percent.toLocaleString("id-ID")}%</strong><span>konsistensi data</span></div>
                <progress className="integrity-progress" value={verification.consistency_percent} max={100} aria-label={`Konsistensi data ${verification.consistency_percent} persen`}>{verification.consistency_percent}%</progress>
                <dl className="integrity-details"><div><dt>Booking tersimpan</dt><dd>{verification.total_booking_count.toLocaleString("id-ID")}</dd></div><div><dt>Booking confirmed</dt><dd>{verification.confirmed_booking_count.toLocaleString("id-ID")}</dd></div><div><dt>Booking invalid</dt><dd>{verification.invalid_booking_count.toLocaleString("id-ID")}</dd></div><div><dt>Tingkat double booking live</dt><dd>{verification.double_booking_rate_percent.toLocaleString("id-ID")}%</dd></div></dl>
                <p className="dashboard-helper">Konsistensi relasional dan pelanggaran aturan interval adalah dua metrik berbeda. Overlap tidak otomatis berarti row gagal tersimpan.</p>
              </section>

              <section className="dashboard-card room-status-card" aria-labelledby="room-status-heading">
                <div className="dashboard-card-heading"><div><p className="section-kicker">INVENTORY</p><h3 id="room-status-heading">Daftar kamar</h3></div><span className="dashboard-count">{data.rooms.length} kamar</span></div>
                <DataTable rows={data.rooms} columns={roomColumns} getRowId={(room) => room.id} searchableText={(room) => `${room.id} ${room.name} ${room.type} ${room.capacity} ${room.status}`} searchPlaceholder="Cari kode, kamar, atau tipe…" filters={roomFilters} selectable caption="Snapshot inventaris kamar" initialPageSize={10} emptyTitle="Tidak ada kamar" emptyDescription="Ubah pencarian atau filter status." />
              </section>
            </div>

            <section className="dashboard-card booking-table-card" aria-labelledby="booking-table-heading">
              <div className="dashboard-card-heading"><div><p className="section-kicker">LATEST RECORDS</p><h3 id="booking-table-heading">Reservasi terbaru</h3></div><Link className="text-link" href="/reservasi">Riwayat pengguna demo <Icon name="arrow" size={15} /></Link></div>
              <DataTable rows={data.reservations} columns={reservationColumns} getRowId={(row) => row.id} searchableText={(row) => `${row.id} ${row.guest_name} ${row.user_id} ${row.room_name} ${row.room_type} ${row.check_in} ${row.check_out} ${row.status}`} searchPlaceholder="Cari kode booking, tamu, atau kamar…" filters={reservationFilters} selectable caption="Reservasi terbaru pada snapshot penelitian" initialPageSize={10} emptyTitle="Belum ada booking" emptyDescription="Reservasi akan ditampilkan setelah data tersedia." />
              <p className="dashboard-helper">Demi menjaga eksperimen dapat direproduksi, dashboard ini hanya membaca data. Tidak tersedia tombol reset atau perubahan booking di sini.</p>
            </section>

            {verification.sample_pairs.length > 0 && <section className="dashboard-card overlap-table-card" aria-labelledby="overlap-heading"><div className="dashboard-card-heading"><div><p className="section-kicker">INTERVAL RULE</p><h3 id="overlap-heading">Contoh pasangan overlap</h3></div><span className="overlap-pill">{verification.conflict_pairs.toLocaleString("id-ID")} pasangan</span></div><DataTable rows={verification.sample_pairs} columns={pairColumns} getRowId={(pair) => `${pair.booking_a_id}-${pair.booking_b_id}`} searchableText={(pair) => `${pair.booking_a_id} ${pair.booking_b_id}`} searchPlaceholder="Cari ID booking pada pasangan…" selectable caption="Pasangan booking dengan interval overlap" initialPageSize={8} emptyTitle="Tidak ada overlap" emptyDescription="Snapshot database tidak berisi pasangan overlap." />{verification.sample_pairs_truncated && <p className="dashboard-helper">Hanya 100 contoh pertama dikembalikan oleh API verifier.</p>}</section>}
            <p className="dashboard-updated">Pemeriksaan terakhir: {updatedAt || "—"} · Data akan berubah saat booking ditambahkan atau database di-reset untuk eksperimen.</p>
          </>
        ) : null}
      </section>

      <footer className="site-footer"><div className="page-container footer-bottom"><span>Dashboard read-only · Lingkungan demo penelitian</span><Link href="/">Kembali ke halaman hotel →</Link></div></footer>
    </main>
  );
}
