import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path) => readFile(resolve(root, path), "utf8");

test("load-test lock acquisition error preserves the original cause", async () => {
  const source = await read("tests/scripts/load-test.mjs");
  assert.match(source, /lock file tertinggal:[^\n]+\{ cause: error \}/);
});

test("data table resets page and selection at interactions instead of effects", async () => {
  const source = await read("app/admin/data-table.tsx");
  assert.doesNotMatch(source, /import \{[^}]*useEffect/);
  assert.match(source, /onChange=\{\(event\) => \{ setSearch\(event\.target\.value\); setPage\(1\); setSelectedIds\(\[\]\); \}\}/);
  assert.match(source, /setPage\(1\);\n {4}setSelectedIds\(\[\]\);/);
});

test("admin reservation deep-link search uses a hydration-aware URL snapshot", async () => {
  const page = await read("app/admin/reservasi/page.tsx");
  assert.match(page, /useSyncExternalStore\(subscribeToLocation, getLocationSearch, getServerLocationSearch\)/);
  assert.match(page, /query\.get\("guest"\) \|\| query\.get\("search"\)/);
  assert.match(page, /<DataTable key=\{initialSearch\}/);
  assert.doesNotMatch(page, /setInitialSearch|setInitialSearch\(/);
});

test("home date defaults hydrate without effect-driven state setters and ref names are explicit", async () => {
  const source = await read("app/page.tsx");
  assert.match(source, /useSyncExternalStore\(subscribeHydration, getClientHydrationSnapshot, getServerHydrationSnapshot\)/);
  assert.match(source, /browserDateDefaultsSnapshot = \{ today: localIsoDate\(\), tomorrow: localIsoDate\(1\) \}/);
  assert.match(source, /searchSequenceRef/);
  assert.doesNotMatch(source, /setTodayDate|setTomorrowDate/);
});

test("home date override setters follow the React state naming convention", async () => {
  const source = await read("app/page.tsx");
  assert.match(source, /const \[checkInOverride, setCheckInOverride\] = useState/);
  assert.match(source, /const \[checkOutOverride, setCheckOutOverride\] = useState/);
  assert.doesNotMatch(source, /const \[checkInOverride, setCheckIn\]/);
  assert.doesNotMatch(source, /const \[checkOutOverride, setCheckOut\]/);
});

test("regression test quantifies indentation instead of hard-coding repeated spaces in regex", async () => {
  const source = await read("tests/unit/react-warning-regression.test.mjs");
  assert.match(source, /\\n \{4\}setSelectedIds/);
});
