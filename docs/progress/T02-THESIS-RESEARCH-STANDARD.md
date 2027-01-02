# T02A — Standar penelitian dan kontrak bukti Nawasena

Tanggal: 2027-01-02 (Asia/Jakarta)
Repository: WildaniDanialNafis/nawasena
Branch: devtrack/go-by-code
Baseline: 267142f7d7f0ae97420df22b8bd8f0756b08e404aeba2fe7a7c0298a4d58e827
Status: standar kerja untuk T02; definisi metode dan protokol final menunggu persetujuan pembimbing. Tidak ada hasil eksperimen baru.

Judul: Penerapan Metode Interval Scheduling dan Transaction Locking untuk Mencegah Double Booking pada Sistem Pemesanan Kamar Hotel Berbasis Web.

## 1. Batas dan aturan literatur

- Referensi jurnal utama: tahun publikasi 2023--2026, ditambah publikasi 2027 yang sudah terbit. Konfirmasi interpretasi tahun akademik dengan pembimbing; jangan memperluas rentang tanpa persetujuan.
- Verifikasi penulis, judul, tahun, jenis publikasi, penerbit, DOI/URL, isi relevan, serta keterbatasan. Bedakan telaah abstrak/metadata dari telaah naskah penuh. Metadata saja tidak membuktikan hasil atau metode terperinci.
- Catat kata kunci, sumber, tanggal pencarian, alasan inklusi/eksklusi, dan pasangan klaim--bukti. Referensi lama tetap dipertahankan sebagai riwayat Research V4, bukan rujukan utama baru tanpa izin pembimbing. Dataset, dokumentasi vendor, dan prosiding bukan otomatis artikel jurnal.
- Penelitian terbatas pada pencegahan double booking, algoritme interval, integritas transaksi, pengujian, data penelitian, serta UI/UX yang membantu demonstrasi. AI, prediksi permintaan, optimasi pendapatan, dan perluasan fitur lain bukan tujuan.
- Belum ada klaim kebaruan terhadap seluruh literatur. Research gap sementara: membuktikan penerimaan reservasi yang valid sekaligus mencegah dua reservasi bertabrakan pada implementasi web, dengan pembanding yang terkontrol. T02B harus menyelesaikan matriks penelitian terdahulu, gap, RQ, hipotesis dan batas generalisasi.

## 2. Literatur yang telah ditelusuri (2 Januari 2027)

| ID | Referensi dan sumber | Dukungan yang dapat digunakan | Batas bukti / status |
|---|---|---|---|
| L01 | Boyar, J., Favrholdt, L. M., Kamali, S., & Larsen, K. S. (2026). Online interval scheduling with predictions. Journal of Computer and System Sciences, 160, 103795. https://doi.org/10.1016/j.jcss.2026.103795 | Model kedatangan interval online dan pemilihan interval kompatibel. | Metadata/abstrak penerbit terverifikasi; metode prediction bukan implementasi Nawasena. Naskah edisi jurnal perlu telaah terperinci sebelum klaim algoritme. |
| L02 | Doki, K., Hoshino, T., & Kawashima, H. (2026). Accelerating Scan Transactions on Scan-intensive Workloads with Node Locking. Journal of Information Processing, 34, 140--148. https://doi.org/10.2197/ipsjjip.34.140 | Locking dan anomali phantom pada transaksi range scan. | Abstrak/penerbit terverifikasi; protokol node-locking berbeda dari row lock MySQL. Tidak membuktikan hasil Nawasena. |
| L03 | Cui, Z., Dou, W., Gao, Y., Yang, R., Zheng, Y., Song, J., Feng, Y., & Wei, J. (2025). Simple Testing Can Expose Most Critical Transaction Bugs: Understanding and Detecting Write-Specific Serializability Violations in Database Systems. Proceedings of the VLDB Endowment, 18(8), 2547--2560. https://doi.org/10.14778/3742728.3742747 | Pengujian transaksi menggunakan keadaan database akhir dan pembanding eksekusi serial. | Naskah penerbit diperiksa (abstrak dan pendahuluan): https://www.vldb.org/pvldb/vol18/p2547-cui.pdf. Adaptasi oracle terbatas pada invariant aplikasi; bukan klaim implementasi WriteCheck atau serializability global. Konfirmasi klasifikasi publikasi oleh kampus. |
| L04 | Kessel, M., & Atkinson, C. (2024). Promoting open science in test-driven software experiments. Journal of Systems and Software, 212, 111971. https://doi.org/10.1016/j.jss.2024.111971 | Ketertelusuran stimulus, respons, observasi mentah, hasil olahan, replikasi. | Abstrak/penerbit dan halaman awal naskah diperiksa. Tidak menentukan jumlah repetisi Nawasena. |
| L05 | Forecasting hotel cancellations through machine learning (2024). Expert Systems. https://doi.org/10.1111/exsy.13608 | Kandidat karakteristik data booking/cancellation. | Artikel pada penerbit teridentifikasi; metadata penulis, tahun edisi dan metode harus dilengkapi sebelum sitasi final. Prediksi ML bukan scope. |
| D01 | António, N. (Data Manager). (2026). Hotel bookings data 2014--2023. Zenodo. https://doi.org/10.5281/zenodo.18119071 | Kandidat kalibrasi dari 670.343 reservasi empat hotel Portugal. | Metadata universitas: https://novaresearch.unl.pt/en/datasets/dataset-hotel-bookings-data-2014-2023/. Bukan jurnal; periode observasi 2014--2023. Belum mengunduh data, memeriksa lisensi/schema, mengkalibrasi, atau menyatakan representatif. |
| S01 | MySQL official documentation, Working with Locking. https://dev.mysql.com/doc/x-devapi-userguide/en/working-with-locking.html | Semantik lock selama transaksi, referensi teknis. | Context7 T01: /websites/dev_mysql_doc. Bukan jurnal; dokumentasi implementasi. |
| S02 | Cloudflare D1 Database API, batch(). https://developers.cloudflare.com/d1/worker-api/d1-database | Kontrak batch atomik, referensi teknis. | Context7 T01: /llmstxt/developers_cloudflare_d1_llms-full_txt. Bukan jurnal; berbeda dari locking MySQL. |

