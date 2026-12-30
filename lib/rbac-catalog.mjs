export const RBAC_PERMISSIONS = [
  { code: "dashboard.view", name: "Lihat dashboard", description: "Melihat ringkasan operasional hotel." },
  { code: "rooms.view", name: "Lihat kamar", description: "Melihat daftar dan detail kamar." },
  { code: "rooms.create", name: "Tambah kamar", description: "Menambahkan kamar baru." },
  { code: "rooms.update", name: "Ubah kamar", description: "Mengubah detail dan status kamar." },
  { code: "reservations.view", name: "Lihat reservasi", description: "Melihat data reservasi." },
  { code: "reservations.cancel", name: "Batalkan reservasi", description: "Membatalkan reservasi terkonfirmasi." },
  { code: "payments.view", name: "Lihat pembayaran", description: "Melihat transaksi pembayaran, status, dan dokumen invoice." },
  { code: "users.view", name: "Lihat pengguna", description: "Melihat direktori pengguna demo." },
  { code: "users.manage_roles", name: "Kelola assignment role", description: "Memberikan dan mencabut role akun internal." },
  { code: "users.create", name: "Buat akun internal", description: "Membuat akun staf internal Nawasena Stay." },
  { code: "users.update", name: "Ubah akun internal", description: "Mengaktifkan, menonaktifkan, atau memperbarui akun staf internal." },
  { code: "roles.manage", name: "Kelola role", description: "Membuat, mengubah, dan menonaktifkan definisi role." },
  { code: "permissions.manage", name: "Kelola permission", description: "Menetapkan permission yang dimiliki setiap role." },
  { code: "audit.view", name: "Lihat audit log", description: "Melihat jejak tindakan administratif yang tercatat." },
  { code: "research.view", name: "Lihat panel penelitian", description: "Melihat metrik live database penelitian." },
];

const allPermissions = RBAC_PERMISSIONS.map(({ code }) => code);

export const RBAC_ROLES = [
  { code: "super_admin", name: "Super admin", description: "Akses penuh ke seluruh fitur.", permissions: allPermissions },
  { code: "hotel_manager", name: "Hotel manager", description: "Mengelola kamar dan reservasi operasional.", permissions: ["dashboard.view", "rooms.view", "rooms.create", "rooms.update", "reservations.view", "reservations.cancel", "payments.view", "users.view"] },
  { code: "front_desk", name: "Front desk", description: "Melihat kamar dan menangani reservasi tamu.", permissions: ["dashboard.view", "rooms.view", "reservations.view", "reservations.cancel", "payments.view"] },
  { code: "researcher", name: "Researcher", description: "Melihat panel penelitian tanpa mengubah operasi hotel.", permissions: ["research.view"] },
];

export function validateRbacCatalog() {
  const permissionCodes = new Set(RBAC_PERMISSIONS.map(({ code }) => code));
  const roleCodes = new Set();
  for (const role of RBAC_ROLES) {
    if (roleCodes.has(role.code)) throw new Error(`Kode role duplikat: ${role.code}`);
    roleCodes.add(role.code);
    for (const permission of role.permissions) {
      if (!permissionCodes.has(permission)) throw new Error(`Permission tidak dikenal: ${role.code} -> ${permission}`);
    }
  }
  return true;
}
