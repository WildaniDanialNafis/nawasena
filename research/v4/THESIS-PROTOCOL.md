# Protokol eksperimen skripsi — Nawasena Stay V4

Versi protokol: 4.0.0  
Status: rancangan operasional yang harus disetujui pembimbing sebelum dipakai sebagai metode final.  
Jenis data bawaan: **data sintetis deterministik**, bukan rekaman pelanggan atau data observasi hotel nyata.

## 1. Tujuan dan pertanyaan penelitian

Tujuan protokol ini adalah mengukur kompromi antara konsistensi booking, pencegahan double booking, latensi, dan throughput untuk tiga strategi kontrol reservasi pada aplikasi Nawasena Stay:

- **S0 — direct insert:** pengecekan interval tidak dilakukan sebelum insert. Ini adalah pembanding kontrol yang memang diharapkan memperlihatkan anomali saat permintaan bersamaan.
- **S1 — check-then-act:** aplikasi membaca konflik, lalu menjalankan insert terpisah dengan jendela race yang dikonfigurasi. Kondisi ini menggambarkan race condition pada pemeriksaan dan penulisan yang tidak atomik.
- **S2 — row lock + transaction:** baris kamar dikunci dalam transaksi, interval diperiksa lagi, lalu booking disimpan atau ditolak. Ini adalah strategi integritas yang diharapkan tidak menghasilkan interval confirmed yang overlap.

Pertanyaan penelitian yang disarankan:

- **RQ1:** Bagaimana strategi S0, S1, dan S2 berbeda dalam jumlah pasangan interval booking confirmed yang overlap pada variasi pola beban dan konkurensi?
- **RQ2:** Bagaimana strategi tersebut berbeda dalam penerimaan request, latensi (mean, median, p95), dan throughput pada lingkungan pengujian yang direkam?
- **RQ3:** Apakah S2 mempertahankan konsistensi data pada semua trial yang valid?

Hipotesis perlu ditulis dan disetujui pembimbing sebelum eksperimen final. Formulasi awal yang dapat diuji: S0 menerima request hotspot tanpa pemeriksaan konflik dan berpotensi menghasilkan overlap; S1 berpotensi mengalami race pada beban paralel; S2 seharusnya tidak menghasilkan overlap confirmed. Hipotesis ini **bukan hasil penelitian** dan harus ditolak/ditinjau bila hasil pengamatan tidak mendukungnya.

## 2. Dasar metodologis dan batas penggunaannya

Rancangan mencatat tujuan/hipotesis, variabel, unit eksperimen, proses eksekusi, randomisasi, replikasi, lingkungan, raw evidence, analisis, dan ancaman validitas. Elemen ini sejalan dengan rekomendasi pelaporan eksperimen rekayasa perangkat lunak oleh Revoredo dkk. (2021) dan prinsip protokol, rantai bukti, pengumpulan data yang terencana, analisis, serta pelaporan oleh Runeson dan Höst (2009).

Model beban transaksi konkuren, akses yang tidak seragam, integritas transaksi, dan pelaporan performa terinspirasi secara konseptual dari benchmark OLTP TPC-C. Namun, **suite ini bukan implementasi TPC-C dan tidak boleh dilaporkan sebagai hasil TPC-C, tpmC, atau benchmark tersertifikasi**. Model operasi hotel dan distribusi sintetis di sini merupakan workload aplikasi khusus.

Pustaka rujukan dan tautan resmi terdapat pada `REFERENCES.md` dan `REFERENCES.bib`.

## 3. Dataset dan struktur relasional

### 3.1 Dataset bawaan

Generator deterministik menghasilkan populasi default berikut:

- 80 kamar pada lima tipe kamar dengan kapasitas, tarif dasar IDR, lantai, wing, dan view.
- 500 profil tamu fiktif dengan email di domain `.test`, segmen, tier loyalitas, kota contoh, dan tanggal profil.
- Baseline booking selama horizon 120 hari, durasi menginap 1–7 malam, channel, lead time, jumlah tamu, tarif per malam, dan total harga.
- Status `confirmed`/`cancelled`, kamar maintenance yang dikecualikan dari booking, serta satu interval hotspot yang sengaja kosong untuk eksperimen kontrol.

