#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createStandalonePool } from "../../scripts/db-config.mjs";
import { assertLocalResearchDbHost, readResearchIdentity } from "./local-db-identity.mjs";

const REQUIRED_DB = "hotel_booking_research_v4";
const datasetPath = resolve(process.argv[2] || "research/v4/data/sample/dataset.json");
if (process.env.DB_NAME !== REQUIRED_DB) {
  throw new Error(`REFUSED: DB_NAME must be exactly ${REQUIRED_DB}; received ${process.env.DB_NAME || "(unset)"}. This loader deletes bookings and is research-only.`);
}

assertLocalResearchDbHost();

const dataset = JSON.parse(await readFile(datasetPath, "utf8"));
if (dataset.synthetic !== true || !dataset.dataset_id || !Array.isArray(dataset.rooms) || !Array.isArray(dataset.guests) || !Array.isArray(dataset.baseline_bookings)) {
  throw new Error("Dataset manifest invalid or not explicitly marked synthetic.");
}
if (dataset.rooms.length < 10 || dataset.guests.length < 100 || dataset.baseline_bookings.length < 100) {
  throw new Error("Dataset too small for the configured research protocol.");
}

const pool = createStandalonePool();
let connection;
async function bulkInsert(sql, rows, batchSize = 100) {
  for (let offset = 0; offset < rows.length; offset += batchSize) {
    const batch = rows.slice(offset, offset + batchSize);
    const placeholders = batch.map(() => `(${sql.columns.map(() => "?").join(",")})`).join(",");
    const values = batch.flatMap((row) => sql.columns.map((column) => row[column]));
    await connection.execute(`${sql.prefix} VALUES ${placeholders} ${sql.suffix || ""}`, values);
  }
}

