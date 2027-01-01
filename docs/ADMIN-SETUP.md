# Setup Nawasena Stay — Super Admin dan database RBAC

Login internal hanya menerima email berdomain **`@nawasena.com`**. Akun, role, permission, mapping pengguna-role, mapping role-permission, sesi, dan pembatasan percobaan login disimpan di MySQL.

## Cara yang disarankan: satu perintah

```bash
cd /home/nafis/Downloads
unzip -o nawasena-hotel-booking-rbac-v4.zip -d nawasena-hotel-booking-rbac-v4
cd /home/nafis/Downloads/nawasena-hotel-booking-rbac-v4
bash scripts/bootstrap-local.sh
```

Bootstrap meminta password Super Admin baru, membuat password acak akun database aplikasi, menyelaraskan kredensial MySQL melalui `sudo mysql`, menjalankan migrasi dan `npm ci`, menyiapkan akun, memvalidasi kualitas serta CSV, kemudian menjalankan dev server. Password DB tidak perlu dimasukkan atau diketahui; bootstrap mengaturnya ke `.env` serta MySQL secara konsisten. Jalankan hanya pada server MySQL lokal yang memang digunakan oleh proyek ini.

Akun internal default:

- Email: `superadmin@nawasena.com`
- Role: `super_admin`
- Password: nilai yang dimasukkan ke prompt pada bootstrap terakhir yang berhasil (minimal 14 karakter; didukung huruf, angka, serta simbol `!@#$%^&*()_+=.,:-`). Hindari spasi, kutip, backslash, dan baris baru.

Jangan menaruh password di source, log, atau chat. Jangan commit `.env`.

## Model RBAC

Role awal:

- `super_admin`: semua permission.
- `hotel_manager`: dashboard, pengelolaan kamar dan reservasi, serta daftar pengguna.
- `front_desk`: dashboard, melihat kamar, melihat reservasi, dan membatalkan reservasi.
- `researcher`: hanya `research.view` untuk dashboard penelitian.

Permission disimpan pada `permissions`, mapping role-permission di `role_permissions`, dan mapping user-role di `user_roles`. API memeriksa permission di server; menyembunyikan menu saja tidak dianggap sebagai kontrol akses. `/admin/akses` mengelola assignment role; role `super_admin` terakhir tidak dapat dicabut.

Migrasi database dilakukan melalui administrator MySQL lokal. Akun `hotel_app` hanya diberi DML minimum pada database `hotel_booking`, bukan `CREATE` atau `ALTER`. Bootstrap tidak menjalankan reset/seed dan tidak menghapus booking yang ada.

## Membuat akun internal tambahan

```bash
read -r -p "Nama internal: " INTERNAL_USER_NAME
read -r -p "Email @nawasena.com: " INTERNAL_USER_EMAIL
read -r -p "Role (hotel_manager/front_desk/researcher/super_admin): " INTERNAL_USER_ROLE
read -r -s -p "Password unik minimal 14 karakter: " INTERNAL_USER_PASSWORD; echo
export INTERNAL_USER_NAME INTERNAL_USER_EMAIL INTERNAL_USER_ROLE INTERNAL_USER_PASSWORD
node --env-file=.env scripts/provision-user.mjs
unset INTERNAL_USER_NAME INTERNAL_USER_EMAIL INTERNAL_USER_ROLE INTERNAL_USER_PASSWORD
```

## Batas prototipe

- `users` juga menyimpan identitas sintetis yang digunakan fixture eksperimen; akun fixture tanpa hash password tidak bisa login.
- `ENABLE_TEST_RESET=false` harus dipertahankan untuk penggunaan normal.
- Autentikasi pelanggan dan pembayaran belum termasuk. Sebelum deployment publik, audit HTTPS, CSRF, cookie/session, logging, backup, rate limit, dan pemisahan database penelitian dari database operasional.


## Akses pembayaran

Halaman **Admin → Pembayaran** memerlukan permission `payments.view`. Permission ini otomatis diberikan kepada `super_admin` saat bootstrap. Role operasional lama yang memiliki assignment tersimpan tidak ditimpa; berikan permission tersebut secara eksplisit melalui **Peran dan izin akses** jika role itu memang perlu melihat transaksi dan invoice.