Angka di atas adalah **parameter desain**, bukan klaim komposisi industri hotel Indonesia. Tarif, komposisi segmen, channel, cancellation rate, dan okupansi harus disebut sebagai asumsi sintesis kecuali dikalibrasi terhadap data properti yang sah dan dianonimkan. Nilai aktual dataset dibaca dari `dataset-manifest.json`, bukan disalin dari contoh di dokumen.

### 3.2 Entitas dan integritas

Tabel aplikasi yang digunakan di database eksperimen adalah `users`, `rooms`, dan `bookings`. Skema riset menambahkan:

- `research_v4_room_types`: kamus tipe kamar dan tarif standar.
- `research_v4_room_profiles`: atribut ruang, satu-ke-satu ke `rooms`.
- `research_v4_guest_profiles`: segmen dan atribut sintetis, satu-ke-satu ke `users`.
- `research_v4_booking_fixtures`: snapshot baseline yang digunakan untuk memulihkan baseline tiap trial.
- `research_v4_runs`: identitas run, konfigurasi, lingkungan, fingerprint source, dan status.
- `research_v4_trials`: agregat metrik per trial.
- `research_v4_request_results`: hasil per request, terhubung ke trial.

Pemeriksaan dataset wajib memverifikasi referensi kamar/tamu, ID unik, email sintetis unik, panjang stay, kapasitas tamu, tarif-total, horizon tanggal, kamar tersedia, checksum CSV/JSON, dan nol overlap pada baseline confirmed. Interval booking memakai semantik half-open **[check_in, check_out)**: checkout sebuah booking boleh sama dengan check-in berikutnya.

### 3.3 Data nyata untuk skripsi

Jangan menamai data sintetis sebagai data hotel nyata. Jika klaim skripsi harus mewakili operasional properti nyata, ganti atau kalibrasikan distribusi sintetis dengan data booking yang diperoleh secara sah, telah dihapus identitas langsungnya, mendapat izin pemilik data/komite etik bila diperlukan, dan mengikuti kebijakan kampus. Jangan mengimpor nama, email, nomor telepon, atau catatan pelanggan ke artefak publik. Dokumentasikan aturan anonimisasi, periode data, pengecualian, data hilang, dan bias sampling.

Protokol bawaan runner saat ini secara sengaja menerima `synthetic: true`; untuk memasukkan data nyata, kembangkan dan audit importer berizin tersendiri, lalu revisi manifest, validator, persetujuan etik, dan metode skripsi. Jangan menghapus label synthetic hanya untuk meloloskan validator.

## 4. Variabel dan rancangan eksperimental

### Faktor bebas

| Faktor | Level pada profil thesis | Keterangan |
|---|---|---|
| Strategi | S0, S1, S2 | Algoritme kontrol booking |
| Konkurensi | 1, 10, 50, 100, 200 request | Banyak request yang diluncurkan sebagai satu burst untuk satu trial |
| Pola | `hotspot`, `mixed`, `distributed` | Berbagi satu slot, campuran 30% hotspot dan slot acak, atau request tersebar |
| Repetisi | 30 per kombinasi | Internal replication; bukan aturan universal dari jurnal |

Rancangan thesis berisi `3 strategi × 5 level konkurensi × 3 pola × 30 repetisi = 1.350 trial`. Total percobaan request teoritis adalah `3 strategi × 3 pola × 30 repetisi × (1+10+50+100+200) = 97.470 request attempts` jika semua request sampai ke server. `accepted_count` akan lebih kecil dari request attempts saat sistem menolak konflik atau kamar yang tidak tersedia.

