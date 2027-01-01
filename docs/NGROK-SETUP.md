# Ngrok setup — Nawasena Stay V4.0.0

Ngrok hanya dipakai untuk pengembangan lokal agar Midtrans Sandbox bisa mengirim notifikasi ke aplikasi. Ini bukan deployment production.

1. Instal ngrok dengan metode resmi untuk Linux.
2. Autentikasi di konfigurasi lokal menggunakan `ngrok config add-authtoken "TOKEN_NGROK_MILIKMU"`; jangan menaruh token pada `.env`, kode, ZIP, atau chat.
3. Opsional: isi `NGROK_DOMAIN` dengan hostname yang tersedia di akun Anda. Kosongkan untuk URL dinamis.
4. Jalankan `bash JALANKAN-NAWASENA.sh` dari root proyek. Launcher mendeteksi URL HTTPS aktif sebelum Next.js menyala.
5. Hentikan tunnel dengan Ctrl+C setelah pengujian.

Tunnel ngrok dapat diakses publik. Endpoint reset selalu localhost-only. Mode eksperimen `s0`/`s1` dan `/api/verify` hanya lokal secara default. `NAWASENA_ALLOW_REMOTE_RESEARCH=true` merupakan opt-in development yang berisiko dan harus dimatikan setelah demo; tidak pernah mengaktifkan endpoint eksperimen pada production.