Jejak pencarian awal: online interval scheduling; database transaction locking/concurrency control; transaction oracle / write-specific serializability; test-driven software experiment reproducibility; hotel booking data/demand/cancellation; periode 2023--2026. Sumber: situs penerbit, PVLDB, J-STAGE, universitas, DOI. Seleksi awal belum systematic literature review. L02 dan L05 merupakan pendukung tidak langsung, bukan bukti algoritme utama. Studi transaksi locking dengan workload hotspot dan studi desain/replikasi benchmark yang lebih langsung perlu dilengkapi dalam T02B; jangan menutup gate literatur hanya berdasarkan daftar ini.

## 3. Hipotesis dan definisi operasional (usulan T02B/T02C)

- RQ1: bagaimana S0, S1 dan S2 memengaruhi overlap serta penerimaan request valid?
- RQ2: apakah S2 mempertahankan invariant booking pada skenario konkurensi yang diuji?
- RQ3: bagaimana latensi dan throughput yang terukur berubah pada konfigurasi eksperimen yang sama?
- H1: direct insert dapat menghasilkan overlap. H2: interval check terpisah dapat gagal pada race. H3: pemeriksaan interval + row lock menjaga invariant pada skenario valid yang diuji. Hipotesis bukan kesimpulan.
- Model per kamar: interval half-open [check_in, check_out); valid jika start < end. Konflik jika same room AND a.start < b.end AND b.start < a.end, hanya untuk confirmed booking. Booking adjacent tidak konflik. Cancelled tidak memblokir malam.
- Usulan kebijakan online: permintaan diputus ketika diproses, tanpa membatalkan booking confirmed demi meningkatkan jumlah penerimaan; terima hanya jika kompatibel. Tidak mengklaim optimum offline/earliest-finish, competitive ratio tertentu, atau implementasi prediction. Pemilihan model harus disetujui pembimbing sebelum implementasi.
- MySQL S2: lock baris kamar dalam transaksi, periksa interval setelah lock, insert/commit atau rollback. Pastikan isolation level dan visibilitas read sesuai dengan sequencing. Semua writer jalur terlindungi harus mengikuti protokol yang sama.
- D1 hosted: klaim unik per kamar/malam dengan batch atomik; bukan SELECT FOR UPDATE. Jangan menggabungkan benchmark MySQL dengan D1 atau mengklaim performa D1 dari penelitian MySQL.
- Bukti teoretis bersyarat: jika semua writer S2 mematuhi lock yang sama dan membaca keadaan committed terbaru setelah memperoleh lock, setiap komit yang valid mempertahankan invariant. Buktikan dengan induksi atas urutan booking per kamar, lalu uji kondisi tersebut pada MySQL lokal nyata. Untuk D1, buktikan korespondensi interval dengan set malam dan penolakan klaim unik; setiap writer harus membuat klaim lengkap. Tidak mengklaim jaminan di luar asumsi atau cakupan tes.

## 4. Desain data dan eksperimen

Pertahankan profil Research V4: S0/S1/S2, concurrency 1/10/50/100/200, hotspot/mixed/distributed, 30 repetisi per kombinasi, 1.350 trial dan 97.470 request attempts. Pilot 24 trial terpisah. Angka ini adalah pilihan desain yang sudah ada, bukan angka yang diwajibkan jurnal. Justifikasi ukuran sampel dan ketidakpastian dari pilot sebelum final; buffer perubahan hanya dengan persetujuan, tidak mengurangi gate.

