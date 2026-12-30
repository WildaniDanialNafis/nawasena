import test from "node:test";
import assert from "node:assert/strict";
import {
  hashPassword,
  hashSessionToken,
  newSessionToken,
  normalizeEmail,
  normalizeNawasenaEmail,
  verifyPassword,
} from "../../lib/admin-auth-crypto.mjs";

test("admin password is stored only as a salted scrypt digest", () => {
  const password = "a-very-long-demo-password-that-is-not-shared";
  const first = hashPassword(password);
  const second = hashPassword(password);
  assert.match(first, /^scrypt\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
  assert.notEqual(first, password);
  assert.notEqual(first, second, "random salts must produce different stored hashes");
  assert.equal(verifyPassword(password, first), true);
  assert.equal(verifyPassword("wrong-password", first), false);
});

test("malformed or missing password hashes are safely rejected", () => {
  assert.equal(verifyPassword("password", undefined), false);
  assert.equal(verifyPassword("password", "plain-text-password"), false);
  assert.equal(verifyPassword("password", "scrypt$bad$bad"), false);
});

test("admin email normalization validates and lowercases input", () => {
  assert.equal(normalizeEmail("  ADMIN@Nawasena.Local "), "admin@nawasena.local");
  assert.equal(normalizeEmail("not-an-email"), null);
  assert.equal(normalizeEmail(null), null);
  assert.equal(normalizeEmail(`a${"x".repeat(190)}@example.com`), null);
});

test("session token is random and the stored fingerprint is a one-way SHA-256 hash", () => {
  const first = newSessionToken();
  const second = newSessionToken();
  assert.equal(first.length, 43);
  assert.notEqual(first, second);
  assert.match(hashSessionToken(first), /^[a-f0-9]{64}$/);
  assert.notEqual(hashSessionToken(first), first);
});

test("internal login email must use the exact @nawasena.com domain", () => {
  assert.equal(normalizeNawasenaEmail("  ADMIN@Nawasena.com "), "admin@nawasena.com");
  assert.equal(normalizeNawasenaEmail("admin@nawasena.local"), null);
  assert.equal(normalizeNawasenaEmail("admin@other-nawasena.com"), null);
  assert.equal(normalizeNawasenaEmail("guest@example.com"), null);
});