Profil `pilot` adalah pemeriksaan singkat (`3 × 2 concurrency × 2 patterns × 2 repeats = 24 trial`); **jangan menggabungkan hasil pilot ke analisis final**. Gunakan pilot hanya untuk memastikan konfigurasi dan instrumentasi berfungsi, kemudian jalankan profil thesis pada run baru.

### Variabel terikat

- `overlap_pair_count`: jumlah pasangan booking berstatus confirmed pada kamar yang sama yang intervalnya beririsan.
- `conflicted_new_booking_count`: jumlah booking baru yang terlibat dalam setidaknya satu pasangan overlap.
- `double_booking_rate_percent`: conflicted new booking IDs dibagi accepted IDs × 100. Ini berbeda dari overlap-pair count; satu booking bisa muncul pada beberapa pasangan.
- `consistency_percent`: proporsi accepted request yang benar-benar tersimpan tepat satu kali dengan nilai user, kamar, dan tanggal yang sesuai, dibatasi dengan pemeriksaan referensial/interval yang invalid.
- `request_count`, `accepted_count`, jumlah response konflik, unavailable, 409 lainnya, dan unexpected response.
- Latensi request client-side (mean/median/p95) dan throughput burst (request attempts dibagi elapsed wall-clock seconds).

`throughput_requests_per_second` adalah throughput burst pada aplikasi lokal, **bukan** model kedatangan terbuka/open-loop dan bukan prediksi kapasitas produksi. Pengukuran latensi mencakup jaringan loopback, Next.js route, koneksi pool, serta query MySQL.

## 5. Pengendalian dan pelaksanaan

1. Gunakan satu versi source, satu Node/npm resolution snapshot (`package-lock.json`), seed yang dicatat, database MySQL khusus `hotel_booking_research_v4`, dan database dengan isolation level yang direkam.
2. Jalankan production build (`next build`) dan `next start` untuk penelitian, terikat pada `127.0.0.1`. Suite tidak membuka ngrok; target URL non-loopback ditolak runner.
3. Variabel `NAWASENA_RESEARCH_MODE=true` hanya boleh hadir pada proses penelitian lokal, bersama `DB_NAME=hotel_booking_research_v4`. Proxy menolak mode S0/S1 di production lain; reset API tetap tidak tersedia pada production.
   Server Research V4 menangani health, rooms, availability, booking dan verify melalui pool MySQL lokal yang sama. Sebelum percobaan, runner mencocokkan fingerprint nama database dan UUID instance MySQL dari endpoint health dengan koneksinya sendiri; HTTP redirect ditolak. Worker hosted tetap menggunakan D1 dan tidak memuat adapter MySQL penelitian.
4. Pastikan aplikasi lain, load generator lain, proses sinkronisasi, dan beban tidak terkait dihentikan. Catat CPU, memory, OS, runtime, versi paket, versi MySQL, SQL mode, transaction isolation, max connections, ukuran pool, lockfile hash, source hashes, seed, dan konfigurasi.
5. Runner memulihkan snapshot baseline sebelum setiap trial, menggunakan input request yang sama untuk semua strategi dalam blok, dan mengacak urutan strategi/blok secara deterministik. Jangan mengubah seed/delay/faktor di tengah run.
6. Pilot dulu. Jika pilot gagal, perbaiki lingkungan lalu buat run baru. Jangan menyambung trial berbeda ke satu run final.
7. Jalankan profil thesis penuh. Semua respons tak terduga, konsistensi <100%, S2 overlap, checksum tidak cocok, factor cell hilang/duplikat, atau S1 tidak menunjukkan overlap hotspot pada konkurensi tinggi akan membuat validasi gagal.
8. Simpan `request-level.csv`, `trial-level.csv`, `environment.json`, `dataset/`, `run-manifest.json`, `summary.csv`, dan `paired-contrasts.csv` tanpa diedit secara manual. Arsipkan SHA-256 dan source revision bersama skripsi.
9. Re-run validator sesudah menyalin hasil. Hasil hanya boleh disebut run lengkap bila `run-manifest.json` berstatus `completed` dan `validate-run.mjs` berhasil.

