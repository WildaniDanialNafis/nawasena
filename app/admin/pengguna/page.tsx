"use client";

import { readApiResponse } from "@/lib/client-api-response";
import { useEffect, useMemo, useState } from "react";
import DataTable, { type DataTableColumn, type DataTableFilter } from "../data-table";
import { Icon } from "../../components/site-brand";

type GuestUser = { id: number; name: string; email: string; booking_count: number; confirmed_count: number };

export default function AdminUsersPage() {
  const [users, setUsers] = useState<GuestUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState<GuestUser | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/admin/users", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const result = await readApiResponse(response);
        if (response.status === 401) { window.location.replace("/login?next=%2Fadmin%2Fpengguna"); return; }
        if (response.status === 403) { window.location.replace("/admin"); return; }
        if (!response.ok || !result.success || !Array.isArray(result.users)) throw new Error(result.message || "Daftar pengguna belum dapat dimuat.");
        setUsers(result.users as GuestUser[]);
      })
      .catch((cause: unknown) => { if (!(cause instanceof Error && cause.name === "AbortError")) setError(cause instanceof Error ? cause.message : "Daftar pengguna belum dapat dimuat."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [retry]);

  const filters = useMemo<DataTableFilter<GuestUser>[]>(() => [
    { key: "booking_activity", label: "Aktivitas reservasi", options: [{ value: "with-booking", label: "Pernah memesan" }, { value: "none", label: "Belum memesan" }], getValue: (user) => Number(user.booking_count) > 0 ? "with-booking" : "none" },
  ], []);
  const columns = useMemo<DataTableColumn<GuestUser>[]>(() => [
    { key: "id", label: "ID", render: (user) => <strong>#{user.id}</strong>, sortValue: (user) => user.id, exportValue: (user) => user.id },
    { key: "name", label: "Nama pengguna", render: (user) => <span className="admin-user-cell"><span className="admin-user-avatar">{user.name.trim().charAt(0).toUpperCase() || "U"}</span><span><strong>{user.name}</strong><small>ID pengguna #{user.id}</small></span></span>, sortValue: (user) => user.name },
    { key: "email", label: "Email", render: (user) => user.email, sortValue: (user) => user.email },
    { key: "booking_count", label: "Total reservasi", render: (user) => Number(user.booking_count || 0), sortValue: (user) => Number(user.booking_count || 0), align: "end" },
    { key: "confirmed_count", label: "Dikonfirmasi", render: (user) => Number(user.confirmed_count || 0), sortValue: (user) => Number(user.confirmed_count || 0), align: "end" },
  ], []);

  return <div className="admin-page">
    <div className="admin-page-heading"><div><p className="section-kicker">DAFTAR PENGGUNA</p><h1>Daftar pengguna</h1><p>Direktori pengguna uji dan ringkasan aktivitas reservasi. Akun internal dikelola pada halaman Peran dan izin akses.</p></div><button type="button" className="button button-outline admin-refresh" onClick={() => { setLoading(true); setError(""); setRetry((value) => value + 1); }} disabled={loading}><Icon name="clock" size={16} /> Perbarui data</button></div>
    {error && <p className="admin-inline-error" role="alert">{error}</p>}
    <section className="admin-panel-card"><div className="admin-panel-heading"><div><p className="section-kicker">DAFTAR PENGGUNA</p><h2>{users.length.toLocaleString("id-ID")} pengguna</h2><p>Gunakan pencarian, filter aktivitas, pengurutan, pembagian halaman, pemilihan baris, dan ekspor CSV.</p></div></div>
      <DataTable rows={users} columns={columns} getRowId={(user) => user.id} searchableText={(user) => `${user.id} ${user.name} ${user.email} ${user.booking_count} ${user.confirmed_count}`} searchPlaceholder="Cari nama, email, ID, atau jumlah reservasi…" filters={filters} selectable loading={loading} error={error && !users.length ? error : ""} onRetry={() => { setLoading(true); setError(""); setRetry((value) => value + 1); }} renderRowActions={(user) => <div><button type="button" onClick={() => setSelected(user)}>Detail</button></div>} caption="Direktori pengguna tamu uji" initialPageSize={10} emptyTitle="Tidak ada pengguna yang cocok" emptyDescription="Ubah pencarian atau penyaringan aktivitas reservasi." />
      <p className="admin-helper-text">Data ini mencakup pengguna sintetis yang digunakan oleh eksperimen. Akun internal @nawasena.com tidak ditampilkan di sini. Hapus permanen tidak disediakan karena reservasi memiliki relasi historis ke pengguna.</p>
    </section>
    {selected && <div className="data-table-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelected(null); }}><section className="data-table-modal" role="dialog" aria-modal="true" aria-labelledby="guest-detail-heading"><div className="data-table-modal-heading"><div><p className="section-kicker">PROFIL PENGGUNA</p><h2 id="guest-detail-heading">{selected.name}</h2></div><button type="button" className="admin-icon-button" aria-label="Tutup detail pengguna" onClick={() => setSelected(null)}>×</button></div><dl className="data-table-detail-grid"><div><dt>ID pengguna</dt><dd>#{selected.id}</dd></div><div><dt>Email</dt><dd>{selected.email}</dd></div><div><dt>Total reservasi</dt><dd>{Number(selected.booking_count || 0)}</dd></div><div><dt>Reservasi dikonfirmasi</dt><dd>{Number(selected.confirmed_count || 0)}</dd></div></dl><div className="admin-form-actions"><button type="button" className="button button-outline" onClick={() => setSelected(null)}>Tutup</button><a className="button button-primary" href={`/admin/reservasi?guest=${encodeURIComponent(selected.email)}`}>Buka reservasi tamu</a></div></section></div>}
  </div>;
}
