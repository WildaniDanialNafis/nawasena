# Midtrans Snap Sandbox — Nawasena Stay V4.0.1

Integrasi Midtrans Snap Sandbox tetap tersedia di source code. Arsip source tidak membawa `.env` atau kredensial. Salin `.env.example` menjadi `.env`, lalu isi Merchant ID dan pasangan key dari Dashboard Sandbox secara lokal. Kedua flag `MIDTRANS_IS_PRODUCTION` dan `NEXT_PUBLIC_MIDTRANS_IS_PRODUCTION` harus tetap `false`; launcher mempertahankan host Sandbox dan hanya membolehkan kredensial dengan pola Sandbox.

Jalankan aplikasi dengan satu perintah dari root folder proyek:

```bash
bash JALANKAN-NAWASENA.sh
```

Ngrok digunakan untuk menerima notifikasi pembayaran ke lingkungan lokal. Pastikan ngrok telah terpasang dan memiliki authtoken di konfigurasi lokal pengguna Linux. Authtoken ngrok tidak disimpan dalam ZIP.

**Privasi:** `.env` tidak boleh masuk Git atau ZIP yang dibagikan. Simpan Merchant ID dan key hanya di environment lokal atau secret store yang sesuai.
