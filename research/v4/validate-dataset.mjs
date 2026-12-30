#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { parseCsv } from "./lib/csv.mjs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { countOverlapPairs } from "./generate-dataset.mjs";

const path = resolve(process.argv[2] || "research/v4/data/sample/dataset.json");
const datasetBytes = await readFile(path);
const dataset = JSON.parse(datasetBytes.toString("utf8"));
const fail = (message) => { throw new Error(`DATASET VALIDATION FAILED: ${message}`); };
if (dataset.synthetic !== true) fail("dataset must be explicitly marked synthetic.");
if (!Number.isInteger(dataset.seed) || !dataset.dataset_id) fail("missing deterministic seed or dataset id.");
if (dataset.rooms.length < 10 || dataset.guests.length < 100 || dataset.baseline_bookings.length < 100) fail("population below protocol minimum.");
if (!Number.isInteger(dataset.horizon_days) || dataset.horizon_days < 60 || !/^\d{4}-\d{2}-\d{2}$/.test(dataset.base_date)) fail("invalid baseline date or horizon.");
if (new Set(dataset.guests.map((guest) => guest.email)).size !== dataset.guests.length) fail("guest email uniqueness violation.");
if (new Set(dataset.rooms.map((room) => room.room_number)).size !== dataset.rooms.length) fail("room number uniqueness violation.");
if (new Set(dataset.rooms.map((room) => room.id)).size !== dataset.rooms.length) fail("room ID uniqueness violation.");
if (new Set(dataset.guests.map((guest) => guest.id)).size !== dataset.guests.length) fail("guest ID uniqueness violation.");
const roomIds = new Set(dataset.rooms.map((room) => room.id));
const guestIds = new Set(dataset.guests.map((guest) => guest.id));
const roomById = new Map(dataset.rooms.map((room) => [Number(room.id), room]));
const bookingIds = new Set();
const supportedStatuses = new Set(["confirmed", "cancelled"]);
const supportedChannels = new Set(["direct_web", "mobile", "ota", "corporate", "walk_in"]);
const supportedSegments = new Set(["leisure", "business", "family", "long_stay"]);
for (const room of dataset.rooms) {
  if (!dataset.room_types.some((type) => type.code === room.type_code)) fail(`room ${room.id} references unknown room type.`);
  if (room.capacity < 1 || room.base_rate_idr <= 0) fail(`room ${room.id} has invalid capacity/rate.`);
  if (!new Set(["available", "maintenance"]).has(room.status)) fail(`room ${room.id} has invalid availability status.`);
}
for (const guest of dataset.guests) {
  if (!supportedSegments.has(guest.segment)) fail(`guest ${guest.id} has unknown segment.`);
  if (!/^guest\d+@example\.test$/.test(guest.email)) fail(`guest ${guest.id} email must be a synthetic .test address.`);
}
for (const booking of dataset.baseline_bookings) {
  if (bookingIds.has(Number(booking.booking_id))) fail(`duplicate booking ID ${booking.booking_id}.`);
  bookingIds.add(Number(booking.booking_id));
  if (!roomIds.has(booking.room_id) || !guestIds.has(booking.user_id)) fail(`booking ${booking.booking_id} has an orphan reference.`);
  if (!supportedStatuses.has(booking.status) || !supportedChannels.has(booking.channel)) fail(`booking ${booking.booking_id} has an unknown status/channel.`);
  if (roomById.get(Number(booking.room_id))?.status !== "available") fail(`booking ${booking.booking_id} references a maintenance/unavailable room.`);
  if (!(booking.check_in < booking.check_out)) fail(`booking ${booking.booking_id} has an invalid interval.`);
  const nights = (Date.parse(`${booking.check_out}T00:00:00Z`) - Date.parse(`${booking.check_in}T00:00:00Z`)) / 86400000;
  if (nights < 1 || nights > 7 || nights !== booking.stay_nights) fail(`booking ${booking.booking_id} has an inconsistent stay length.`);
  if (booking.check_in < dataset.base_date || booking.check_out > dataset.horizon_end) fail(`booking ${booking.booking_id} falls outside the declared horizon.`);
  if (booking.adults < 1 || booking.adults + booking.children > roomById.get(Number(booking.room_id)).capacity) fail(`booking ${booking.booking_id} exceeds room capacity.`);
  if (booking.rate_per_night_idr <= 0 || booking.total_amount_idr !== booking.rate_per_night_idr * booking.stay_nights) fail(`booking ${booking.booking_id} amount does not reconcile.`);
}
const confirmed = dataset.baseline_bookings.filter((booking) => booking.status === "confirmed");
const overlaps = countOverlapPairs(confirmed);
if (overlaps !== 0) fail(`baseline contains ${overlaps} confirmed overlap pairs.`);
const slot = dataset.experiment_reserved_slot;
if (dataset.baseline_bookings.some((booking) => booking.status === "confirmed" && booking.room_id === slot.room_id && booking.check_in < slot.check_out && slot.check_in < booking.check_out)) {
  fail("reserved hotspot interval is already occupied in the fixture.");
}
const actualConfirmed = confirmed.reduce((sum, booking) => sum + booking.stay_nights, 0);
const availableRooms = dataset.rooms.filter((room) => room.status === "available").length;
const expectedOccupancy = Math.round(actualConfirmed / (availableRooms * dataset.horizon_days) * 10000) / 100;
if (Math.abs(expectedOccupancy - dataset.profile.confirmed_occupancy_percent) > 0.01) fail("occupancy metadata does not match records.");
const manifestPath = resolve(dirname(path), "dataset-manifest.json");
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
if (manifest.dataset_id !== dataset.dataset_id || manifest.synthetic !== true) fail("dataset manifest identity/synthetic flag mismatch.");
for (const [name, expectedHash] of Object.entries(manifest.output_files || {})) {
  const bytes = await readFile(resolve(dirname(path), name));
  const actualHash = createHash("sha256").update(bytes).digest("hex");
  if (actualHash !== expectedHash) fail(`checksum mismatch for ${name}.`);
}
const csvContracts = {
  "room-types.csv": { columns: ["code", "name", "capacity", "rate"], rows: dataset.room_types.length },
  "rooms.csv": { columns: ["id", "room_number", "name", "type", "type_code", "capacity", "status", "floor", "wing", "view_type", "base_rate_idr"], rows: dataset.rooms.length },
  "guests.csv": { columns: ["id", "name", "email", "segment", "loyalty_tier", "home_city", "country_code", "created_at"], rows: dataset.guests.length },
  "baseline-bookings.csv": { columns: ["booking_id", "user_id", "room_id", "check_in", "check_out", "status", "created_at", "channel", "adults", "children", "lead_time_days", "rate_per_night_idr", "total_amount_idr", "stay_nights", "guest_segment"], rows: dataset.baseline_bookings.length },
};
for (const [name, expected] of Object.entries(csvContracts)) {
  const parsed = parseCsv(await readFile(resolve(dirname(path), name), "utf8"));
  if (parsed.length !== expected.rows) fail(`${name} row count mismatch: ${parsed.length}/${expected.rows}.`);
  if (Object.keys(parsed[0] || {}).join("|") !== expected.columns.join("|")) fail(`${name} header contract mismatch.`);
}
console.log("DATASET V4 VALID");
console.log(JSON.stringify({
  dataset_id: dataset.dataset_id,
  synthetic: dataset.synthetic,
  seed: dataset.seed,
  rooms: dataset.rooms.length,
  available_rooms: availableRooms,
  guests: dataset.guests.length,
  baseline_bookings: dataset.baseline_bookings.length,
  confirmed_bookings: confirmed.length,
  cancelled_bookings: dataset.baseline_bookings.length - confirmed.length,
  confirmed_occupancy_percent: expectedOccupancy,
  confirmed_overlap_pairs: overlaps,
  reserved_hotspot: slot,
  dataset_sha256: createHash("sha256").update(datasetBytes).digest("hex"),
}, null, 2));
