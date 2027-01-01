import type { PoolConnection } from "mysql2/promise";

export interface SeedSummary {
  base_date: string;
  window_end: string;
  rooms: number;
  users: number;
  bookings: number;
  confirmed: number;
  cancelled_overlap_candidates: number;
}

export function buildSeedData(baseDate?: Date): {
  base_date: string;
  window_end: string;
  rooms: Array<{ id: number; name: string; type: string; capacity: number; status: string }>;
  users: Array<{ id: number; name: string; email: string }>;
  bookings: Array<{ id: number; user_id: number; room_id: number; check_in: string; check_out: string; status: string }>;
  confirmed_count: number;
  cancelled_overlap_candidates: number;
};

export function rebuildSeedData(
  connection: PoolConnection,
  options?: { baseDate?: Date },
): Promise<SeedSummary>;
