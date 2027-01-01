import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { computeExperimentSourceHashes, EXPERIMENT_SOURCE_FILES } from "./experiment-source-files.mjs";

const path = resolve(process.argv[2] || "tests/results/load-test-results.csv");
const metadataPath = resolve(process.argv[3] || `${path}.meta.json`);
const expectedHeader = [
  "mode", "pengguna", "pola", "pengulangan", "permintaan_diterima",
  "pasangan_tumpang_tindih", "tingkat_double_booking", "konsistensi_data",
  "rata2_respons_ms", "p95_ms", "throughput",
];
const modes = ["s0", "s1", "s2"];
const users = [1, 10, 50, 100, 200];
const patterns = ["hotspot", "acak"];
const text = await readFile(path, "utf8");
const lines = text.trim().split(/\r?\n/);
if (lines.length < 2) throw new Error(`CSV kosong atau hanya memiliki header: ${path}`);
const header = lines[0].split(",");
if (header.join("|") !== expectedHeader.join("|")) {
  throw new Error(`Header CSV tidak sesuai. Ditemukan: ${header.join(",")}`);
}

const rows = lines.slice(1).map((line, index) => {
  const cells = line.split(",");
  if (cells.length !== expectedHeader.length) throw new Error(`Baris ${index + 2}: jumlah kolom salah.`);
  const row = Object.fromEntries(expectedHeader.map((key, cellIndex) => [key, cells[cellIndex]]));
  const numericKeys = ["pengguna", "pengulangan", "permintaan_diterima", "pasangan_tumpang_tindih", "tingkat_double_booking", "konsistensi_data", "rata2_respons_ms", "p95_ms", "throughput"];
  for (const key of numericKeys) {
    if (!Number.isFinite(Number(row[key]))) throw new Error(`Baris ${index + 2}: kolom ${key} bukan angka valid.`);
  }
  for (const key of ["pengguna", "pengulangan", "permintaan_diterima", "pasangan_tumpang_tindih"]) {
    if (!Number.isInteger(Number(row[key]))) throw new Error(`Baris ${index + 2}: ${key} harus bilangan bulat.`);
  }
  row.pengguna = Number(row.pengguna);
  row.pengulangan = Number(row.pengulangan);
  row.permintaan_diterima = Number(row.permintaan_diterima);
  row.pasangan_tumpang_tindih = Number(row.pasangan_tumpang_tindih);
  row.tingkat_double_booking = Number(row.tingkat_double_booking);
  row.konsistensi_data = Number(row.konsistensi_data);
  row.rata2_respons_ms = Number(row.rata2_respons_ms);
  row.p95_ms = Number(row.p95_ms);
  row.throughput = Number(row.throughput);
  if (!modes.includes(row.mode) || !patterns.includes(row.pola) || !users.includes(row.pengguna)) {
    throw new Error(`Baris ${index + 2}: kombinasi mode/pola/pengguna tidak dikenal.`);
  }
  if (row.pengulangan < 1 || row.pengulangan > 30) throw new Error(`Baris ${index + 2}: pengulangan harus antara 1 dan 30.`);
  if (row.permintaan_diterima < 0 || row.permintaan_diterima > row.pengguna) throw new Error(`Baris ${index + 2}: permintaan_diterima di luar rentang.`);
  if (row.pasangan_tumpang_tindih < 0) throw new Error(`Baris ${index + 2}: pasangan overlap negatif.`);
  if (row.tingkat_double_booking < 0 || row.tingkat_double_booking > 100) throw new Error(`Baris ${index + 2}: tingkat double booking di luar 0–100%.`);
  if (row.konsistensi_data < 0 || row.konsistensi_data > 100) throw new Error(`Baris ${index + 2}: konsistensi di luar 0–100%.`);
  if (row.rata2_respons_ms < 0 || row.p95_ms < 0 || row.throughput < 0) throw new Error(`Baris ${index + 2}: metrik performa negatif.`);
  if (row.mode === "s0" && row.permintaan_diterima !== row.pengguna) {
    throw new Error(`Baris ${index + 2}: s0 seharusnya menerima semua request kontrol; diterima ${row.permintaan_diterima}/${row.pengguna}.`);
  }
  if (row.mode === "s2" && row.pola === "hotspot" && row.permintaan_diterima !== 1) {
    throw new Error(`Baris ${index + 2}: s2 hotspot seharusnya menerima tepat satu booking; diterima ${row.permintaan_diterima}.`);
  }
  if (row.pola === "hotspot" && row.mode !== "s2") {
    const expectedPairs = row.permintaan_diterima * (row.permintaan_diterima - 1) / 2;
    if (row.pasangan_tumpang_tindih !== expectedPairs) {
      throw new Error(`Baris ${index + 2}: hotspot ${row.mode} seharusnya memiliki ${expectedPairs} pasangan overlap, ditemukan ${row.pasangan_tumpang_tindih}.`);
    }
  }
  return row;
});

