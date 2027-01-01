# Nawasena Stay

Nawasena Stay adalah aplikasi prototipe reservasi hotel berbasis Next.js, React, TypeScript, dan Midtrans Snap Sandbox. Pada branch `devtrack/go-by-code`, runtime aplikasi hosted memakai Cloudflare Workers/OpenNext dan D1 dengan binding per request. MySQL tetap menjadi database eksperimen Research V4 yang terisolasi, bukan dependensi runtime Worker. V4 menambahkan paket penelitian yang terdokumentasi: dataset relasional sintetis, skema riset terisolasi, workload deterministik, eksperimen produksi-lokal, pencatatan request mentah, validasi checksum, dan analisis deskriptif.

> **Batas klaim:** data bawaan adalah data sintetis yang menyerupai skenario hotel, bukan data pelanggan atau hasil pengukuran nyata. Jangan menyebut dataset bawaan sebagai data hotel riil. Jika skripsi harus mengklaim representativitas terhadap operasional hotel nyata, diperlukan data yang diperoleh dengan izin dan dianonimkan, atau dasar empiris lain untuk mengalibrasi generator.

## 1. Batas runtime dan pengembangan lokal

Status code-level, bukti CI, dan gate release ada di [AUDIT_STATUS.md](AUDIT_STATUS.md). Build CI bukan deployment dan tidak membuktikan kesiapan staging atau production.

**Launcher legacy (MySQL demo/ngrok; bukan setup D1):** command berikut tetap tersedia untuk workflow lama, tetapi tidak menyediakan binding D1 bagi runtime hosted. Jangan gunakan sebagai petunjuk menjalankan kandidat D1 atau sebagai bukti migrasi. Launcher memodifikasi database demo dan konfigurasi lokal serta dapat membuka tunnel; jangan jalankan untuk audit code-only.

```bash
bash JALANKAN-NAWASENA.sh
```

Launcher legacy menyiapkan konfigurasi lokal, database demo `hotel_booking`, akun Super Admin, dependensi, quality gate, dan Next.js development bersama ngrok. Setup dan validasi runtime D1 lokal/Worker terpisah dari launcher legacy; gunakan bukti harness D1 dan CI yang tercatat di audit. Persyaratan meliputi Node.js 22+, npm, Python 3, MySQL 8, akses `sudo mysql`, `curl`, dan ngrok yang telah diautentikasi. Instalasi pertama memerlukan akses npm registry.

Repository ini tidak menyertakan `.env` maupun kredensial Midtrans. Salin `.env.example` menjadi `.env`, lalu isi nilai lokal secara privat. Jangan commit atau membagikan `.env`. Gunakan `MIDTRANS_SERVER_KEY` untuk autentikasi API dan `MIDTRANS_SIGNATURE_SECRET_KEY` untuk verifikasi webhook. Jika Signature Secret Key belum diisi, aplikasi memakai `MIDTRANS_SERVER_KEY` sebagai fallback kompatibilitas akun lama. Setelah key dirotasi/dipisah di Dashboard Midtrans, isi variabel Signature Secret Key secara terpisah. Jangan mencetak nilai key di log. Kedua flag Production wajib `false` saat memakai Sandbox.

## 2. Jalankan suite eksperimen skripsi (terpisah dari aplikasi demo)

Suite riset memakai server lokal khusus `research/v4/local-server.mjs`, tidak menggunakan ngrok dan **tidak menargetkan database `hotel_booking`**. Endpoint verifier hosted `/api/verify` selalu menolak (404); verifier MySQL berada di `research/v4/local-verify.mjs`. Suite hanya boleh memakai database eksperimen `hotel_booking_research_v4`, mengikat server ke `127.0.0.1`, dan memblokir reset API pada production. Suite mereset tabel booking pada database penelitian khusus saat menyiapkan tiap trial; pastikan database itu memang database disposable yang dibuat untuk V4.

**Mulai dari pilot 24 trial:**

```bash
RESEARCH_PROFILE=pilot bash research/v4/run-experiment-suite.sh
```

Jika pilot lulus, jalankan **profil skripsi 1.350 trial / 97.470 request-attempts**:

```bash
bash research/v4/run-experiment-suite.sh
```

Jalankan dalam kondisi laptop/PC stabil, dengan aplikasi, proses load test, dan pekerjaan berat lain dihentikan. Suite akan membuat `package-lock.json` asli melalui `npm install` jika belum ada; hasil lockfile harus dipertahankan untuk replikasi. Run penuh bisa sangat lama pada concurrency tertinggi dan akan menyimpan raw partial artifacts bila gagal. Jangan hapus trial gagal atau mengubah CSV untuk membuat hasil terlihat bagus.

