// Bound the number of room-night claims before any database or allocation work.
export const MAX_BOOKING_NIGHTS = 365;
export const BOOKING_DURATION_MESSAGE = `Durasi pemesanan maksimal ${MAX_BOOKING_NIGHTS} malam.`;

export function bookingNightCount(checkIn: string, checkOut: string): number {
  return (Date.parse(checkOut + "T00:00:00.000Z") - Date.parse(checkIn + "T00:00:00.000Z")) / 86_400_000;
}

export type BookingMode = "s0" | "s1" | "s2";

export interface BookingInput {
  room_id: number;
  user_id: number;
  check_in: string;
  check_out: string;
}

export interface ValidationResult {
  ok: true;
  value: BookingInput;
}

export interface ValidationFailure {
  ok: false;
  message: string;
}

/** Strict YYYY-MM-DD validation avoids silently normalizing invalid dates. */
export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const [year, month, day] = value.split("-").map(Number);
  // MySQL DATE values in this project use the supported 1000–9999 year range.
  if (year < 1000 || year > 9999) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export function parseBookingInput(body: unknown): ValidationResult | ValidationFailure {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, message: "Body harus berupa objek JSON." };
  }

  const record = body as Record<string, unknown>;
  const roomId = record.room_id;
  const userId = record.user_id;

  if (typeof roomId !== "number" || !Number.isSafeInteger(roomId) || roomId < 1) {
    return { ok: false, message: "room_id harus berupa bilangan bulat positif." };
  }
  if (typeof userId !== "number" || !Number.isSafeInteger(userId) || userId < 1) {
    return { ok: false, message: "user_id harus berupa bilangan bulat positif." };
  }
  if (!isValidIsoDate(record.check_in) || !isValidIsoDate(record.check_out)) {
    return { ok: false, message: "check_in dan check_out harus berupa tanggal valid berformat YYYY-MM-DD." };
  }
  if (record.check_out <= record.check_in) {
    return { ok: false, message: "check_out harus setelah check_in." };
  }

  if (bookingNightCount(record.check_in, record.check_out) > MAX_BOOKING_NIGHTS) {
    return { ok: false, message: BOOKING_DURATION_MESSAGE };
  }

  return {
    ok: true,
    value: {
      room_id: roomId,
      user_id: userId,
      check_in: record.check_in,
      check_out: record.check_out,
    },
  };
}

export function isBookingMode(value: string | null): value is BookingMode {
  return value === "s0" || value === "s1" || value === "s2";
}

export function intervalsOverlap(
  first: { check_in: string; check_out: string },
  second: { check_in: string; check_out: string },
): boolean {
  // Half-open intervals [check_in, check_out): touching boundaries do not overlap.
  return first.check_in < second.check_out && second.check_in < first.check_out;
}
