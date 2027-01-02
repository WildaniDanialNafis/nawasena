# T02C — Kontrak formal online interval scheduling dan transaction locking

Tanggal: 2027-01-02 (Asia/Jakarta)
Parent: 594da7590e392ccf251fbe962c0cee0003301e5ad033ff9c8661a7601eb78f22
Status: proposed method contract; bukan implementasi baru, bukan hasil native MySQL, dan belum disetujui pembimbing.
Judul: Penerapan Metode Interval Scheduling dan Transaction Locking untuk Mencegah Double Booking pada Sistem Pemesanan Kamar Hotel Berbasis Web.

## 1. Keputusan metodologis yang diusulkan

Gunakan **online interval scheduling berbasis admission non-preemptive per unit kamar**, bukan greedy earliest-finish offline. Permintaan datang tanpa mengetahui seluruh permintaan masa depan; booking confirmed tidak dipindah atau dibatalkan untuk mengoptimalkan jumlah booking. Keputusan admission menerima setiap interval valid yang kompatibel dengan keadaan relevan pada titik keputusan, atau menolak konflik. Tujuan utama keselamatan (tidak ada double booking) dan admission yang benar, bukan memaksimalkan cardinality global. Tidak menjamin FIFO, fairness, competitive ratio, kapasitas produksi atau optimum offline. Pada urutan serial tetap, tanpa perubahan status lain, keputusan accept-if-compatible menghasilkan himpunan maximal relatif terhadap request yang diberikan (tidak dapat menambah request yang ditolak tanpa konflik), bukan maximum. Dalam sistem nyata cancellation bisa mengubah keadaan sehingga klaim maximal untuk himpunan akhir tidak berlaku otomatis.

T02B-L01: Boyar dkk. (2026), JCSS, https://doi.org/10.1016/j.jcss.2026.103795, abstrak jurnal dan accepted manuscript prosiding 2023 yang dibedakan di T02B. Ini landasan model online; Nawasena tidak mengimplementasikan prediction atau teori competitive ratio paper tersebut. T02B-L02: Doki dkk. (2026), JIP, https://doi.org/10.2197/ipsjjip.34.140, §§2.4--3.1, menjelaskan anomali range read/phantom dan perlindungan pembacaan; bukan implementasi node locking paper. T02B-L03: Cui dkk. (2025), PVLDB, https://doi.org/10.14778/3742728.3742747, inspirasi final-state oracle; L04: Kessel & Atkinson (2024), JSS, https://doi.org/10.1016/j.jss.2024.111971, stimulus-response/evidence. L06 Chen dkk. (2025), https://doi.org/10.3390/app15116341, contention dan concurrency; L07 Japke dkk. (2025), https://doi.org/10.1145/3715322, variabilitas dan pengukuran berulang. Jendela jurnal 2023--2026/2027 yang sudah terbit tetap berlaku. Full text jurnal L01, klasifikasi PVLDB dan pilihan model perlu review pembimbing; tidak ada klaim systematic review atau novelty universal.

Kontra-contoh terhadap algoritme offline: pada kamar sama, stream [1,5), [1,2), [2,3), [3,4), [4,5) yang datang persis dalam urutan tersebut. Admission online menerima interval pertama, menolak empat sisanya. Pemilihan offline maksimum menerima empat yang lebih pendek. Ini bukan kegagalan keselamatan online, melainkan perbedaan objective dan informasi. Jika pembimbing mensyaratkan earliest-finish klasik, desain harus didefinisikan ulang secara eksplisit sebelum mengubah source atau eksperimen; tidak sekadar mengganti label overlap check menjadi algoritme optimal.

## 2. Model, precondition dan postcondition

Definisikan waktu t sebagai ordinal hari kalender valid UTC (tanggal hotel tanpa jam; canonical YYYY-MM-DD, tahun 1000--9999). Booking b = (id, user, room, a, z, status), a = check_in dan z = check_out, interval I(b) = [a,z). Domain request valid: referensi user/kamar valid dan eligible sesuai runtime, a < z, 1 <= z-a <= 365. Kapasitas/jumlah tamu bukan bagian dari bukti interval ini; validasi produk tetap berlaku dan tidak boleh dilemahkan. Untuk dataset V4, user/room eligible ditentukan oleh fixture terisolasi dan validasi input. Gunakan ID kamar fisik, bukan tipe kamar.

