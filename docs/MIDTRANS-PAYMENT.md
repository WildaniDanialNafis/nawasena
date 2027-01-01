# Midtrans Snap Sandbox — Nawasena Stay V4.0.1

Integrasi Midtrans Snap Sandbox tetap tersedia di source code. Arsip source tidak membawa `.env` atau kredensial. Salin `.env.example` menjadi `.env`, lalu isi Merchant ID dan pasangan key dari Dashboard Sandbox secara lokal. Kedua flag `MIDTRANS_IS_PRODUCTION` dan `NEXT_PUBLIC_MIDTRANS_IS_PRODUCTION` harus tetap `false`; launcher mempertahankan host Sandbox dan hanya membolehkan kredensial dengan pola Sandbox.

## Pemisahan Server Key dan Signature Secret Key

- `MIDTRANS_SERVER_KEY` digunakan untuk autentikasi permintaan API Midtrans (misalnya Get Status dan Snap).
- `MIDTRANS_SIGNATURE_SECRET_KEY` digunakan khusus untuk memverifikasi `signature_key` pada webhook.
- Untuk akun lama yang belum memisahkan/merotasi kedua key, variabel Signature Secret Key boleh dikosongkan; aplikasi menggunakan Server Key sebagai fallback kompatibilitas.
- Setelah membuat Server Key baru atau meregenerasi Signature Secret Key di Dashboard Midtrans, keduanya dapat berbeda. Isi `MIDTRANS_SIGNATURE_SECRET_KEY` dengan nilai Signature Secret Key terbaru. Jangan memakai Server Key untuk verifikasi webhook setelah keduanya terpisah.
- Simpan kedua nilai hanya di `.env` lokal/secret store. Jangan menaruh nilai sebenarnya pada GitHub atau log.

Jalankan aplikasi dengan satu perintah dari root folder proyek:

```bash
bash JALANKAN-NAWASENA.sh
```

Ngrok digunakan untuk menerima notifikasi pembayaran ke lingkungan lokal. Pastikan ngrok telah terpasang dan memiliki authtoken di konfigurasi lokal pengguna Linux. Authtoken ngrok tidak disimpan dalam ZIP.

**Privasi:** `.env` tidak boleh masuk Git atau ZIP yang dibagikan. Simpan Merchant ID dan key hanya di environment lokal atau secret store yang sesuai.
