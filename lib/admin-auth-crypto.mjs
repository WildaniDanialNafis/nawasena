import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const DUMMY_SALT = Buffer.alloc(16, 0x5a);

/** @param {unknown} value @returns {string | null} */
export function normalizeEmail(value) {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (email.length < 3 || email.length > 190 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}

/** @param {unknown} value @returns {string | null} */
export function normalizeNawasenaEmail(value) {
  const email = normalizeEmail(value);
  return email && email.endsWith("@nawasena.com") ? email : null;
}

/** @param {string} password @returns {string} */
export function hashPassword(password) {
  const salt = randomBytes(16);
  const digest = scryptSync(password, salt, 64);
  return `scrypt$${salt.toString("base64url")}$${digest.toString("base64url")}`;
}

/** @param {string} password @param {string | undefined | null} stored @returns {boolean} */
export function verifyPassword(password, stored) {
  if (!stored) {
    scryptSync(password, DUMMY_SALT, 64);
    return false;
  }
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") {
    scryptSync(password, DUMMY_SALT, 64);
    return false;
  }
  try {
    const salt = Buffer.from(parts[1], "base64url");
    const expected = Buffer.from(parts[2], "base64url");
    if (salt.length < 16 || expected.length !== 64) {
      scryptSync(password, DUMMY_SALT, 64);
      return false;
    }
    const actual = scryptSync(password, salt, expected.length);
    return timingSafeEqual(actual, expected);
  } catch {
    scryptSync(password, DUMMY_SALT, 64);
    return false;
  }
}

/** @param {string} token @returns {string} */
export function hashSessionToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

/** @returns {string} */
export function newSessionToken() {
  return randomBytes(32).toString("base64url");
}