Setelah run selesai, validator dan analyzer berjalan otomatis. Run final sah hanya jika `run-manifest.json` berstatus `completed` dan `validate-run.mjs` lolos. Setiap run menyimpan dataset, request-level CSV, trial-level CSV, environment snapshot, lockfile, protocol/reference snapshot, hashes, summary, paired contrasts, dan analysis report di `research/v4/runs/<run-id>/`.

## 3. Rancangan penelitian

Baca `research/v4/THESIS-PROTOCOL.md` sebelum menetapkan metode skripsi. Di dalamnya terdapat pertanyaan penelitian, variabel, unit eksperimen, desain blok berpasangan dan randomized, faktor workload, pengukuran, validitas, batas klaim, dan kriteria lulus. Referensi jurnal ada di `research/v4/REFERENCES.md` dan `.bib`. TPC-C hanya menjadi inspirasi umum workload OLTP; suite ini bukan benchmark TPC-C bersertifikasi.

### Dataset bawaan

Generator menghasilkan profil default 80 kamar, 500 tamu sintetis, dan booking baseline dalam horizon 120 hari, dengan tipe kamar, kapasitas, tarif IDR, status maintenance, segmen tamu, loyalty tier, kanal booking, lead time, lama menginap, status booking, dan tanggal. Seed dan base-date dicatat. Nilai distribusi adalah asumsi desain, bukan klaim industri.

Validasi dataset memeriksa identitas, foreign key logis, duplikasi, kapasitas tamu, interval tanggal, tarif, checksum setiap file, tidak ada overlap pada baseline confirmed, dan slot hotspot yang sengaja dikosongkan. Status maintenance tidak dimasukkan ke denominator kapasitas malam kamar.

### Variabel eksperimen

- **S0** — direct insert/no interval guard sebelum insert (baseline kontrol yang memang bisa menghasilkan overlap).
- **S1** — check-then-act terpisah dengan jeda race terkonfigurasi (mereproduksi risiko race condition).
- **S2** — row lock dan transaksi (strategi MySQL pada Research V4). S2 hosted D1 berbeda: klaim kamar/malam unik dan booking ditulis dalam batch atomik. Kedua jalur menerima durasi maksimal 365 malam; hasil eksperimen MySQL tidak boleh dianggap sebagai benchmark D1.
- Faktor: concurrency 1/10/50/100/200; workload `hotspot`, `mixed`, `distributed`; 30 repetisi setiap cell.
- Unit pengukuran: satu burst konkuren per trial. Ini bukan open-loop traffic model atau proyeksi kapasitas production.

Hasil tidak boleh digabung dengan CSV benchmark legacy V3 karena desain faktor dan kode sumbernya berbeda. `npm run test:results` hanya dipakai jika Anda memiliki file hasil benchmark lama di `tests/results/`.

## 4. Quality gates

```bash
npm run quality:all
```

`quality:all` mencakup lint, typecheck, unit test, integration test D1 terisolasi, validasi sample riset, Next.js build, dan OpenNext build. CI `.github/workflows/ci.yml` juga memeriksa batas MySQL Worker dan mengunggah artifact berdasarkan SHA. `smoke:local` adalah pemeriksaan terpisah yang memerlukan server lokal; bukan bukti dalam code-only CI. Workflow CI bukan deployment pipeline.

## 5. Keamanan dan data

- Jangan menjalankan reset/seed penelitian pada database demo atau production.
- Research runner menolak database selain nama exact `hotel_booking_research_v4` dan target non-loopback.
- Endpoint reset tetap diblokir pada production; S0/S1 hanya untuk eksperimen terkontrol. Endpoint hosted `/api/verify` fail-closed; API dan verifier MySQL dijalankan oleh server riset lokal terpisah. Jangan mengaktifkan mode eksperimen di lingkungan hosted.
- Kredensial tidak dicetak oleh runner.
- Aplikasi adalah prototipe riset; pengujian ini bukan sertifikasi keamanan atau bukti kesiapan production komersial.

## Dokumentasi

- `docs/LOCAL-SETUP.md`, `docs/ADMIN-SETUP.md` — setup lokal dan akun admin.
- `docs/MIDTRANS-PAYMENT.md`, `docs/NGROK-SETUP.md` — pembayaran Sandbox dan tunnel.
- `docs/DESIGN-SYSTEM.md` — fondasi UI.
- `research/v4/THESIS-PROTOCOL.md`, `DATA-DICTIONARY.md`, `REFERENCES.md`, `REFERENCES.bib` — dokumen penelitian.
