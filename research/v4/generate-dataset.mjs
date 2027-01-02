#!/usr/bin/env node
import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const GENERATOR_VERSION = "4.0.0";
const DEFAULTS = {
  seed: 20261019,
  rooms: 80,
  guests: 500,
  horizonDays: 120,
  experimentOffsetDays: 45,
  output: resolve(ROOT, "research/v4/data/sample"),
};

function parseArgs(argv) {
  const options = { ...DEFAULTS };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) throw new Error(`Argumen tidak dikenal: ${token}`);
    const key = token.slice(2);
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) throw new Error(`Nilai untuk --${key} wajib diisi.`);
    index += 1;
    if (key === "output") options.output = resolve(value);
    else if (["seed", "rooms", "guests", "horizon-days", "experiment-offset-days"].includes(key)) {
      const number = Number(value);
      if (!Number.isSafeInteger(number) || number < 1) throw new Error(`--${key} harus bilangan bulat positif.`);
      const mapping = { "horizon-days": "horizonDays", "experiment-offset-days": "experimentOffsetDays" };
      options[mapping[key] || key] = number;
    } else if (key === "base-date") options.baseDate = value;
    else throw new Error(`Argumen tidak dikenal: --${key}`);
  }
  options.baseDate ||= new Date().toISOString().slice(0, 10);
  validateOptions(options);
  return options;
}

function validateOptions(options) {
  if (!Number.isSafeInteger(options.seed) || options.seed < 1 || options.seed > 0xffffffff) {
    throw new Error("--seed harus bilangan bulat positif 32-bit (1–4294967295).");
  }
  if (![options.rooms, options.guests, options.horizonDays, options.experimentOffsetDays].every(Number.isSafeInteger)) {
    throw new Error("Parameter jumlah dan horizon harus bilangan bulat.");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(options.baseDate)
      || new Date(`${options.baseDate}T00:00:00.000Z`).toISOString().slice(0, 10) !== options.baseDate) {
    throw new Error("--base-date harus tanggal kalender valid YYYY-MM-DD.");
  }
  if (options.rooms < 10 || options.rooms > 500) throw new Error("Jumlah kamar harus berada pada rentang 10–500.");
  if (options.guests < 100 || options.guests > 10000) throw new Error("Jumlah tamu harus berada pada rentang 100–10000.");
  if (options.horizonDays < 60 || options.horizonDays > 365) throw new Error("horizon-days harus 60–365 hari.");
  if (options.experimentOffsetDays < 7 || options.experimentOffsetDays + 2 >= options.horizonDays - 5) {
    throw new Error("experiment-offset-days harus menyisakan jendela dua malam di dalam horizon.");
  }
}

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function weightedChoice(random, choices) {
  const threshold = random();
  let sum = 0;
  for (const [value, weight] of choices) {
    sum += weight;
    if (threshold < sum) return value;
  }
  return choices.at(-1)[0];
}

