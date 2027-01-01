# Data dictionary — Nawasena Stay research V4

Semua data pada sampel bawaan bersifat sintetis. ID deterministik hanya berlaku di dataset tersebut; jangan digabungkan dengan identitas pengguna atau data produksi.

## Generated dataset files

| File | Grain | Fields penting |
|---|---|---|
| `room-types.csv` | Satu baris per tipe kamar | `code` stable code, `capacity`, `rate` tarif dasar IDR |
| `rooms.csv` | Satu baris per kamar | `id`, `room_number`, `type_code`, `capacity`, `status`, `floor`, `wing`, `view_type`, `base_rate_idr` |
| `guests.csv` | Satu baris per tamu sintetis | `id`, `email` pada `.test`, `segment`, `loyalty_tier`, kota contoh, `created_at` |
| `baseline-bookings.csv` | Satu baris per booking snapshot | `booking_id`, referensi tamu/kamar, tanggal half-open, status, channel, adults/children, lead time, tarif per malam, total amount, durasi |
| `dataset.json` | Satu snapshot kanonis | Semua entitas, seed, horizon, reserved hotspot, dan ringkasan profil |
| `dataset-manifest.json` | Satu manifest dataset | Identitas generator, seed, rentang tanggal, ringkasan, checksum SHA-256 tiap file |

Nilai channel: `direct_web`, `mobile`, `ota`, `corporate`, `walk_in`. Segmen tamu: `leisure`, `business`, `family`, `long_stay`. Tier: `none`, `silver`, `gold`, `platinum`. Status kamar contoh: `available`, `maintenance`. Status booking: `confirmed`, `cancelled`. Checkout tidak termasuk ke dalam malam yang ditempati; contoh `[2030-01-01, 2030-01-03)` berdurasi dua malam.

## Relational research schema

| Table | Primary grain | Relasi dan penggunaan |
|---|---|---|
| `users` | Identitas tamu sintetis | ID yang dirujuk oleh booking dan `research_v4_guest_profiles` |
| `rooms` | Satu kamar | ID yang dirujuk oleh booking dan `research_v4_room_profiles` |
| `bookings` | Satu interval booking | Tabel aplikasi yang diuji oleh API booking; hanya `confirmed` yang dihitung untuk overlap |
| `research_v4_room_types` | Satu tipe kamar | Lookup kode tipe, tarif dasar, kapasitas default |
| `research_v4_room_profiles` | Satu kamar | Nomor/lantai/wing/view; FK ke rooms dan room types |
| `research_v4_guest_profiles` | Satu tamu | Segmentasi sintetis; FK ke users |
| `research_v4_booking_fixtures` | Satu baris baseline | Snapshot yang diinsert kembali sebelum setiap trial; bukan tabel sumber transaksi produksi |
| `research_v4_runs` | Satu run eksperimen | Factor configuration, environment, source hashes, status, artifact hashes |
| `research_v4_trials` | Satu strategi per blok/faktor/repetisi | Agregat status HTTP, konsistensi, double-booking, latency dan throughput |
| `research_v4_request_results` | Satu request dalam trial | Raw HTTP result, body identifiers, status, latency; FK ke trial |

## Raw trial measurements

`request-level.csv` menyimpan satu row per request: run/trial/block IDs, strategy, workload, concurrency, repetition, seed, nomor request, synthetic user/room/date interval, HTTP status, response code, booking ID jika diterima, latency, accepted flag.

`trial-level.csv` menyimpan satu row per trial: jumlah request diterima, konflik business, kamar tidak tersedia, 409 lain, response tak terduga, overlap pairs, unique conflicted booking IDs, consistency, mean/median/p95 latency, dan burst throughput.

Jangan mencampur `overlap_pair_count` dengan `conflicted_new_booking_count`; satu booking bisa membuat beberapa pasangan overlap. Jangan membandingkan legacy V3 `tests/results/load-test-results.csv` dengan run V4 sebagai observasi yang identik: V3 adalah artefak benchmark historis dengan skema faktor yang berbeda dan fingerprint sumber tersendiri.