- Data baseline sintetis deterministik dengan seed, generator version, base date, horizon, rooms/guest IDs, status, dan SHA-256. Simpan dataset terpisah dari data pelanggan, staging dan production. Current sample: 80 kamar, 500 tamu, 2.111 booking, 0 baseline overlap (research/v4/data/sample/dataset-manifest.json:15--24). Parameter bukan statistik hotel asli.
- Kalibrasi D01 baru boleh dilakukan setelah periksa izin/lisensi, schema dan missing values, data dictionary, periode, bias hotel/negara; gunakan distribusi agregat relevan jika tersedia (durasi, lead time, cancellation). Catat transformasi, sumber masing-masing parameter dan asumsi. Room type bukan room ID unik; jangan inferensi double booking empiris dari kategori tersebut. Jangan mengimpor PII atau data mentah ke staging. Data kalibrasi dan fixture tetap berbeda.
- Fixture kecil dengan oracle matematis: identical, partial left/right, contained, containing, adjacency kedua arah, different room, cancelled, invalid interval, 365/366 malam, empty hotspot. Baseline confirmed overlap harus nol sebelum setiap trial.
- Randomized complete blocks: pemulihan baseline identik (checksum nilai dan jumlah), input/seed identik untuk S0/S1/S2 dalam blok, seed urutan direkam. Kendalikan versi MySQL/Node, hardware, isolation level, config pool, warm-up, jumlah request, timeouts, gangguan beban, error dan durasi. Simpan failed trial, tidak cherry-pick.
- S1 delay 50 ms adalah injeksi race yang sudah ada; dipertahankan agar kontrol positif tidak dilemahkan. Latensi S1 pada kondisi tersebut hanya berlaku untuk treatment injeksi. Klaim overhead intrinsik memerlukan desain perbandingan khusus yang disetujui; tidak mengubah profil final secara diam-diam.
- Tolak production dan remote database untuk eksperimen. MySQL Research V4 hanya pada disposable database lokal terisolasi; D1 integration hanya pada DB emulator lokal/CI. Tidak menjalankan reset/seed, pilot atau eksperimen tanpa approval spesifik dan identitas target.

## 5. Oracle dan bukti yang wajib

- Untuk N valid request hotspot identik pada slot awal kosong: S2 tepat 1 HTTP 201, N-1 HTTP 409 BOOKING_CONFLICT, tepat satu booking baru confirmed dengan nilai request yang cocok, nol overlap dan tidak ada write tanpa response yang diterima. Untuk N=1 tetap harus berhasil.
- S0 kontrol menerima seluruh request hotspot valid dan menghasilkan collision evidence sesuai protokol; S1 tetap harus mereproduksi overlap pada minimal satu trial hotspot concurrency tinggi sesuai standar V4. Jangan menyembunyikan kegagalan kontrol.
- Seluruh trial: tidak ada unexpected HTTP response, accepted booking ID unik, request numbering/factor/block keys lengkap, raw request cocok dengan trial, accepted IDs cocok dengan keadaan akhir DB, rejected IDs tidak menciptakan baris, snapshot baseline tidak rusak, hitung ulang agregat dan pairwise overlap, nol row invalid dan consistency 100%. Untuk S2: overlap nol. Hasil nol accepted pada workload umum tidak otomatis pass atau fail; ekspektasinya ditentukan oleh baseline dan input, termasuk case hotspot kosong.
- D1: setiap booking confirmed mempunyai tepat seluruh klaim malam; tidak ada klaim untuk booking cancelled; partial failure rollback; direct writer audit; regression konkurensi/adjacent/cancellation dipertahankan. Tidak ada klaim bahwa CI fixture MySQL sama dengan native InnoDB evidence.
- Metrik primer: overlap pairs, distinct conflicted accepted booking, conflict rate dengan denominator yang jelas, accepted/rejected count, persistence consistency. Nol denominator harus tampak sebagai tidak ada observasi pada UI/interpretasi, bukan bukti keberhasilan. Pertahankan format V4 sampai revisi kontrak disetujui.
- Metrik sekunder: latency mean/median/p95, throughput burst, lock wait bila instrumentasi tervalidasi. Tidak mengklaim prediksi kapasitas produksi.
- Setiap run harus mengikat commit SHA, clean source/snapshot, source hashes, lockfile, dataset/generator hashes, manifest, database/server identity, environment, config, schedule, raw request/trial/state evidence, validator output dan analysis hashes. Perubahan protocol/source harus memiliki identitas versi; jangan menimpa snapshot historis. Failed run dan partial artifacts disimpan dan tidak dipromosikan sebagai final.
- Analisis agregat berdasarkan trial/block, bukan menganggap seluruh 97.470 request independen. Tampilkan n, distribusi, paired contrasts dan CI 95% deskriptif sesuai V4; inferensi/efek ukuran dan multipel pembandingan hanya sesuai protokol yang disetujui. Jangan menghasilkan angka eksperimen fiktif.

