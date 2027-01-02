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

## Dataset evidence and calibration boundary (T04A)

The checked-in V4 sample and its manifest remain historical immutable inputs. Validate all five required file hashes, exact CSV-to-JSON content, manifest metadata and deterministic replay with the recorded seed, base date, population, horizon and experiment offset. Replay supports reproducibility of the synthetic generator, not external validity. Do not regenerate the checked-in sample in place.

The 80 rooms, 500 guests, 120 days, five room categories, 1–7-night stay, pricing, channel and segment weights, cancellation probability, and occupancy are synthetic design choices from the generator. The sample's observed **synthetic** summary is 2,111 bookings, 1,938 confirmed, 173 cancelled, 61.84% occupancy and zero confirmed overlap; none of these are measured hotel-industry statistics. Keep fixture data independent of performance experiment results.

Calibration decision remains open for the supervisor (TG-04). Either approve synthetic-only scope (claims confined to the controlled workload), or approve an aggregate calibration plan. The candidate D01 in docs/progress/T02-THESIS-RESEARCH-STANDARD.md is a dataset, not a journal or verified Indonesian property sample. Before using it, confirm access and license, dictionary, sampling period, missingness, and privacy; quantify duration, cancellation and lead-time distributions where supported, document transformations, uncertainty and differences from the synthetic assumptions. Never infer actual double booking from room type, or import customer records into staging or production. Any revised synthetic distribution must have a versioned generator/dataset, source provenance, explicit approval, independently checked checksum, and a new evidence snapshot. No calibration has been performed as part of this change.

## Request-level evidence reconciliation (T05A)

The validator replays the randomized complete-block schedule and each request payload from the archived seed and dataset. Trial and request IDs, factor metadata, request coverage, HTTP status, accepted flags, booking IDs and response category counts must reconcile. Accepted booking IDs must be unique within a trial; reset may reuse IDs across trials. Mean, nearest-rank median and p95 latency are recomputed from request-level latency. Double-booking rate is recomputed from the reported conflicted-new count and accepted count. Overlap and persistence metrics still require independent persisted-state evidence; positive throughput is checked but exact throughput cannot be recomputed without the measured burst duration. These checks reject inconsistent evidence, not maliciously coordinated fabrication, and do not replace real controlled pilot/thesis observations.

## Persisted-state evidence (T05B, evidence format 1)

Trial and request CSV files contain exactly one header followed by data-only appends. Each trial archives a gzip-compressed JSON line in `booking-state.jsonl.gz`, containing run/trial/order identity, measured burst seconds, and all booking rows before and after the measured burst (IDs, interval, status, creation timestamp and FK-existence indicators). Pre/post capture and compression execute outside the measured burst; this adds controlled inter-trial overhead and potential cache effects and must be disclosed. Independent replay compares the complete baseline and verifies exact accepted-row correspondence, absence of extra bookings, half-open overlap pairs, distinct conflicted new IDs, consistency and throughput. The archive is hashed in the run and analysis manifests and streamed during validation. The archive contains only isolated synthetic experiment data. Existing archived runs stay immutable and need their original validator; they cannot be promoted to evidence format 1 without a fresh experiment. Hashes detect inconsistency, not an adversary fabricating an entire self-consistent run.

## Disposable CI pilot (T06A)

The CI-only pilot uses a fresh MySQL 8.4 container, pinned server RSA public key and UUID, synthetic data with seed 20261019 and fixed base date 2026-10-19, local-only HTTP and exact pilot factors (24 trials, 720 requests). The pilot artifact retains dataset, source/lock/manifest snapshots, raw CSVs, compressed booking snapshots, image digest metadata and analysis outputs; incomplete runs retain partial evidence. The application log is excluded from upload. CI runners are ephemeral and shared; pilot latency is an instrumentation check only, not final thesis evidence. The job never runs on staging dispatch, never uses existing .env or cloud credentials and never changes the existing seven code-level gates. Final thesis observations require a distinct controlled run and supervisor-approved synthetic/calibration scope.

### CI pilot account bootstrap correction (T06A1)

CI #187 failed before dataset generation with MySQL error 1141 (no such grant). The disposable launcher must explicitly create the fresh research account, grant only four DML privileges per exact base table, and verify the resulting privilege metadata before any seed or experiment. No database-wide wildcard grant, inherited account, broader grant or ignored SQL error is permitted. The failure artifact contains image digest metadata only; it is not a pilot observation.