## 6. Analisis

Laporan yang otomatis dihasilkan berisi mean, standar deviasi sampel, confidence interval 95% per kelompok, metrik konsistensi, latency, throughput, dan paired contrasts antarstrategi menggunakan randomized block yang sama. CI t-distribution digunakan untuk ukuran sampel hingga 30 repetisi; hasilnya bersifat deskriptif dan asumsi interval perlu ditinjau.

Sebelum menyimpulkan hipotesis, periksa plot distribusi dan outlier, normalitas/robustness dari paired differences, efek ukuran (effect size), ketergantungan antartrial, multipel comparison, serta definisi denominator. Gunakan metode inferensial yang disepakati pembimbing/statistikawan; laporan otomatis **tidak menyebut perbedaan sebagai signifikan** hanya berdasarkan CI.

## 7. Kriteria kelulusan integritas

Run final harus memenuhi semua syarat berikut:

- Tepat 1.350 trial pada profil thesis dan 30 repetisi setiap cell yang direncanakan.
- Raw request rows sama dengan total request count yang direncanakan/tercatat per trial.
- Semua accepted 201 response cocok dengan satu row database dan nilai request persis sama.
- Tidak ada HTTP status tak diharapkan, data invalid, atau konsistensi selain 100%.
- S2 menghasilkan nol pasangan overlap.
- S0 hotspot menerima semua request dan menghasilkan expected collision evidence; S1 hotspot menunjukkan race pada setidaknya satu trial dengan concurrency ≥10.
- Hash seluruh artefak, manifest dataset, environment, source code, dan package lock lolos.

Kegagalan adalah hasil validasi yang perlu diselidiki, bukan alasan menghapus trial buruk atau mengedit CSV. Run gagal disimpan sebagai partial diagnostic dan tidak boleh dianalisis sebagai hasil final.

## 8. Threats to validity

- **Construct validity:** request burst dan metrik overlap memodelkan satu jenis race booking, bukan semua operasi hotel.
- **External validity:** workload sintetis, ukuran dataset, satu host lokal dan satu versi MySQL tidak mewakili semua hotel, cloud, atau jaringan.
- **Internal validity:** background load, cache/warm-up, autoincrement, query-plan, urutan trial, GC, dan temperatur perangkat dapat memengaruhi pengukuran. Randomisasi, block pairing, lockfile, source hashes, dan environment manifest membantu tetapi tidak menghapus semua confounding.
- **Conclusion validity:** 30 repetisi tidak otomatis menjamin power statistik cukup. Analisis paired, asumsi, effect size dan kemungkinan multiple comparisons perlu ditinjau.
- **Reproducibility:** hasil hanya dapat dibandingkan langsung jika code hash, seed, dependensi, MySQL/SQL mode/isolation, perangkat, dan konfigurasi faktor tersedia.

Protokol ini membuat hasil lebih dapat diaudit; protokol tidak otomatis membuat data sintetis representatif bagi populasi hotel.

## Reproducibility and immutable run artifacts

Before interpreting any outcome, retain the actual `package-lock.json` created on the test machine. Each run snapshots the lockfile, protocol, references and source manifest, and records SHA-256 hashes for the dataset, configuration, request-level records, trial-level records and analysis outputs. Validation is run before analysis and again after analysis so the final `analysis-manifest.json` is checked against the reports it describes. A failed or incomplete run is retained as a failed artifact; raw observations must not be silently edited. Record Node.js/npm, MySQL version, SQL mode, isolation level, hardware/OS, seed, dataset date, concurrency schedule and relevant runtime settings with each run.

The literature is used to motivate explicit research questions, operational definitions, protocol transparency, threats-to-validity discussion and reproducibility. It is not used to invent expected measurements. The dataset generated by this package is synthetic and must be described as such in the thesis.