## 6. Gate Thesis GO (tambahan, tidak mengganti Code-Level GO)

| Gate | Syarat bukti | Status awal |
|---|---|---|
| TG-01 | Definisi metode disetujui pembimbing; traceability literatur relevan 2023--2026/2027, pseudocode, invariant dan unit tests. | Open |
| TG-02 | Pengujian MySQL InnoDB aktual lokal menguji lock contention, serialisasi, rollback, valid/invalid admission. | Open |
| TG-03 | D1 invariant klaim lengkap, atomicity, konkurensi, cancellation dan rejection dibuktikan melalui regression pada SHA kandidat. | Sebagian terbukti pada baseline |
| TG-04 | Dataset deterministik dan valid, provenance, kalibrasi atau justifikasi sintetis yang disetujui, checksum, sample validator. | Sample passed pada baseline; kalibrasi open |
| TG-05 | Engine, independent oracle, validator negatif/positif dan evidence manifest yang ketat; tidak ada false pass. | Open |
| TG-06 | Seluruh run final 1.350 trial/97.470 request attempts yang sah, validator dan raw evidence exact revision. | Not Run |
| TG-07 | Analisis reproducible, batas klaim, evidence dan kesimpulan berdasarkan hasil aktual serta review metodologi. | Open |
| TG-08 | UI guest/admin/research menampilkan interval, konflik, state dan hasil yang valid; kosong berbeda dari nol hasil; isolasi control mode. | Open |

Thesis GO: semua TG-01--TG-08 dan tujuh Code-Level GO lulus, P0/P1 penelitian terselesaikan, bukti terkait satu candidate SHA, serta eksperimen final berprovenance. Tahap dokumentasi bukan lulus tes. Tidak mengubah persetujuan staging atau deployment. Tidak memperlemah tes, tidak melakukan commit hanya untuk catat CI.

## 7. Backlog berurutan dan batas pekerjaan

| Batch | Output | Temuan T01 |
|---|---|---|
| T02A | Standar ini dan pencatatan keputusan; tanpa perubahan eksekusi. | Semua (kontrak) |
| T02B | Telaah jurnal penuh, matriks related work, gap, justifikasi faktor, rujukan dan review pembimbing. | F01/F02/F05 |
| T02C | Pseudocode/kontrak online admission, bukti invariant, uji algoritme dan rancangan exact diff. | F01 |
| T03 | Native MySQL local locking tests dan D1 completeness/atomicity; penjagaan regression. | F02/F07 |
| T04 | Dataset calibration plan, synthetic reproducibility, fixture demonstrasi terpisah. | F04 |
| T05 | Validator dan experiment engine/oracle, hash/snapshot, false-pass negative fixtures, S1 confounding. | F03/F04/F05/F11 |
| T06/T07 | Perbaikan guest ID/capacity, calendar/temporal visualization, read-only results viewer, stale labels, empty state. | F06/F08/F09/F10 |
| T08 | Pilot lokal 24 trial dengan approval dan regression exact SHA. | TG-02--TG-05 |
| T09 | Final run sesuai protokol yang telah disetujui, analisis. | TG-06/TG-07 |
| T10 | Thesis GO review dan demonstrasi staging setelah approval terpisah. | TG-08 |

## 8. Baseline dan audit batas T02A

T01 membaca source relevan, bukan full experiment: lib/booking-validation.ts:86--92; research/v4/local-api.mjs:46--79; lib/d1-booking.ts:30--65; research/v4/validate-run.mjs:63--101; research/v4/lib/metrics.mjs:43--46; research/v4/THESIS-PROTOCOL.md:64--101; tests/integration/research-local-api.test.mjs:21--105; tests/integration/d1-booking-concurrency.test.mjs:6--110. T01 melaporkan P0 terkonfirmasi 0, P1 8, P2 3, bukan sertifikasi keamanan atau bukti live.

Historical baseline CI #174: https://github.com/WildaniDanialNafis/nawasena/actions/runs/53252462693, job 164912663930, 153 unit + 25 integration passed, artifact 18446649903 menurut log T01. Bukti ini tidak boleh dipromosikan untuk SHA baru. T02A tidak mengubah source code, package/lockfile, workflow, protocol historis, dataset, database atau test. Referensi historis Research V4 tidak dihapus; refresh protocol/REFERENCES.md/.bib dan manifest fingerprint secara konsisten di T02B setelah review, bukan mengubah artefak run lama. Tidak ada akses production/secrets, remote migration, deployment, merge main, Linear atau Slack. Semua commit hanya setelah exact diff dan parent disetujui.
