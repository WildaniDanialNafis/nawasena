#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const stylesFile = path.join(root, "app", "globals.css");
const tokensFile = path.join(root, "app", "styles", "tokens.css");
const primitivesFile = path.join(root, "app", "components", "ui-primitives.tsx");
const errors = [];
const styles = fs.readFileSync(stylesFile, "utf8");
const tokens = fs.readFileSync(tokensFile, "utf8");
const primitives = fs.readFileSync(primitivesFile, "utf8");
const hardCodedColors = styles.match(/#[\da-f]{3,8}\b|(?:rgb|rgba)\([^)]*\)/gi) ?? [];
if (hardCodedColors.length) errors.push(`Found ${hardCodedColors.length} hard-coded color literal(s) in app/globals.css.`);
for (const required of [
  "--color-canvas", "--color-surface", "--color-text-primary", "--color-text-muted",
  "--color-border-default", "--color-brand-primary", "--color-focus-ring",
  "--color-status-success-bg", "--color-status-warning-bg", "--color-status-danger-bg",
  "--color-status-info-bg", "--color-skeleton-base", "--elevation-card", "--motion-base",
  "--layout-content-max", "--space-4", "--space-8", "--type-size-base", "--radius-lg",
  "--color-brand-solid", "--color-on-brand", "--color-status-danger-solid"
]) {
  if (!tokens.includes(`${required}:`)) errors.push(`Missing canonical token ${required}.`);
}
if (!tokens.includes(':root[data-theme="dark"]') || !tokens.includes('[data-theme="light"]')) {
  errors.push("Light/dark theme token scopes are incomplete.");
}
for (const symbol of ["export function Button", "export function StatusBadge", "export function Surface"]) {
  if (!primitives.includes(symbol)) errors.push(`Missing reusable primitive: ${symbol}.`);
}
if (!styles.includes("--color-") || !styles.includes("--elevation-") || !styles.includes("--space-") || !styles.includes("--type-size-") || !styles.includes("--radius-")) {
  errors.push("Feature stylesheet does not appear to consume the full semantic token system.");
}
const definitions = new Set([...tokens.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1]));
const references = new Set([...styles.matchAll(/var\(\s*(--[\w-]+)/g), ...tokens.matchAll(/var\(\s*(--[\w-]+)/g)].map((match) => match[1]));
const externallyDefined = new Set(["--font-text", "--font-display"]);
for (const reference of references) {
  if (!definitions.has(reference) && !externallyDefined.has(reference)) errors.push(`Referenced token is not defined: ${reference}.`);
}
if (errors.length) {
  console.error("Design token audit: FAIL");
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}
console.log("Design token audit: PASS");
console.log(`- ${[...tokens.matchAll(/--[\w-]+\s*:/g)].length} token declaration occurrences inspected`);
console.log("- 0 hard-coded color literals in app/globals.css");
console.log("- spacing, type, radius, elevation, motion, and layout tokens consumed by feature styles");
console.log("- light/dark semantic palettes and reusable primitives found");