const keyOf = (row) => `${row.mode}|${row.pengguna}|${row.pola}`;
const repeatsByCombo = new Map();
for (const row of rows) {
  const key = keyOf(row);
  const repeats = repeatsByCombo.get(key) || new Set();
  if (repeats.has(row.pengulangan)) {
    throw new Error(`Kombinasi ${key} memiliki nomor pengulangan duplikat: ${row.pengulangan}.`);
  }
  repeats.add(row.pengulangan);
  repeatsByCombo.set(key, repeats);
}
const expectedCombos = modes.length * users.length * patterns.length;
if (rows.length !== expectedCombos * 30) throw new Error(`Harus ada 900 baris data; ditemukan ${rows.length}.`);
for (const mode of modes) for (const userCount of users) for (const pattern of patterns) {
  const key = `${mode}|${userCount}|${pattern}`;
  const repeats = repeatsByCombo.get(key);
  if (!repeats || repeats.size !== 30) throw new Error(`Kombinasi ${key} harus memiliki 30 pengulangan; ditemukan ${repeats?.size || 0}.`);
  for (let repeat = 1; repeat <= 30; repeat += 1) {
    if (!repeats.has(repeat)) throw new Error(`Kombinasi ${key} kehilangan pengulangan ${repeat}.`);
  }
}

const totals = Object.fromEntries(modes.map((mode) => [mode, rows.filter((row) => row.mode === mode).reduce((sum, row) => sum + row.pasangan_tumpang_tindih, 0)]));
const s2 = rows.filter((row) => row.mode === "s2");
const s0 = rows.filter((row) => row.mode === "s0");
const s1 = rows.filter((row) => row.mode === "s1");
if (s0.reduce((sum, row) => sum + row.pasangan_tumpang_tindih, 0) <= 0) throw new Error("S0 tidak mereproduksi overlap; periksa skenario beban.");
if (s1.reduce((sum, row) => sum + row.pasangan_tumpang_tindih, 0) <= 0) throw new Error("S1 tidak mereproduksi race condition; periksa jeda dan konkurensi.");
if (s2.some((row) => row.pasangan_tumpang_tindih !== 0)) throw new Error("Ditemukan overlap pada s2.");
if (s2.some((row) => row.konsistensi_data !== 100)) throw new Error("Konsistensi data s2 tidak semuanya 100%.");

console.log(`CSV valid: ${path}`);
console.log(`Total: ${rows.length} baris; kombinasi: ${repeatsByCombo.size}/${expectedCombos}, masing-masing 30 pengulangan.`);
for (const mode of modes) console.log(`${mode}: ${rows.filter((row) => row.mode === mode).length} pengujian; ${totals[mode]} pasangan overlap.`);
console.log(`s2: ${s2.length} pengujian, 0 overlap, konsistensi data 100%.`);
const metadataText = await readFile(metadataPath, "utf8");
const metadata = JSON.parse(metadataText);
const csvHash = createHash("sha256").update(await readFile(path)).digest("hex");
if (metadata.csv_sha256 !== csvHash) {
  throw new Error(`Hash CSV tidak cocok dengan metadata: ${metadata.csv_sha256 || "field csv_sha256 tidak ada"}.`);
}
if (metadata.schema_version !== 1 || metadata.experiment?.repeats !== 30) {
  throw new Error("Metadata bukan format eksperimen matriks penuh yang diharapkan.");
}
const sameSet = (actual, expected) => Array.isArray(actual)
  && actual.length === expected.length
  && expected.every((value) => actual.includes(value));
if (!sameSet(metadata.experiment.modes, modes)
  || !sameSet(metadata.experiment.users, users)
  || !sameSet(metadata.experiment.patterns, patterns)) {
  throw new Error("Kombinasi eksperimen pada metadata tidak cocok dengan matriks 900 trial yang diwajibkan.");
}
if (typeof metadata.node_version !== "string"
  || typeof metadata.database?.mysql_version !== "string"
  || typeof metadata.database?.transaction_isolation !== "string"
  || !metadata.started_at
  || !metadata.finished_at) {
  throw new Error("Metadata tidak memuat identitas run, versi runtime/database, dan waktu eksekusi yang diperlukan.");
}
const currentSourceHashes = await computeExperimentSourceHashes();
if (!metadata.source_sha256 || typeof metadata.source_sha256 !== "object") {
  throw new Error("Metadata tidak memiliki hash sumber eksperimen.");
}
for (const relativePath of EXPERIMENT_SOURCE_FILES) {
  if (metadata.source_sha256[relativePath] !== currentSourceHashes[relativePath]) {
    throw new Error(`Source ${relativePath} berubah sejak matriks dijalankan; ulangi matriks pada versi kode saat ini.`);
  }
}
console.log(`Metadata valid: ${metadataPath}`);
console.log(`Hash sumber diverifikasi: ${EXPERIMENT_SOURCE_FILES.length} file.`);
console.log(`SHA-256 CSV: ${csvHash}`);
console.log("VALIDASI CSV LULUS");
