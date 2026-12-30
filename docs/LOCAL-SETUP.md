# Local setup — Nawasena Stay V4.0.1

1. Ekstrak ZIP.
2. Buka terminal pada folder hasil ekstraksi proyek `nawasena`.
3. Jalankan satu perintah: `bash JALANKAN-NAWASENA.sh`.

Kebutuhan: Node.js sesuai `package.json`, npm, Python 3, MySQL 8/InnoDB, `sudo mysql`, `curl`, dan ngrok dengan autentikasi lokal. Bootstrap akan meminta password Super Admin, menginisialisasi/memigrasikan skema secara idempoten, menjalankan quality gate dan validasi dataset, lalu menjalankan aplikasi serta ngrok.

Untuk menjalankan tanpa tunnel saat pengembangan lokal, gunakan `npm run dev:local` setelah bootstrap dan dependensi selesai dipasang. Jangan jalankan functional/load test di database yang menyimpan data operasional.

Arsip source tidak menyertakan `.env` atau kredensial Midtrans. Salin `.env.example` menjadi `.env`, isi nilai lokal secara privat, dan jangan commit `.env`.
