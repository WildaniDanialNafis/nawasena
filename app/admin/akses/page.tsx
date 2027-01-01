"use client";

import { readApiResponse } from "@/lib/client-api-response";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import DataTable, { type DataTableBulkAction, type DataTableColumn, type DataTableFilter } from "../data-table";
import { Icon } from "../../components/site-brand";
import { useUIState } from "../../components/ui-state-provider";

type InternalUser = { id: number; name: string; email: string; status: string; roles: string[] };
type Permission = { id?: number; code: string; name: string; description: string; status: string };
type Role = { id: number; code: string; name: string; description: string; status: string; permissions: string[]; user_count?: number; created_at?: string | null };
type Capability = { can_assign_roles: boolean; can_create_users: boolean; can_update_users: boolean; can_manage_roles: boolean; can_manage_permissions: boolean };
type AccessData = { users: InternalUser[]; roles: Role[]; permissions: Permission[]; capabilities: Capability; current_admin_id: number };
type RoleForm = { id: number | null; code: string; name: string; description: string; status: string };
const emptyRoleForm: RoleForm = { id: null, code: "", name: "", description: "", status: "active" };
const EMPTY_PERMISSION_CODES: string[] = [];

type ResetTarget = { id: number; name: string; email: string };

export default function AdminAccessPage() {
  const { confirm, notify } = useUIState();
  const [data, setData] = useState<AccessData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [selectedRoleForAssignment, setSelectedRoleForAssignment] = useState("front_desk");
  const [selectedMatrixRole, setSelectedMatrixRole] = useState("");
  const [roleForm, setRoleForm] = useState<RoleForm>(emptyRoleForm);
  const [resetTarget, setResetTarget] = useState<ResetTarget | null>(null);
  const [resetPassword, setResetPassword] = useState("");
  const [createUser, setCreateUser] = useState({ name: "", email: "", password: "", role_code: "front_desk" });
  const [userFormOpen, setUserFormOpen] = useState(false);
  const [roleFormOpen, setRoleFormOpen] = useState(false);

  const load = useCallback(async (signal: AbortSignal) => {
    setLoading(true); setError("");
    try {
      const [accessResponse, rolesResponse] = await Promise.all([
        fetch("/api/admin/access", { cache: "no-store", signal }),
        fetch("/api/admin/roles", { cache: "no-store", signal }),
      ]);
      const access = await readApiResponse(accessResponse);
      if (accessResponse.status === 401 || rolesResponse.status === 401) { window.location.replace("/login?next=%2Fadmin%2Fakses"); return; }
      if (accessResponse.status === 403 && rolesResponse.status === 403) { window.location.replace("/admin"); return; }
      const roleResult = await readApiResponse(rolesResponse);
      if (!accessResponse.ok || !access.success) throw new Error(access.message || "Daftar akun belum dapat dimuat.");
      if (!rolesResponse.ok || !roleResult.success) throw new Error(roleResult.message || "Katalog role dan permission belum dapat dimuat.");
      const roles = roleResult.roles as Role[];
      const permissions = roleResult.permissions as Permission[];
      setData({ ...access, roles, permissions } as AccessData);
      setSelectedRoleForAssignment((current) => roles.some((role) => role.code === current && role.status === "active") ? current : roles.find((role) => role.status === "active")?.code ?? "");
      setSelectedMatrixRole((current) => roles.some((role) => role.code === current) ? current : roles[0]?.code ?? "");
    } catch (cause) {
      if (!(cause instanceof Error && cause.name === "AbortError")) setError(cause instanceof Error ? cause.message : "Data akses belum dapat dimuat.");
    } finally { if (!signal.aborted) setLoading(false); }
  }, []);

  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); }, [load, retry]);
  const capabilities = data?.capabilities;
  const assignableRoles = useMemo(() => (data?.roles ?? []).filter((role) => role.status === "active"), [data]);
  const matrixRole = data?.roles.find((role) => role.code === selectedMatrixRole);
  const matrixPermissions = matrixRole?.permissions ?? EMPTY_PERMISSION_CODES;

  const postAccess = useCallback(async (payload: Record<string, unknown>, successMessage?: string): Promise<boolean> => {
    if (saving) return false;
    setSaving(true); setError("");
    try {
      const response = await fetch("/api/admin/access", { method: "POST", headers: { "content-type": "application/json" }, cache: "no-store", body: JSON.stringify(payload) });
      const result = await readApiResponse(response);
      if (response.status === 401) { window.location.replace("/login?next=%2Fadmin%2Fakses"); return false; }
      if (!response.ok || !result.success) throw new Error(result.message || "Perubahan akses belum berhasil disimpan.");
      notify(successMessage || result.message || "Perubahan berhasil disimpan.", "success");
      setRetry((value) => value + 1);
      return true;
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Perubahan akses belum berhasil disimpan."); return false; }
    finally { setSaving(false); }
  }, [saving, notify]);

  const assignRole = useCallback(async (userIds: number[], roleCode: string, action: "assign" | "revoke"): Promise<boolean> => {
    if (!userIds.length || !roleCode) return false;
    return postAccess({ action, user_ids: userIds, role_code: roleCode });
  }, [postAccess]);

  async function createInternalUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const done = await postAccess({ action: "create_user", ...createUser }, "Akun internal berhasil dibuat dan role diberikan.");
    if (done) { setCreateUser({ name: "", email: "", password: "", role_code: selectedRoleForAssignment || "front_desk" }); setUserFormOpen(false); }
  }

  async function changeUserStatus(user: InternalUser) {
    const nextStatus = user.status === "active" ? "disabled" : "active";
    const promptMessage = nextStatus === "disabled"
      ? `Nonaktifkan akun ${user.email}? Sesi aktif akun akan dicabut, tetapi riwayat audit tetap dipertahankan.`
      : `Aktifkan kembali akun ${user.email}?`;
    const accepted = await confirm({
      title: nextStatus === "disabled" ? "Nonaktifkan akun?" : "Aktifkan kembali akun?",
      description: promptMessage,
      confirmLabel: nextStatus === "disabled" ? "Nonaktifkan akun" : "Aktifkan akun",
      cancelLabel: "Jangan ubah",
      destructive: nextStatus === "disabled",
    });
    if (!accepted) return;
    await postAccess({ action: "set_status", user_id: user.id, status: nextStatus });
  }

  async function submitResetPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!resetTarget) return;
    const done = await postAccess({ action: "reset_password", user_id: resetTarget.id, password: resetPassword }, "Password akun diperbarui dan seluruh sesi sebelumnya dicabut.");
    if (done) { setResetTarget(null); setResetPassword(""); }
  }

  async function saveRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const payload = roleForm.id === null
      ? { action: "create", code: roleForm.code.trim().toLowerCase(), name: roleForm.name.trim(), description: roleForm.description.trim(), permission_codes: [] }
      : { action: "update", id: roleForm.id, name: roleForm.name.trim(), description: roleForm.description.trim(), status: roleForm.status };
    if (saving) return;
    setSaving(true); setError("");
    try {
      const response = await fetch("/api/admin/roles", { method: "POST", headers: { "content-type": "application/json" }, cache: "no-store", body: JSON.stringify(payload) });
      const result = await readApiResponse(response);
      if (response.status === 401) { window.location.replace("/login?next=%2Fadmin%2Fakses"); return; }
      if (!response.ok || !result.success) throw new Error(result.message || "Role belum berhasil disimpan.");
      notify(result.message || "Role berhasil disimpan.", "success");
      setRoleFormOpen(false); setRoleForm(emptyRoleForm); setRetry((value) => value + 1);
      if (roleForm.id === null) setSelectedMatrixRole(roleForm.code.trim().toLowerCase());
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Role belum berhasil disimpan."); }
    finally { setSaving(false); }
  }

  function editRole(role: Role) {
    setRoleForm({ id: role.id, code: role.code, name: role.name, description: role.description, status: role.status });
    setRoleFormOpen(true); setSelectedMatrixRole(role.code);
    document.getElementById("role-form-heading")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const updateRoleStatus = useCallback(async (roles: Role[], status: "active" | "disabled"): Promise<boolean> => {
    setSaving(true); setError("");
    try {
      const response = await fetch("/api/admin/roles", { method: "POST", headers: { "content-type": "application/json" }, cache: "no-store", body: JSON.stringify({ action: "bulk_status", ids: roles.map((role) => role.id), status }) });
      const result = await readApiResponse(response);
      if (!response.ok || !result.success) throw new Error(result.message || "Perubahan status role gagal.");
      notify(result.message || `${roles.length} role berhasil diperbarui.`, "success"); setRetry((value) => value + 1); return true;
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Perubahan status role gagal."); setRetry((value) => value + 1); return false; }
    finally { setSaving(false); }
  }, [notify]);

  const setRolePermissions = useCallback(async (permissionCodes: string[]): Promise<boolean> => {
    if (!matrixRole || !capabilities?.can_manage_permissions || matrixRole.code === "super_admin") return false;
    setSaving(true); setError("");
    try {
      const response = await fetch("/api/admin/roles", { method: "POST", headers: { "content-type": "application/json" }, cache: "no-store", body: JSON.stringify({ action: "update", id: matrixRole.id, permission_codes: [...new Set(permissionCodes)] }) });
      const result = await readApiResponse(response);
      if (response.status === 401) { window.location.replace("/login?next=%2Fadmin%2Fakses"); return false; }
      if (!response.ok || !result.success) throw new Error(result.message || "Permission role gagal diperbarui.");
      notify(result.message || "Permission role diperbarui.", "success"); setRetry((value) => value + 1); return true;
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Permission role gagal diperbarui."); return false; }
    finally { setSaving(false); }
  }, [matrixRole, capabilities, notify]);

  const userFilters = useMemo<DataTableFilter<InternalUser>[]>(() => [
    { key: "status", label: "Status akun", options: [{ value: "active", label: "Aktif" }, { value: "disabled", label: "Nonaktif" }], getValue: (user) => user.status },
    { key: "role", label: "Role", options: [...new Set((data?.users ?? []).flatMap((user) => user.roles))].sort().map((code) => ({ value: code, label: data?.roles.find((role) => role.code === code)?.name ?? code })), getValue: (user) => user.roles[0] ?? "none", matches: (user, selected) => user.roles.includes(selected) },
  ], [data]);
  const userColumns = useMemo<DataTableColumn<InternalUser>[]>(() => [
    { key: "id", label: "ID", render: (user) => <strong>#{user.id}</strong>, sortValue: (user) => user.id, exportValue: (user) => user.id },
    { key: "account", label: "Akun internal", render: (user) => <><strong>{user.name}</strong><small>{user.email}</small></>, sortValue: (user) => user.name, exportValue: (user) => `${user.name} <${user.email}>` },
    { key: "status", label: "Status", render: (user) => <span className={`admin-status ${user.status === "active" ? "is-confirmed" : "is-cancelled"}`}>{user.status === "active" ? "Aktif" : "Nonaktif"}</span>, sortValue: (user) => user.status },
    { key: "roles", label: "Role", render: (user) => user.roles.length ? <span>{user.roles.map((code) => data?.roles.find((role) => role.code === code)?.name ?? code).join(", ")}</span> : <span className="admin-status is-neutral">Belum ada role</span>, sortValue: (user) => user.roles.join(","), exportValue: (user) => user.roles.join("; ") },
    { key: "permissions", label: "Jumlah permission", render: (user) => [...new Set(user.roles.flatMap((code) => data?.roles.find((role) => role.code === code)?.permissions ?? []))].length, sortValue: (user) => [...new Set(user.roles.flatMap((code) => data?.roles.find((role) => role.code === code)?.permissions ?? []))].length, align: "end" },
  ], [data]);
  const userBulkActions = useMemo<DataTableBulkAction<InternalUser>[]>(() => {
    const actions: DataTableBulkAction<InternalUser>[] = [];
    if (capabilities?.can_update_users) {
      actions.push(
        { key: "enable-users", label: "Aktifkan akun", confirmMessage: (users) => `Aktifkan ${users.filter((user) => user.status !== "active" && user.id !== data?.current_admin_id).length} akun terpilih?`, onRun: async (users) => {
          const targets = users.filter((user) => user.status !== "active" && user.id !== data?.current_admin_id);
          if (!targets.length) throw new Error("Pilih akun nonaktif selain akun yang sedang digunakan.");
          if (!await postAccess({ action: "bulk_status", user_ids: targets.map((user) => user.id), status: "active" })) throw new Error("Aktivasi akun massal gagal.");
        } },
        { key: "disable-users", label: "Nonaktifkan akun", destructive: true, confirmMessage: (users) => `Nonaktifkan ${users.filter((user) => user.status === "active" && user.id !== data?.current_admin_id).length} akun terpilih selain akun yang sedang digunakan? Sesi mereka akan dicabut.`, onRun: async (users) => {
          const targets = users.filter((user) => user.status === "active" && user.id !== data?.current_admin_id);
          if (!targets.length) throw new Error("Pilih akun aktif selain akun yang sedang digunakan.");
          if (!await postAccess({ action: "bulk_status", user_ids: targets.map((user) => user.id), status: "disabled" })) throw new Error("Penonaktifan akun massal gagal.");
        } },
      );
    }
    if (capabilities?.can_assign_roles) {
      actions.push(
        { key: "assign-role", label: `Berikan peran ${selectedRoleForAssignment || "pilihan"}`, disabled: !selectedRoleForAssignment || !assignableRoles.some((role) => role.code === selectedRoleForAssignment), confirmMessage: (users) => `Berikan peran ${selectedRoleForAssignment} kepada ${users.length} akun terpilih yang aktif?`, onRun: async (users) => { if (!await assignRole(users.map((user) => user.id), selectedRoleForAssignment, "assign")) throw new Error("Penetapan peran massal gagal."); } },
        { key: "revoke-role", label: `Cabut ${selectedRoleForAssignment || "role"}`, destructive: true, disabled: !selectedRoleForAssignment, confirmMessage: (users) => `Cabut role ${selectedRoleForAssignment} dari ${users.length} akun terpilih yang aktif?`, onRun: async (users) => { if (!await assignRole(users.map((user) => user.id), selectedRoleForAssignment, "revoke")) throw new Error("Pencabutan role massal gagal."); } },
      );
    }
    return actions;
  }, [capabilities, selectedRoleForAssignment, assignableRoles, data?.current_admin_id, postAccess, assignRole]);
  const roleColumns = useMemo<DataTableColumn<Role>[]>(() => [
    { key: "name", label: "Role", render: (role) => <><strong>{role.name}</strong><small><code>{role.code}</code></small></>, sortValue: (role) => role.name, exportValue: (role) => role.code },
    { key: "description", label: "Deskripsi", render: (role) => <span className="data-table-wrap-cell">{role.description || "—"}</span>, sortValue: (role) => role.description },
    { key: "status", label: "Status", render: (role) => <span className={`admin-status ${role.status === "active" ? "is-confirmed" : "is-cancelled"}`}>{role.status === "active" ? "Aktif" : "Nonaktif"}</span>, sortValue: (role) => role.status },
    { key: "user_count", label: "Pengguna", render: (role) => Number(role.user_count ?? 0), sortValue: (role) => Number(role.user_count ?? 0), align: "end" },
    { key: "permission_count", label: "Permission", render: (role) => role.permissions.length, sortValue: (role) => role.permissions.length, align: "end" },
  ], []);
  const roleFilters = useMemo<DataTableFilter<Role>[]>(() => [
    { key: "status", label: "Status", options: [{ value: "active", label: "Aktif" }, { value: "disabled", label: "Nonaktif" }], getValue: (role) => role.status },
  ], []);
  const roleBulkActions = useMemo<DataTableBulkAction<Role>[]>(() => capabilities?.can_manage_roles ? [
    { key: "enable", label: "Aktifkan terpilih", onRun: async (selected) => { if (!await updateRoleStatus(selected, "active")) throw new Error("Status role massal gagal."); }, confirmMessage: (selected) => `Aktifkan ${selected.filter((role) => role.status !== "active").length} role terpilih?` },
    { key: "disable", label: "Nonaktifkan terpilih", destructive: true, onRun: async (selected) => { const eligible = selected.filter((role) => role.code !== "super_admin"); if (!eligible.length) throw new Error("Role super_admin tidak dapat dinonaktifkan."); if (!await updateRoleStatus(eligible, "disabled")) throw new Error("Status role massal gagal."); }, confirmMessage: (selected) => `Nonaktifkan ${selected.filter((role) => role.code !== "super_admin").length} role terpilih? Role super_admin akan dilewati dan tetap aktif.` },
  ] : [], [capabilities, updateRoleStatus]);
  const permissionColumns = useMemo<DataTableColumn<Permission>[]>(() => [
    { key: "code", label: "Kode hak akses", render: (permission) => <code>{permission.code}</code>, sortValue: (permission) => permission.code },
    { key: "name", label: "Permission", render: (permission) => <><strong>{permission.name}</strong><small>{permission.description}</small></>, sortValue: (permission) => permission.name },
    { key: "status", label: "Status", render: (permission) => <span className={`admin-status ${permission.status === "active" ? "is-confirmed" : "is-neutral"}`}>{permission.status === "active" ? "Aktif" : "Nonaktif"}</span>, sortValue: (permission) => permission.status },
    { key: "assigned", label: "Pada role terpilih", render: (permission) => <label className="permission-assignment-toggle"><input type="checkbox" checked={matrixPermissions.includes(permission.code)} disabled={!capabilities?.can_manage_permissions || !matrixRole || matrixRole.code === "super_admin" || permission.status !== "active" || saving} onChange={(event) => { const next = event.target.checked ? [...matrixPermissions, permission.code] : matrixPermissions.filter((code) => code !== permission.code); void setRolePermissions(next); }} /><span>{matrixPermissions.includes(permission.code) ? "Diberikan" : "Tidak diberikan"}</span></label>, sortValue: (permission) => matrixPermissions.includes(permission.code) ? 1 : 0, exportValue: (permission) => matrixPermissions.includes(permission.code) ? "assigned" : "not_assigned" },
  ], [matrixPermissions, matrixRole, capabilities, saving, setRolePermissions]);
  const permissionFilters = useMemo<DataTableFilter<Permission>[]>(() => [
    { key: "status", label: "Status", options: [{ value: "active", label: "Aktif" }, { value: "disabled", label: "Nonaktif" }], getValue: (permission) => permission.status },
  ], []);
  const permissionBulkActions = useMemo<DataTableBulkAction<Permission>[]>(() => capabilities?.can_manage_permissions && matrixRole && matrixRole.code !== "super_admin" ? [
    { key: "grant", label: "Berikan hak akses pada peran terpilih", confirmMessage: (selected) => `Berikan ${selected.filter((item) => item.status === "active").length} permission kepada role ${matrixRole.code}?`, onRun: async (selected) => { if (!await setRolePermissions([...new Set([...matrixPermissions, ...selected.filter((item) => item.status === "active").map((item) => item.code)])])) throw new Error("Pemberian permission massal gagal."); } },
    { key: "revoke", label: "Cabut hak akses pada peran terpilih", destructive: true, confirmMessage: (selected) => `Cabut ${selected.length} permission dari role ${matrixRole.code}?`, onRun: async (selected) => { if (!await setRolePermissions(matrixPermissions.filter((code) => !selected.some((item) => item.code === code)))) throw new Error("Pencabutan permission massal gagal."); } },
  ] : [], [capabilities, matrixRole, matrixPermissions, setRolePermissions]);

  return <div className="admin-page">
    <div className="admin-page-heading"><div><p className="section-kicker">PENGELOLAAN AKUN DAN HAK AKSES</p><h1>Peran dan hak akses</h1><p>Kelola akun internal, penetapan peran, hak akses, dan status akun dari basis data.</p></div><button type="button" className="button button-outline admin-refresh" onClick={() => setRetry((value) => value + 1)} disabled={loading}><Icon name="clock" size={16} /> Perbarui data</button></div>
    {error && <p className="admin-inline-error" role="alert">{error}</p>}

    {capabilities?.can_create_users && <section className="admin-panel-card"><div className="admin-panel-heading"><div><p className="section-kicker">AKUN INTERNAL</p><h2>Buat akun internal</h2><p>Hanya alamat @nawasena.com. Kata sandi disimpan dalam bentuk hash dan tidak dapat dibaca kembali.</p></div><button type="button" className="button button-outline" onClick={() => setUserFormOpen((value) => !value)}>{userFormOpen ? "Tutup formulir" : "Tambah akun"}</button></div>
      {userFormOpen && <form className="admin-form-grid" onSubmit={(event) => void createInternalUser(event)}>
        <label className="admin-field"><span>Nama lengkap</span><input value={createUser.name} onChange={(event) => setCreateUser({ ...createUser, name: event.target.value })} required maxLength={120} /></label>
        <label className="admin-field"><span>Email internal</span><input type="email" value={createUser.email} onChange={(event) => setCreateUser({ ...createUser, email: event.target.value.toLowerCase() })} required pattern="[^\s@]+@nawasena\.com" placeholder="nama@nawasena.com" /></label>
        <label className="admin-field"><span>Password awal</span><input type="password" value={createUser.password} onChange={(event) => setCreateUser({ ...createUser, password: event.target.value })} minLength={14} maxLength={1024} required autoComplete="new-password" /><small>Minimal 14 karakter, unik, dan dibagikan ke staf melalui kanal aman.</small></label>
        <label className="admin-field"><span>Role awal</span><select value={createUser.role_code} onChange={(event) => setCreateUser({ ...createUser, role_code: event.target.value })}>{assignableRoles.map((role) => <option key={role.code} value={role.code}>{role.name}</option>)}</select></label>
        <div className="admin-form-actions"><button type="submit" className="button button-primary" disabled={saving}>{saving ? "Membuat akun…" : "Buat akun internal"}</button><button type="button" className="button button-outline" onClick={() => setUserFormOpen(false)} disabled={saving}>Batal</button></div>
      </form>}
    </section>}

    <section className="admin-panel-card"><div className="admin-panel-heading"><div><p className="section-kicker">DAFTAR AKUN INTERNAL</p><h2>{data?.users.length ?? 0} akun internal</h2><p>Pencarian, filter status/peran, pengurutan, halaman data, ekspor CSV, penetapan peran massal, status akun, dan pengaturan ulang kata sandi.</p></div></div>
      <DataTable key={`internal-users-${selectedRoleForAssignment}`} rows={data?.users ?? []} columns={userColumns} getRowId={(user) => user.id} searchableText={(user) => `${user.id} ${user.name} ${user.email} ${user.status} ${user.roles.join(" ")}`} searchPlaceholder="Cari nama, email, ID, atau role…" filters={userFilters} toolbarEnd={capabilities?.can_assign_roles ? <label className="data-table-filter"><span>Role untuk aksi massal</span><select value={selectedRoleForAssignment} onChange={(event) => setSelectedRoleForAssignment(event.target.value)}>{assignableRoles.map((role) => <option key={role.code} value={role.code}>{role.name}</option>)}</select></label> : null} bulkActions={userBulkActions} renderRowActions={(user) => <div>{capabilities?.can_update_users && user.id !== data?.current_admin_id && <button type="button" onClick={() => void changeUserStatus(user)}>{user.status === "active" ? "Nonaktifkan" : "Aktifkan"}</button>}{capabilities?.can_update_users && user.id !== data?.current_admin_id && <button type="button" onClick={() => { setResetTarget({ id: user.id, name: user.name, email: user.email }); setResetPassword(""); }}>Atur ulang kata sandi</button>}</div>} loading={loading} error={error && !data?.users.length ? error : ""} onRetry={() => setRetry((value) => value + 1)} caption="Akun internal Nawasena Stay" initialPageSize={10} emptyTitle="Belum ada akun internal" emptyDescription="Coba hapus filter atau buat akun internal baru." />
      <p className="admin-helper-text">Akun dinonaktifkan, bukan dihapus. Sesi dicabut saat akun dinonaktifkan atau password direset. Role super_admin aktif terakhir dilindungi dari penonaktifan dan pencabutan.</p>
    </section>

    {(capabilities?.can_manage_roles || capabilities?.can_manage_permissions) && <section className="admin-panel-card"><div className="admin-panel-heading"><div><p className="section-kicker">DAFTAR ROLE</p><h2>Definisi role</h2><p>Peran nonaktif tidak memberikan hak akses. Peran super_admin beserta seluruh hak aksesnya dikunci untuk mencegah hilangnya akses administratif.</p></div>{capabilities.can_manage_roles && <button className="button button-outline" type="button" onClick={() => { setRoleForm(emptyRoleForm); setRoleFormOpen((value) => !value); }}>{roleFormOpen ? "Tutup formulir" : "Buat peran"}</button>}</div>
      {roleFormOpen && capabilities.can_manage_roles && <form className="admin-form-grid role-editor-form" onSubmit={(event) => void saveRole(event)}><div className="admin-field-preview"><strong id="role-form-heading">{roleForm.id === null ? "Peran baru" : `Ubah peran: ${roleForm.code}`}</strong><span>Kode peran harus menggunakan huruf kecil dan garis bawah, sepanjang 3–60 karakter. Atur izinnya melalui matriks di bawah.</span></div>
        {roleForm.id === null && <label className="admin-field"><span>Kode role</span><input value={roleForm.code} onChange={(event) => setRoleForm({ ...roleForm, code: event.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_") })} required minLength={3} maxLength={60} pattern="[a-z][a-z0-9_]{2,59}" placeholder="contoh: auditor_internal" /></label>}
        <label className="admin-field"><span>Nama role</span><input value={roleForm.name} onChange={(event) => setRoleForm({ ...roleForm, name: event.target.value })} required maxLength={100} disabled={roleForm.code === "super_admin"} /></label>
        <label className="admin-field"><span>Deskripsi</span><input value={roleForm.description} onChange={(event) => setRoleForm({ ...roleForm, description: event.target.value })} maxLength={255} disabled={roleForm.code === "super_admin"} /></label>
        {roleForm.id !== null && <label className="admin-field"><span>Status role</span><select value={roleForm.status} onChange={(event) => setRoleForm({ ...roleForm, status: event.target.value })} disabled={roleForm.code === "super_admin"}><option value="active">Aktif</option><option value="disabled">Nonaktif</option></select></label>}
        <div className="admin-form-actions"><button className="button button-primary" type="submit" disabled={saving || !roleForm.name.trim()}>{saving ? "Menyimpan…" : roleForm.id === null ? "Buat peran" : "Simpan perubahan"}</button><button type="button" className="button button-outline" disabled={saving} onClick={() => { setRoleForm(emptyRoleForm); setRoleFormOpen(false); }}>Batal</button></div>
      </form>}
      <DataTable rows={data?.roles ?? []} columns={roleColumns} getRowId={(role) => role.id} searchableText={(role) => `${role.code} ${role.name} ${role.description} ${role.status} ${role.permissions.join(" ")}`} searchPlaceholder="Cari kode peran, nama, atau hak akses…" filters={roleFilters} bulkActions={roleBulkActions} renderRowActions={capabilities?.can_manage_roles ? (role) => <div>{role.code !== "super_admin" && <button type="button" onClick={() => editRole(role)}>Edit</button>}<button type="button" onClick={() => setSelectedMatrixRole(role.code)}>Permission</button></div> : (role) => <div><button type="button" onClick={() => setSelectedMatrixRole(role.code)}>Permission</button></div>} loading={loading} error={error && !data?.roles.length ? error : ""} onRetry={() => setRetry((value) => value + 1)} caption="Katalog role" initialPageSize={10} emptyTitle="Belum ada role" emptyDescription="Role akan muncul setelah katalog RBAC disiapkan." />
    </section>}

    {capabilities?.can_manage_permissions && <section className="admin-panel-card"><div className="admin-panel-heading"><div><p className="section-kicker">MATRIKS HAK AKSES</p><h2>Hak akses per role</h2><p>Permission diubah pada role terpilih. Perubahan memengaruhi otorisasi pada permintaan berikutnya.</p></div></div>
      <label className="admin-field permission-role-select"><span>Peran yang sedang dikelola</span><select value={selectedMatrixRole} onChange={(event) => setSelectedMatrixRole(event.target.value)}>{(data?.roles ?? []).map((role) => <option key={role.code} value={role.code}>{role.name} · {role.status === "active" ? "aktif" : "nonaktif"}</option>)}</select></label>
      {matrixRole?.code === "super_admin" && <p className="admin-research-note"><Icon name="shield" size={17} /><span><strong>Peran sistem terlindungi.</strong> Super admin selalu memiliki seluruh permission aktif dan tidak dapat diubah melalui matriks ini.</span></p>}
      <DataTable key={`permission-matrix-${matrixRole?.code ?? "none"}`} rows={data?.permissions ?? []} columns={permissionColumns} getRowId={(permission) => permission.code} searchableText={(permission) => `${permission.code} ${permission.name} ${permission.description}`} searchPlaceholder="Cari kode hak akses atau deskripsi…" filters={permissionFilters} bulkActions={permissionBulkActions} loading={loading} error={error && !data?.permissions.length ? error : ""} onRetry={() => setRetry((value) => value + 1)} caption={`Permission untuk role ${matrixRole?.code ?? ""}`} initialPageSize={15} emptyTitle="Permission tidak ditemukan" emptyDescription="Ubah pencarian atau filter status." />
      <p className="admin-helper-text">Untuk mencegah eskalasi hak akses, hanya akun dengan izin <code>permissions.manage</code> yang dapat mengubah matriks. Super admin dicadangkan sebagai jalur pemulihan akses.</p>
    </section>}

    {resetTarget && <div className="data-table-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setResetTarget(null); }}><section className="data-table-modal" role="dialog" aria-modal="true" aria-labelledby="reset-user-password-heading"><div className="data-table-modal-heading"><div><p className="section-kicker">KEAMANAN AKUN</p><h2 id="reset-user-password-heading">Atur ulang kata sandi</h2></div><button type="button" className="admin-icon-button" aria-label="Tutup pengaturan ulang kata sandi" disabled={saving} onClick={() => setResetTarget(null)}>×</button></div><p className="data-table-modal-copy">Akun: <strong>{resetTarget.name}</strong> · {resetTarget.email}. Seluruh sesi lama akan dicabut setelah kata sandi berubah.</p><form onSubmit={(event) => void submitResetPassword(event)}><label className="admin-field"><span>Kata sandi baru</span><input type="password" value={resetPassword} onChange={(event) => setResetPassword(event.target.value)} minLength={14} maxLength={1024} required autoComplete="new-password" /></label><div className="admin-form-actions"><button type="button" className="button button-outline" disabled={saving} onClick={() => setResetTarget(null)}>Batal</button><button type="submit" className="button button-primary" disabled={saving}>{saving ? "Menyimpan…" : "Perbarui kata sandi"}</button></div></form></section></div>}
  </div>;
}
