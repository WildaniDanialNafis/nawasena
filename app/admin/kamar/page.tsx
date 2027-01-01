"use client";

import { readApiResponse } from "@/lib/client-api-response";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import DataTable, { type DataTableBulkAction, type DataTableColumn, type DataTableFilter } from "../data-table";
import { Icon } from "../../components/site-brand";

type Room = { id: number; name: string; type: string; capacity: number; status: string };
type RoomForm = { name: string; type: string; capacity: string; status: string };
const emptyForm: RoomForm = { name: "", type: "Standard", capacity: "2", status: "available" };
const statusName: Record<string, string> = { available: "Tersedia", maintenance: "Perawatan", unavailable: "Tidak tersedia" };

export default function AdminRoomsPage() {
  const [rooms, setRooms] = useState<Room[]>([]);
  const [form, setForm] = useState<RoomForm>(emptyForm);
  const [editing, setEditing] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [retry, setRetry] = useState(0);
  const [permissions, setPermissions] = useState<string[]>([]);
  const canCreate = permissions.includes("rooms.create");
  const canUpdate = permissions.includes("rooms.update");

  const loadRooms = useCallback(async (signal: AbortSignal) => {
    setLoading(true); setError("");
    try {
      const authResponse = await fetch("/api/auth/me", { cache: "no-store", signal });
      if (authResponse.status === 401) { window.location.replace("/login?next=%2Fadmin%2Fkamar"); return; }
      const auth = await readApiResponse(authResponse);
      if (!authResponse.ok || !auth.success || !auth.admin) throw new Error(auth.message || "Sesi tidak valid.");
      const access = Array.isArray(auth.admin.permissions) ? auth.admin.permissions as string[] : [];
      if (!access.includes("rooms.view")) { window.location.replace("/admin"); return; }
      setPermissions(access);
      const response = await fetch("/api/admin/rooms", { cache: "no-store", signal });
      const result = await readApiResponse(response);
      if (!response.ok || !result.success || !Array.isArray(result.rooms)) throw new Error(result.message || "Daftar kamar gagal dimuat.");
      setRooms(result.rooms as Room[]);
    } catch (cause) {
      if (!(cause instanceof Error && cause.name === "AbortError")) setError(cause instanceof Error ? cause.message : "Daftar kamar gagal dimuat.");
    } finally { if (!signal.aborted) setLoading(false); }
  }, []);

  useEffect(() => { const controller = new AbortController(); void loadRooms(controller.signal); return () => controller.abort(); }, [loadRooms, retry]);

  function editRoom(room: Room) {
    setEditing(room.id); setForm({ name: room.name, type: room.type, capacity: String(room.capacity), status: room.status });
    setNotice(""); setError("");
    document.getElementById("room-form-heading")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function resetForm() { setEditing(null); setForm(emptyForm); setNotice(""); setError(""); }

  async function saveRoom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    if (editing !== null && !canUpdate) { setError("Akun ini tidak memiliki izin akses rooms.update."); return; }
    if (editing === null && !canCreate) { setError("Akun ini tidak memiliki izin akses rooms.create."); return; }
    setSaving(true); setError(""); setNotice("");
    const payload = { name: form.name.trim(), type: form.type.trim(), capacity: Number(form.capacity), status: form.status };
    try {
      const response = await fetch("/api/admin/rooms", { method: editing === null ? "POST" : "PATCH", headers: { "content-type": "application/json" }, cache: "no-store", body: JSON.stringify(editing === null ? payload : { id: editing, ...payload }) });
      const result = await readApiResponse(response);
      if (response.status === 401) { window.location.replace("/login?next=%2Fadmin%2Fkamar"); return; }
      if (!response.ok || !result.success) throw new Error(result.message || "Perubahan belum tersimpan.");
      const successMessage = editing === null ? "Kamar baru berhasil ditambahkan." : "Informasi kamar berhasil diperbarui.";
      resetForm(); setNotice(successMessage); setRetry((value) => value + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Perubahan belum tersimpan."); }
    finally { setSaving(false); }
  }

  const filters = useMemo<DataTableFilter<Room>[]>(() => [
    { key: "status", label: "Status", options: [{ value: "available", label: "Tersedia" }, { value: "maintenance", label: "Perawatan" }, { value: "unavailable", label: "Tidak tersedia" }], getValue: (room) => room.status },
    { key: "type", label: "Tipe", options: [...new Set(rooms.map((room) => room.type))].sort().map((value) => ({ value, label: value })), getValue: (room) => room.type },
  ], [rooms]);
  const columns = useMemo<DataTableColumn<Room>[]>(() => [
    { key: "id", label: "ID", render: (room) => <strong>#{String(room.id).padStart(3, "0")}</strong>, sortValue: (room) => room.id, exportValue: (room) => room.id, align: "end" },
    { key: "name", label: "Nama kamar", render: (room) => <><strong>{room.name}</strong><small>Kamar #{room.id}</small></>, sortValue: (room) => room.name },
    { key: "type", label: "Tipe", render: (room) => room.type, sortValue: (room) => room.type },
    { key: "capacity", label: "Kapasitas", render: (room) => `${room.capacity} tamu`, sortValue: (room) => room.capacity, align: "end" },
    { key: "status", label: "Status operasional", render: (room) => <span className={`admin-status ${room.status === "available" ? "is-confirmed" : "is-neutral"}`}>{statusName[room.status] || room.status}</span>, sortValue: (room) => room.status },
  ], []);
  const setStatus = useCallback(async (selected: Room[], status: string): Promise<boolean> => {
    setError(""); setNotice("");
    try {
      const response = await fetch("/api/admin/rooms", { method: "PATCH", headers: { "content-type": "application/json" }, cache: "no-store", body: JSON.stringify({ ids: selected.map((room) => room.id), status }) });
      const result = await readApiResponse(response);
      if (!response.ok || !result.success) throw new Error(result.message || "Perubahan massal kamar gagal.");
      setNotice(`${selected.length} kamar berhasil diperbarui menjadi ${statusName[status].toLowerCase()}.`);
      setRetry((value) => value + 1);
      return true;
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Perubahan massal kamar gagal."); setRetry((value) => value + 1); return false; }
  }, []);
  const bulkActions = useMemo<DataTableBulkAction<Room>[]>(() => canUpdate ? [
    { key: "available", label: "Tandai tersedia", onRun: async (selected) => { if (!await setStatus(selected, "available")) throw new Error("Status kamar gagal diperbarui."); }, confirmMessage: (selected) => `Set ${selected.length} kamar menjadi tersedia?` },
    { key: "maintenance", label: "Tandai perawatan", onRun: async (selected) => { if (!await setStatus(selected, "maintenance")) throw new Error("Status kamar gagal diperbarui."); }, confirmMessage: (selected) => `Tandai ${selected.length} kamar untuk perawatan?` },
    { key: "unavailable", label: "Nonaktifkan operasional", onRun: async (selected) => { if (!await setStatus(selected, "unavailable")) throw new Error("Status kamar gagal diperbarui."); }, confirmMessage: (selected) => `Tandai ${selected.length} kamar tidak tersedia?`, destructive: true },
  ] : [], [canUpdate, setStatus]);

  return <div className="admin-page">
    <div className="admin-page-heading"><div><p className="section-kicker">INVENTARIS KAMAR</p><h1>Kelola kamar</h1><p>Kelola inventaris tanpa menghapus riwayat reservasi. Status operasional berbeda dari ketersediaan berdasarkan tanggal.</p></div><span className="admin-heading-count"><Icon name="bed" size={17} /> {rooms.length} kamar</span></div>
    {notice && <p className="admin-success" role="status">{notice}</p>}
    <div className="admin-management-grid">
      {(canCreate || canUpdate) && <section className="admin-panel-card admin-form-card" aria-labelledby="room-form-heading"><div className="admin-panel-heading"><div><p className="section-kicker">DETAIL KAMAR</p><h2 id="room-form-heading">{editing ? `Ubah kamar #${editing}` : canCreate ? "Tambah kamar" : "Pilih kamar untuk diedit"}</h2><p>Validasi nama, tipe, kapasitas, dan status dilakukan kembali di server.</p></div></div>
        {error && <p className="admin-inline-error" role="alert">{error}</p>}
        {(canCreate || editing !== null) && <form className="admin-edit-form" onSubmit={(event) => void saveRoom(event)}>
          <label>Nama kamar<input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required maxLength={120} placeholder="Contoh: Kamar 601" /></label>
          <label>Tipe kamar<select value={form.type} onChange={(event) => setForm({ ...form, type: event.target.value })}><option>Standard</option><option>Superior</option><option>Deluxe</option><option>Suite</option><option>Family</option><option>Executive</option><option>Presidential</option></select></label>
          <label>Kapasitas tamu<input type="number" value={form.capacity} onChange={(event) => setForm({ ...form, capacity: event.target.value })} min={1} max={20} required /></label>
          <label>Status kamar<select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}><option value="available">Tersedia</option><option value="maintenance">Perawatan</option><option value="unavailable">Tidak tersedia</option></select></label>
          <div className="admin-form-actions"><button className="button button-primary" type="submit" disabled={saving || (editing !== null ? !canUpdate : !canCreate)}>{saving ? <><span className="button-spinner" /> Menyimpan…</> : editing ? "Simpan perubahan" : "Tambahkan kamar"}</button>{editing !== null && <button className="button button-outline" type="button" onClick={resetForm} disabled={saving}>Batal edit</button>}</div>
        </form>}
      </section>}
      <section className="admin-panel-card admin-room-list-card"><div className="admin-panel-heading"><div><p className="section-kicker">DAFTAR KAMAR SAAT INI</p><h2>Daftar kamar</h2><p>Pencarian, filter tipe dan status, pengurutan, pembagian halaman, ekspor CSV, serta tindakan massal.</p></div><button className="admin-icon-button" type="button" onClick={() => setRetry((value) => value + 1)} aria-label="Muat ulang daftar kamar"><Icon name="clock" size={16} /></button></div>
        <DataTable rows={rooms} columns={columns} getRowId={(room) => room.id} searchableText={(room) => `${room.id} ${room.name} ${room.type} ${room.capacity} ${room.status}`} searchPlaceholder="Cari kode, nama, tipe, atau kapasitas…" filters={filters} bulkActions={bulkActions} renderRowActions={canUpdate ? (room) => <div><button type="button" onClick={() => editRoom(room)}>Edit</button></div> : undefined} loading={loading} error={error && !rooms.length ? error : ""} onRetry={() => setRetry((value) => value + 1)} caption="Inventaris kamar hotel" initialPageSize={10} emptyTitle="Belum ada kamar" emptyDescription="Ubah pencarian atau filter untuk menemukan kamar." />
        <p className="admin-helper-text">Kamar yang mempunyai relasi reservasi tidak dihapus permanen agar riwayat tetap tersimpan. Gunakan status operasional untuk menonaktifkan kamar.</p>
      </section>
    </div>
  </div>;
}