Dua booking confirmed berkonflik iff room(b)=room(c) AND a_b < z_c AND a_c < z_b. Set C_r = booking confirmed committed untuk kamar r. Invariant I: untuk setiap b != c dalam C_r, I(b) dan I(c) tidak beririsan. Adjacent: z_b = a_c atau z_c = a_b, kompatibel; cancelled tidak termasuk C_r. Booking ID dan metadata harus tetap valid, tidak ada write orphan/parsial. Availability adalah snapshot informatif, bukan reservasi dan bukan guarantee admission.

Admission benar berarti pada titik keputusan yang diserialisasi: request invalid ditolak tanpa mutasi; request eligible dan tidak berkonflik diterima bila transaksi berhasil; request overlap ditolak dengan business conflict; error storage/lock timeout/deadlock/commit tidak pasti bukan business conflict dan tidak dihitung sebagai admission sukses. Pengembalian HTTP 201 hanya sesudah commit terkonfirmasi. Kegagalan jaringan setelah commit dapat menghasilkan row tanpa response; jangan mengklaim exactly-once HTTP tanpa mekanisme idempotensi. Untuk eksperimen, reconciliation mendeteksi kasus tersebut sebagai run tidak valid; tidak otomatis retry dan tidak menghapus raw evidence.

Derivasi: dua interval valid tidak overlap iff z_b <= a_c OR z_c <= a_b. Negasi dengan De Morgan menghasilkan a_c < z_b AND a_b < z_c. Oracle independen dapat menggunakan max(a_b,a_c) < min(z_b,z_c) untuk tanggal ordinal; jangan panggil fungsi yang diuji. Karena interval diskret hari, N(b) = {d | a_b <= d < z_b}, dan overlap iff N(b) intersect N(c) tidak kosong. Bukti: jika beririsan, max(start) adalah sebuah ordinal hari yang lebih kecil dari min(end); sebaliknya satu hari bersama memenuhi kedua ketidaksamaan. Pemilihan strict < membuat checkout tidak diklaim.

## 3. Whitebox baseline dan gap (baris pada parent)

| Kode / bukti | Temuan terverifikasi secara statis | Tindak lanjut |
|---|---|---|
| lib/booking-validation.ts:28--69,86--92 | Parser tanggal, batas 365 dan predikat half-open sudah benar secara struktur; fungsi overlap saja tidak membuktikan keputusan scheduling lengkap. | Unit test oracle independen dan kontrak admission; tidak menambah algoritme sorting yang tidak digunakan. |
| research/v4/local-api.mjs:11--14,43--67 | S0 no conflict read; S1 check then delay/insert; S2 begin -> rooms FOR UPDATE -> conflict SELECT biasa -> insert -> commit. User lookup sebelum transaction. | T03: pastikan current-state read setelah lock, engine/session isolation, writer scope, rollback; jangan menyatakan bug native tanpa bukti. |
| research/v4/local-api.mjs:35--40,68--79 | Reject rollback dan catch/destroy jika rollback gagal. | T03: fixture dan native fault paths, commit failure/connection lifecycle. |
| research/v4/local-api.mjs:109--123; app/api/availability/route.ts:20--34 | Availability menggunakan predikat set yang sama, tetapi snapshot bisa stale. | Tes paritas predicate, booking tetap authoritative. |
| app/api/booking/route.ts:24--30,53--85,88--102 | Hosted production mode memblokir kontrol S0/S1; kode development D1 masih direct insert; S2 uses batch dan menterjemahkan uniqueness conflict. | T03 audit seluruh writer; usulan isolasi kontrol MySQL dari jalur D1 normal, bukan menghapus kontrol S0/S1 Research V4. |
| lib/d1-booking.ts:11--27,34--65,68--79; db/d1/migrations/0002_booking_night_claims.sql:6--29 | Batch booking/claims, PK(room_id,stay_date), atomik cancellation, parameter list konstan. | T03 bukti completeness, identity binding, all-writer safety; bukan MySQL row lock. |
| db/d1/migrations/0003_booking_integrity_and_fk_indexes.sql:37--66,68--91 | Trigger menguji klaim yang ada dan freeze jika memiliki claim; tidak tampak mekanisme pada bagian ini yang memaksa setiap confirmed row memiliki seluruh klaim. | F07 tetap open: audit insert/update/delete claims langsung dan migrasi lanjutan; perbaikan harus additive, tidak ubah migrasi 0001--0007. |
| tests/integration/research-local-api.test.mjs:21--45,74--105 | Mock adapter menguji sequence/rollback; bukan dua sesi InnoDB yang benar-benar lock. | TG-02 tetap Open. |
| tests/integration/d1-booking-concurrency.test.mjs:6--32,61--112 | Local D1 20 competing helper calls, tepat 1 sukses, 19 unique rejects, adjacency dan cancellation/rollback. | Pertahankan regression; perlu bukti bypass writer/claim completeness. |
| research/v4/validate-run.mjs:63--91 | S2 hanya menolak overlap >0 dan consistency bukan 100%; accepted_count=0 masih diizinkan untuk hotspot walaupun slot awal kosong. | F03/T05: oracle valid admission dan final-state reconciliation fail closed, tidak melemahkan kontrol positif S0/S1. |