try {
  connection = await pool.getConnection();
  const [dbRows] = await connection.query("SELECT DATABASE() AS db_name");
  if (dbRows[0]?.db_name !== REQUIRED_DB) throw new Error("Connected database does not match the research-only database guard.");
  await readResearchIdentity(connection);
  const [roomTypeTables] = await connection.query("SHOW TABLES LIKE 'research_v4_room_types'");
  if (roomTypeTables.length !== 1) throw new Error("Research schema is missing; run research/v4/prepare-database.sh first.");

  await connection.beginTransaction();
  try {
    // All destructive work is guarded by an exact research database name.
    await connection.query("DELETE FROM research_v4_booking_fixtures");
    await connection.query("DELETE FROM research_v4_room_profiles");
    await connection.query("DELETE FROM research_v4_guest_profiles");
    await connection.query("DELETE FROM guest_feedback");
    await connection.query("DELETE FROM payment_transactions");
    await connection.query("DELETE FROM bookings");
    const currentRoomIds = dataset.rooms.map((room) => Number(room.id));
    const currentGuestIds = dataset.guests.map((guest) => Number(guest.id));
    await connection.execute(`DELETE FROM rooms WHERE id NOT IN (${currentRoomIds.map(() => "?").join(",")})`, currentRoomIds);
    await connection.execute(`DELETE FROM users WHERE id < 1000 AND id NOT IN (${currentGuestIds.map(() => "?").join(",")})`, currentGuestIds);

    await bulkInsert({
      prefix: "INSERT INTO research_v4_room_types (type_code, display_name, base_rate_idr, default_capacity)",
      columns: ["code", "name", "rate", "capacity"],
      suffix: "ON DUPLICATE KEY UPDATE display_name=VALUES(display_name), base_rate_idr=VALUES(base_rate_idr), default_capacity=VALUES(default_capacity)",
    }, dataset.room_types);

    await bulkInsert({
      prefix: "INSERT INTO users (id, name, email, password_hash, status)",
      columns: ["id", "name", "email", "password_hash", "status"],
      suffix: "ON DUPLICATE KEY UPDATE name=VALUES(name), email=VALUES(email), password_hash=NULL, status='active'",
    }, dataset.guests.map((guest) => ({ ...guest, password_hash: null, status: "active" })));

    await bulkInsert({
      prefix: "INSERT INTO research_v4_guest_profiles (user_id, segment, loyalty_tier, home_city, country_code, profile_created_at)",
      columns: ["user_id", "segment", "loyalty_tier", "home_city", "country_code", "profile_created_at"],
      suffix: "ON DUPLICATE KEY UPDATE segment=VALUES(segment), loyalty_tier=VALUES(loyalty_tier), home_city=VALUES(home_city), country_code=VALUES(country_code), profile_created_at=VALUES(profile_created_at)",
    }, dataset.guests.map((guest) => ({ user_id: guest.id, segment: guest.segment, loyalty_tier: guest.loyalty_tier, home_city: guest.home_city, country_code: guest.country_code, profile_created_at: guest.created_at })));

    await bulkInsert({
      prefix: "INSERT INTO rooms (id, name, `type`, capacity, status)",
      columns: ["id", "name", "type", "capacity", "status"],
      suffix: "ON DUPLICATE KEY UPDATE name=VALUES(name), `type`=VALUES(`type`), capacity=VALUES(capacity), status=VALUES(status)",
    }, dataset.rooms);

    await bulkInsert({
      prefix: "INSERT INTO research_v4_room_profiles (room_id, type_code, room_number, floor_number, wing, view_type)",
      columns: ["id", "type_code", "room_number", "floor", "wing", "view_type"],
      suffix: "ON DUPLICATE KEY UPDATE type_code=VALUES(type_code), room_number=VALUES(room_number), floor_number=VALUES(floor_number), wing=VALUES(wing), view_type=VALUES(view_type)",
    }, dataset.rooms);

    await bulkInsert({
      prefix: "INSERT INTO research_v4_booking_fixtures (source_booking_id, user_id, room_id, check_in, check_out, status, created_at, channel, adults, children, lead_time_days, stay_nights, rate_per_night_idr, total_amount_idr)",
      columns: ["booking_id", "user_id", "room_id", "check_in", "check_out", "status", "created_at", "channel", "adults", "children", "lead_time_days", "stay_nights", "rate_per_night_idr", "total_amount_idr"],
    }, dataset.baseline_bookings);

    await bulkInsert({
      prefix: "INSERT INTO bookings (id, user_id, room_id, check_in, check_out, status, created_at)",
      columns: ["booking_id", "user_id", "room_id", "check_in", "check_out", "status", "created_at"],
    }, dataset.baseline_bookings);

    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  }

  const [counts] = await connection.query(`
    SELECT
      (SELECT COUNT(*) FROM rooms) AS rooms_count,
      (SELECT COUNT(*) FROM users WHERE id < 1000) AS guest_count,
      (SELECT COUNT(*) FROM bookings) AS active_baseline_rows,
      (SELECT COUNT(*) FROM research_v4_booking_fixtures) AS fixture_rows,
      (SELECT COUNT(*) FROM research_v4_room_profiles) AS room_profile_rows,
      (SELECT COUNT(*) FROM research_v4_guest_profiles) AS guest_profile_rows
  `);
  const result = counts[0];
  if (Number(result.rooms_count) !== dataset.rooms.length
      || Number(result.guest_count) !== dataset.guests.length
      || Number(result.active_baseline_rows) !== dataset.baseline_bookings.length
      || Number(result.fixture_rows) !== dataset.baseline_bookings.length) {
    throw new Error(`Post-seed count check failed: ${JSON.stringify(result)}`);
  }
  console.log("Research DB seeded successfully.");
  console.log(JSON.stringify({
    database: REQUIRED_DB,
    dataset_id: dataset.dataset_id,
    synthetic: true,
    rooms: Number(result.rooms_count),
    guests: Number(result.guest_count),
    baseline_bookings: Number(result.active_baseline_rows),
    fixture_snapshot_rows: Number(result.fixture_rows),
    room_profiles: Number(result.room_profile_rows),
    guest_profiles: Number(result.guest_profile_rows),
    reserved_hotspot: dataset.experiment_reserved_slot,
    occupancy_percent: dataset.profile.confirmed_occupancy_percent,
  }, null, 2));
} finally {
  connection?.release();
  await pool.end();
}