function addDays(iso, count) {
  const date = new Date(`${iso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

function isoDaysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / 86400000);
}

function csvEscape(value) {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function toCsv(rows, columns) {
  return `${columns.join(",")}\n${rows.map((row) => columns.map((key) => csvEscape(row[key])).join(",")).join("\n")}\n`;
}

const FIRST_NAMES = ["Aditya", "Aisyah", "Aldo", "Amira", "Anisa", "Arif", "Aulia", "Bagas", "Bima", "Citra", "Daffa", "Dewi", "Dimas", "Dinda", "Fajar", "Farah", "Fauzan", "Fitri", "Gilang", "Hana", "Hendra", "Intan", "Iqbal", "Jihan", "Kevin", "Laras", "Maya", "Nadia", "Naufal", "Nisa", "Putra", "Rafi", "Rahma", "Raka", "Rani", "Rizky", "Salsa", "Sari", "Taufik", "Wulan"];
const LAST_NAMES = ["Pratama", "Putri", "Saputra", "Lestari", "Wijaya", "Kusuma", "Hidayat", "Permata", "Santoso", "Ramadhan", "Nugraha", "Utami", "Firmansyah", "Maulana", "Anggraini", "Pangestu", "Wibowo", "Kurniawan", "Mahendra", "Pertiwi"];
const CITIES = ["Jakarta", "Surabaya", "Bandung", "Yogyakarta", "Malang", "Semarang", "Denpasar", "Medan", "Makassar", "Palembang", "Solo", "Bogor"];
const ROOM_TYPES = [
  { code: "standard", name: "Standard", capacity: 2, rate: 350000, share: 0.45 },
  { code: "deluxe", name: "Deluxe", capacity: 2, rate: 525000, share: 0.30 },
  { code: "family", name: "Family", capacity: 4, rate: 775000, share: 0.15 },
  { code: "suite", name: "Suite", capacity: 2, rate: 1150000, share: 0.075 },
  { code: "executive", name: "Executive", capacity: 3, rate: 1600000, share: 0.025 },
];
const SEGMENTS = [["leisure", 0.53], ["business", 0.22], ["family", 0.17], ["long_stay", 0.08]];
const LOYALTY = [["none", 0.62], ["silver", 0.24], ["gold", 0.11], ["platinum", 0.03]];
const CHANNELS = [["direct_web", 0.42], ["mobile", 0.27], ["ota", 0.25], ["corporate", 0.04], ["walk_in", 0.02]];
const STAY_LENGTHS = [[1, 0.16], [2, 0.29], [3, 0.24], [4, 0.14], [5, 0.09], [6, 0.05], [7, 0.03]];
const GAPS = [[0, 0.18], [1, 0.43], [2, 0.27], [3, 0.12]];

function buildDataset(options = {}) {
  const config = { ...DEFAULTS, ...options };
  config.baseDate ||= new Date().toISOString().slice(0, 10);
  validateOptions(config);
  const random = seededRandom(config.seed);
  const types = ROOM_TYPES.map(({ code, name, capacity, rate }) => ({ code, name, capacity, rate }));

  const rooms = [];
  for (let id = 1; id <= config.rooms; id += 1) {
    const normalizedPosition = (id - 0.5) / config.rooms;
    let cumulative = 0;
    let selectedType = ROOM_TYPES.at(-1);
    for (const type of ROOM_TYPES) {
      cumulative += type.share;
      if (normalizedPosition <= cumulative) { selectedType = type; break; }
    }
    const floor = 1 + Math.floor((id - 1) / Math.max(1, Math.ceil(config.rooms / 6)));
    const roomNumber = 100 + id;
    const unavailable = id % 37 === 0 ? "maintenance" : "available";
    rooms.push({
      id,
      room_number: String(roomNumber),
      name: `Kamar ${roomNumber}`,
      type: selectedType.name,
      type_code: selectedType.code,
      capacity: selectedType.capacity,
      status: unavailable,
      floor,
      wing: id % 2 === 0 ? "east" : "west",
      view_type: weightedChoice(random, [["city", 0.45], ["garden", 0.30], ["courtyard", 0.25]]),
      base_rate_idr: selectedType.rate,
    });
  }

  const guests = Array.from({ length: config.guests }, (_, index) => {
    const id = index + 1;
    const firstName = FIRST_NAMES[index % FIRST_NAMES.length];
    const lastName = LAST_NAMES[Math.floor(index / FIRST_NAMES.length) % LAST_NAMES.length];
    const sequence = String(id).padStart(5, "0");
    const createdOffset = Math.floor(random() * 730) + 1;
    return {
      id,
      name: `${firstName} ${lastName} ${sequence}`,
      email: `guest${sequence}@example.test`,
      segment: weightedChoice(random, SEGMENTS),
      loyalty_tier: weightedChoice(random, LOYALTY),
      home_city: CITIES[Math.floor(random() * CITIES.length)],
      country_code: "ID",
      created_at: addDays(config.baseDate, -createdOffset),
    };
  });

  const baselineBookings = [];
  const experimentBaseDate = addDays(config.baseDate, config.experimentOffsetDays);
  const reservedStartOffset = config.experimentOffsetDays;
  const reservedEndOffset = reservedStartOffset + 2;
  for (const room of rooms) {
    if (room.status !== "available") continue;
    let cursor = 1 + Math.floor(random() * 4);
    while (cursor + 1 < config.horizonDays) {
      const nights = weightedChoice(random, STAY_LENGTHS);
      if (cursor + nights > config.horizonDays) break;
      if (room.id === 1 && cursor < reservedEndOffset && cursor + nights > reservedStartOffset) {
        // Reserve a clean, realistic near-future interval for controlled hotspot treatment.
        cursor = reservedEndOffset + weightedChoice(random, GAPS);
        continue;
      }
      const checkIn = addDays(config.baseDate, cursor);
      const checkOut = addDays(checkIn, nights);
      const guest = guests[Math.floor(random() * guests.length)];
      const leadTime = weightedChoice(random, [[0, 0.04], [1, 0.08], [3, 0.12], [7, 0.18], [14, 0.20], [30, 0.20], [60, 0.13], [90, 0.05]]);
      const createdDate = addDays(checkIn, -leadTime);
      const arrivalDay = new Date(`${checkIn}T00:00:00.000Z`).getUTCDay();
      const weekendMultiplier = arrivalDay === 5 || arrivalDay === 6 ? 1.12 : 1;
      const seasonalMultiplier = cursor >= Math.floor(config.horizonDays * 0.65) ? 1.05 : 1;
      const nightlyRate = Math.round(room.base_rate_idr * weekendMultiplier * seasonalMultiplier / 1000) * 1000;
      const adults = room.capacity >= 4
        ? weightedChoice(random, [[2, 0.35], [3, 0.25], [4, 0.40]])
        : weightedChoice(random, [[1, 0.10], [2, 0.78], [3, 0.12]]);
      const children = room.capacity >= 4 ? weightedChoice(random, [[0, 0.45], [1, 0.30], [2, 0.25]]) : weightedChoice(random, [[0, 0.90], [1, 0.10]]);
      const status = random() < 0.08 ? "cancelled" : "confirmed";
      const channel = weightedChoice(random, CHANNELS);
      const hour = String(Math.floor(random() * 24)).padStart(2, "0");
      const minute = String(Math.floor(random() * 60)).padStart(2, "0");
      baselineBookings.push({
        booking_id: baselineBookings.length + 1,
        user_id: guest.id,
        room_id: room.id,
        check_in: checkIn,
        check_out: checkOut,
        status,
        created_at: `${createdDate} ${hour}:${minute}:00`,
        channel,
        adults: Math.min(adults, room.capacity),
        children: Math.min(children, Math.max(0, room.capacity - Math.min(adults, room.capacity))),
        lead_time_days: leadTime,
        rate_per_night_idr: nightlyRate,
        total_amount_idr: nightlyRate * nights,
        stay_nights: nights,
        guest_segment: guest.segment,
      });
      cursor += nights + weightedChoice(random, GAPS);
    }
  }

  const roomNightCapacity = rooms.filter((room) => room.status === "available").length * config.horizonDays;
  const occupiedNights = baselineBookings
    .filter((booking) => booking.status === "confirmed")
    .reduce((sum, booking) => sum + isoDaysBetween(booking.check_in, booking.check_out), 0);
  const dateTargetBookings = baselineBookings.filter((booking) => booking.room_id === 1
    && booking.check_in < addDays(experimentBaseDate, 2)
    && booking.check_out > experimentBaseDate);
  const confirmedOverlapPairs = countOverlapPairs(baselineBookings.filter((booking) => booking.status === "confirmed"));
  if (dateTargetBookings.length > 0) throw new Error("Invariant gagal: slot hotspot eksperimen harus kosong pada baseline.");
  if (confirmedOverlapPairs !== 0) throw new Error(`Invariant gagal: baseline memiliki ${confirmedOverlapPairs} pasangan booking confirmed overlap.`);

  const dataset = {
    dataset_id: `nawasena-synthetic-v4-seed-${config.seed}-${config.baseDate}`,
    synthetic: true,
    generator_version: GENERATOR_VERSION,
    seed: config.seed,
    base_date: config.baseDate,
    horizon_days: config.horizonDays,
    horizon_end: addDays(config.baseDate, config.horizonDays),
    experiment_base_date: experimentBaseDate,
    experiment_reserved_slot: { room_id: 1, check_in: experimentBaseDate, check_out: addDays(experimentBaseDate, 2) },
    rooms,
    room_types: types,
    guests,
    baseline_bookings: baselineBookings,
    profile: {
      room_count: rooms.length,
      guest_count: guests.length,
      baseline_booking_count: baselineBookings.length,
      confirmed_booking_count: baselineBookings.filter((booking) => booking.status === "confirmed").length,
      cancelled_booking_count: baselineBookings.filter((booking) => booking.status === "cancelled").length,
      unavailable_room_count: rooms.filter((room) => room.status !== "available").length,
      confirmed_occupancy_percent: Math.round((occupiedNights / roomNightCapacity) * 10000) / 100,
      confirmed_overlap_pairs: confirmedOverlapPairs,
      mean_length_of_stay: Math.round((baselineBookings.reduce((sum, booking) => sum + booking.stay_nights, 0) / Math.max(1, baselineBookings.length)) * 100) / 100,
      booking_channel_distribution: distribution(baselineBookings, "channel"),
      guest_segment_distribution: distribution(guests, "segment"),
      booking_status_distribution: distribution(baselineBookings, "status"),
    },
  };
  return dataset;
}

function distribution(rows, key) {
  const counts = Object.create(null);
  for (const row of rows) counts[row[key]] = (counts[row[key]] || 0) + 1;
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)).map(([name, count]) => [name, { count, percent: Math.round(count / Math.max(1, rows.length) * 10000) / 100 }]));
}

function countOverlapPairs(bookings) {
  const byRoom = new Map();
  for (const booking of bookings) {
    if (!byRoom.has(booking.room_id)) byRoom.set(booking.room_id, []);
    byRoom.get(booking.room_id).push(booking);
  }
  let pairCount = 0;
  for (const items of byRoom.values()) {
    items.sort((a, b) => a.check_in.localeCompare(b.check_in) || a.booking_id - b.booking_id);
    for (let index = 0; index < items.length; index += 1) {
      for (let next = index + 1; next < items.length && items[next].check_in < items[index].check_out; next += 1) {
        if (items[index].check_in < items[next].check_out && items[next].check_in < items[index].check_out) pairCount += 1;
      }
    }
  }
  return pairCount;
}

export { buildDataset, countOverlapPairs };

function sha256(text) { return createHash("sha256").update(text).digest("hex"); }

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const dataset = buildDataset(options);
  const output = options.output;
  await mkdir(output, { recursive: true });
  const roomTypesCsv = toCsv(dataset.room_types, ["code", "name", "capacity", "rate",]);
  const roomsCsv = toCsv(dataset.rooms, ["id", "room_number", "name", "type", "type_code", "capacity", "status", "floor", "wing", "view_type", "base_rate_idr"]);
  const guestsCsv = toCsv(dataset.guests, ["id", "name", "email", "segment", "loyalty_tier", "home_city", "country_code", "created_at"]);
  const bookingsCsv = toCsv(dataset.baseline_bookings, ["booking_id", "user_id", "room_id", "check_in", "check_out", "status", "created_at", "channel", "adults", "children", "lead_time_days", "rate_per_night_idr", "total_amount_idr", "stay_nights", "guest_segment"]);
  const files = {
    "room-types.csv": roomTypesCsv,
    "rooms.csv": roomsCsv,
    "guests.csv": guestsCsv,
    "baseline-bookings.csv": bookingsCsv,
  };
  const checksums = {};
  for (const [name, content] of Object.entries(files)) {
    await writeFile(resolve(output, name), content, "utf8");
    checksums[name] = sha256(content);
  }
  const rawJsonPath = resolve(output, "dataset.json");
  const rawJsonContent = `${JSON.stringify(dataset)}\n`;
  await writeFile(rawJsonPath, rawJsonContent, "utf8");
  checksums["dataset.json"] = sha256(rawJsonContent);
  const manifest = {
    dataset_id: dataset.dataset_id,
    synthetic: dataset.synthetic,
    generator_version: dataset.generator_version,
    seed: dataset.seed,
    base_date: dataset.base_date,
    horizon_days: dataset.horizon_days,
    horizon_end: dataset.horizon_end,
    experiment_base_date: dataset.experiment_base_date,
    experiment_reserved_slot: dataset.experiment_reserved_slot,
    profile: dataset.profile,
    generated_at_utc: new Date().toISOString(),
    output_files: checksums,
    methodological_note: "Seluruh entitas adalah data sintetis deterministik, bukan data pelanggan hotel nyata atau hasil pengukuran eksperimen. Hasil runtime harus direkam secara terpisah oleh runner.",
  };
  await writeFile(resolve(output, "dataset-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  console.log(`Synthetic dataset generated: ${output}`);
  console.log(JSON.stringify({ dataset_id: dataset.dataset_id, ...dataset.profile, experiment_reserved_slot: dataset.experiment_reserved_slot, checksums }, null, 2));
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  main().catch((error) => { console.error(`DATASET GENERATION FAILED: ${error.message}`); process.exitCode = 1; });
}