Tidak menggunakan database remote untuk verifikasi. Bukti kode di atas bukan klaim bahwa semua path sudah terbukti runtime. Scope tidak menyatakan gap sebagai P0 baru tanpa reproduksi dan audit penuh; temuan penelitian terdahulu tetap terbuka.

## 4. Pseudocode operasional dan variabel eksperimen

Common: validate request; check valid user reference; identify eligible room; use parameterized predicates; reject invalid/unavailable without write. MySQL only, isolated Research V4, no HTTP remote. S0: intentionally direct INSERT confirmed; commit autocommit; return 201. S1: read room status and overlapping confirmed rows, if found return 409 BOOKING_CONFLICT; otherwise retain existing configured race delay (default 50 ms) and INSERT in a separate autocommit statement; return 201. Race scenario: two clients read no conflict before either inserts, both can commit overlapping rows. Do not remove this positive control. Delay confounds performance; report actual treatment with delay, no intrinsic overhead claim.

Proposed S2 (same outer response contract, implementation T03):

```text
validate request and user reference
acquire dedicated connection
begin transaction
try:
    lock existing room row by primary key (SELECT ... FOR UPDATE)
    if not found or not eligible: rollback; reject
    read confirmed overlap after lock with current-read semantics
    if any conflict: rollback; 409 BOOKING_CONFLICT
    insert confirmed booking with exact request identity
    commit
    return 201 and committed booking id
catch:
    rollback if transaction open; destroy connection on rollback failure
    return classified error (not a fake 409 / not 201)
finally: release usable connection
```

Lock must be on existing row independent of matching booking set, not just existing conflicting bookings (empty hotspot would otherwise be unsafe). Connection cannot be shared concurrently; no lock released before decision commit. Current-read guarantee proposal: use a locking/current read for the conflict predicate in S2 or explicitly establish and verify READ COMMITTED on every relevant trial session; choose after native test of lock behavior and bound side effects. Prefer explicit scoped current read over reliance on pooled implicit isolation. If changing isolation as a factor, hold it constant across comparable strategies and version protocol; do not silently change only S2 or benchmark settings. Preserve S1 normal nonlocking read. Do not claim that SQL keyword alone prevents stale snapshots, gap locks/deadlocks, or serializes writers that ignore the room lock. MySQL Context7 /websites/dev_mysql_doc, Working with Locking (https://dev.mysql.com/doc/x-devapi-userguide/en/working-with-locking.html), 2027-01-02: exclusive lock has FOR UPDATE semantics, waits on opposing lock, lasts until transaction ends; nonlocking consistent reads can ignore locks/read old versions. Technical documentation not journal. T03 must verify actual InnoDB and MySQL 8.x behavior (session isolation/transaction, wait/deadlock/rollback) rather than assuming vendor behavior from docs.

Proof S2, conditional on A1--A5:
- A1 initial C_r meets I; A2 canonical valid intervals and exact status filter; A3 all relevant writers for same room (insert, move, reactivation, status transitions changing occupancy) acquire common exclusive room lock; cross-room moves require both locks in deterministic order or are prohibited. A4 current committed state seen after acquiring lock, conflict read and insert same transaction, no independent mutation interleaves on r. A5 atomic commit/rollback; result does not report successful commit before commit.
- Order successful critical sections for r by lock acquisition. Base case C_r contains no overlaps. Inductive step: if reject/rollback, C_r unchanged; cancel removes an interval and cannot create overlap; if accept b, read confirms no existing interval conflicts with b. All pairs already in C_r satisfy I and every new pair involving b satisfies I, so C_r union {b} satisfies I. Atomic rollback preserves prior C_r. With assumptions, induction proves I after any finite sequence for every room. Independent rooms share no booking-conflict predicate; DB engine or pool may still introduce waiting.
- Admission completeness: for a valid eligible request at its locked decision point, with no conflict and successful storage, insert is required. A system that rejects every request satisfies safety but fails admission. Do not turn availability, lock wait or infrastructure failure into false BOOKING_CONFLICT. No claim of global serializability of later application operations, fairness, or zero observed error outside tested scope.

## 5. D1 hosted equivalent safety goal, different mechanism

D1 retains S2-compatible behavior, not the MySQL S2 locking experiment. A pre-check may reject conflict early but is not concurrency authority. Current helper enumerates dates, builds booking INSERT and full unique claims, commits as one batch. Vendor evidence: Context7 /llmstxt/developers_cloudflare_d1_llms-full_txt, D1Database batch(), https://developers.cloudflare.com/d1/worker-api/d1-database (2027-01-02): statements execute sequentially in a SQLite transaction and a failure aborts the entire batch; no explicit BEGIN/COMMIT in D1 batch.

Define J: each confirmed b has exactly claims {(room(b),d,b.id) for d in N(b)}, all other claims forbidden; uniqueness U: at most one claim for (room,d). If J and U hold, two overlapping confirmed bookings imply shared d and two claims for same key, contradict U. Atomic creation and cancellation preserve J/U if all writers follow the protocol; direct deletion of claim or missing claims can violate J without violating U, invalidating proof. For migration design, recommend explore DB-owned claim creation on confirmed insert and protection against inconsistent direct writes; compare against existing helper to avoid duplicate creation. Require tests on empty and historical local DB, reconciliation of existing rows, diagnostic fail-closed for conflicts/orphans, no destructive remediation, no changes to remote DB. Select exact additive migration with user approval later. Cancellation/paid/refund lifecycle tests cannot be weakened. No D1-vs-MySQL performance claims in Research V4.

## 6. Predeclared tests and oracle (proposed, none newly run)

For baseline confirmed room R1 [2031-01-10,2031-01-14), R2 empty, all dates valid, user/room eligible. Each row below starts with same baseline unless otherwise noted. Expected business results apply to interval admission (S1 sequential/S2), not intentional S0. Use two independent oracle implementations: date ordinal max/min pairwise for state; small enumeration of valid serial admissions for concurrent sets (do not enumerate factorial orderings at 200 requests). Assert exact new row IDs and count, baseline unchanged, no DB changes on reject. No performance threshold inferred from literature.

| Case ID | Input / fixture | Expected |
|---|---|---|
| A01 | R1 [10,14) | 409 conflict, no row |
| A02 | R1 [08,11) and separately [13,16) | 409 each, no row |
| A03 | R1 [11,13) and separately [08,16) | 409 each, no row |
| A04 | R1 [08,10) and separately [14,16) | 201, exact row/claims; adjacent valid |
| A05 | R1 [16,18), R2 [10,14) | 201 each; no overlap |
| A06 | Baseline cancelled instead of confirmed; R1 [10,14) | 201 after cancellation released occupancy |
| A07 | Equal/reversed date, invalid calendar date, malformed ID | 400, no writes; leap-day valid control |
| A08 | 365 nights vs 366 on empty eligible room | 201 vs 400; exactly 365 D1 claims on accepted |
| A09 | Nonexistent user/room, unavailable room | Existing 400/409 contract, no writes |
| C01 | Empty hotspot N valid identical attempts, N=1/10/50/100/200 | S2 exactly 1 HTTP 201 + N-1 409 BOOKING_CONFLICT, 1 persisted matching row, 0 pairwise overlaps, no unexpected response |
| C02 | Preoccupied hotspot N valid identical attempts | S2 0 accepted and N business conflicts, baseline unchanged; proves difference from C01 |
| C03 | Two sessions hold/wait on same room row; first commits | Second observed waiting until release; then conflict read sees new row, rejects |
| C04 | Same as C03, first rolls back | Second sees no committed conflicting row, 201; one committed new row; no partial state |
| C05 | Concurrent adjacent/different room valid requests | Both accepted; zero overlap, no artificial conflict; don't require zero engine latency |
| C06 | Inject insert/commit/rollback fault, timeout/deadlock handling | No false success, no illegal partial state; if commit acknowledgement ambiguous, preserve diagnostics and invalidate experimental trial |
| C07 | Identical empty hotspot controls | S0 accepts N, N(N-1)/2 unordered overlap pairs for N>1; S1 positive race at least one high-concurrency hotspot trial in V4 |
| D01 | D1 batch overlap, direct missing/partial claim inserts, direct claim deletion/update, reactivation, cancellation | Exact J/U or fail closed; no orphan, duplicate, partial booking, lifecycle regressions; exercise all writer paths |
| V01 | Synthetic tampered evidence: zero S2 accepts in C01, mislabeled rejection, missing row, duplicate ID, phantom write, inconsistent metrics/hash | Validator rejects; positive matching C01 passes |
| V02 | Legitimate all-rejected preoccupied fixture C02 | Passes only when baseline proves no admissible interval, not blanket rejection |

A04--A08 expected acceptance is contingent on valid eligible inputs and no storage error; independent fixtures avoid creating extra baseline collisions. Existing V4 1,350 trials and 97,470 attempts, 30 repeats, 24 pilot, S1 forced delay and run failure criteria remain unchanged. Need test both correctness and non-vacuous admission. Report 0 accepted denominator as N/A for conflict rate, not success, in later versioned evidence schema. No pilot/full trial now.

## 7. Next implementation boundary & pass evidence

- Before modifying executable source: obtain approval for method definition (including online/nonoptimal model and MySQL-vs-D1 architecture) and exact implementation batch. Supervisor review remains unresolved. This contract is docs/progress-only.
- T03A: audit source writers and native MySQL schema/indexes; prepare exact diff for S2 current-read assurance, explicit session evidence, and native local two-connection regressions. Preserve existing fixture tests; confirm exclusive local disposable MySQL identity, version/engine, no remote or shared DB, separate execution approval. Reject unexpected failures, keep positive controls. No credential access.
- T03B: D1 completeness/atomicity, additive migration if needed; local empty/historical migration, claim equality, direct writes and cancellation/refund regressions. No migration applied remotely. Preserve Code-Level GO.
- T04/T05: dataset and validator separately. T05 must check C01/C02, raw request IDs and exact final DB state, not just summary. T02B and this contract are proposed amendments; actual Research V4 THESIS-PROTOCOL.md, REFERENCES.md/.bib, runner/validator protocol version and source fingerprints must be updated coherently in an approved later batch; historical run snapshots remain immutable.
- TG-01 cannot PASS merely from this contract, pending supervisor model/references approval and executed algorithm tests. TG-02 native MySQL, TG-03 D1 completeness, TG-04--TG-08 unchanged. Maintain seven Code-Level GO gates independently on each candidate SHA.
- No production, secrets, remote database, deployment, main merge, Linear or Slack. Do not make an extra commit just to record CI.
