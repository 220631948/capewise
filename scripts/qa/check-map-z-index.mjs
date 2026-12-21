/**
 * ============================================================
 * FILE: scripts/qa/check-map-z-index.mjs
 * PURPOSE:
 *   Ratchet guard for map-surface stacking. Raw Tailwind z utilities
 *   (`z-30`…`z-50`) bypass the `--z-*` scale and are the mechanical cause of
 *   the dock/rail/studio overlap on /app/map. This script freezes the current
 *   debt in a baseline and fails when any file adds a new bypass.
 *
 * RESPONSIBILITIES:
 *   - Scan map surfaces for raw z utilities and inline `zIndex:` numbers
 *   - Allow the in-flow band only: 0, 10, 20 (and `z-[var(--z-*)]`)
 *   - Compare offender counts per file against map-z-index-baseline.json
 *   - Fail on a new offender; fail on a stale baseline entry (ratchet down)
 *
 * ARCHITECTURE ROLE:
 *   Phase 0 contract gate. W4 (map surface) drives the baseline to `{}` and
 *   the script becomes a hard no-raw-z gate for the whole map workspace.
 *
 * KEY ELEMENTS:
 *   - SCAN_ROOTS, ALLOWED_RAW = new Set([0, 10, 20])
 *   - RAW_Z / ARBITRARY_Z / TOKEN_Z / INLINE_Z matchers
 *   - `--update-baseline` writes the current counts
 *
 * DEPENDENCIES:
 *   - node:fs, node:path only. No network, no dependencies.
 *
 * DATA FLOW:
 *   Input:  source files under SCAN_ROOTS + scripts/qa/map-z-index-baseline.json
 *   Output: per-file PASS/FAIL lines, non-zero exit on regression
 *
 * CHANGE NOTES:
 *   - 2026-11-08: created with a baseline so the gate is honest today instead of
 *     red until W4 lands. Delete entries only as the owning file is converted.
 *
 * AI AGENT NOTES:
 *   - Never raise a baseline number to make a change pass; use the token.
 *   - `z-[var(--z-dock)]` is the sanctioned replacement for `z-40`.
 * ============================================================
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const BASELINE_PATH = path.join(ROOT, 'scripts/qa/map-z-index-baseline.json');
const SCAN_ROOTS = [
  'src/components/map',
  'src/components/layout',
  'src/pages/app/map',
  'src/pages/app/MapPage.tsx',
];
const ALLOWED_RAW = new Set([0, 10, 20]);

const RAW_Z = /\bz-(\d{1,3})\b/g;
const ARBITRARY_Z = /\bz-\[(\d{1,3})\]/g;
const INLINE_Z = /\bzIndex:\s*(\d{1,3})/g;

const update = process.argv.includes('--update-baseline');

function walk(target) {
  const full = path.join(ROOT, target);
  if (!fs.existsSync(full)) return [];
  if (fs.statSync(full).isFile()) return [full];
  const out = [];
  for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '__tests__') continue;
    const child = path.join(full, entry.name);
    if (entry.isDirectory()) out.push(...walk(child));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(child);
  }
  return out;
}

function offendersIn(text) {
  const stripped = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const samples = [];
  for (const [kind, re] of [
    ['raw-z', RAW_Z],
    ['raw-arbitrary-z', ARBITRARY_Z],
    ['inline-zIndex', INLINE_Z],
  ]) {
    for (const match of stripped.matchAll(re)) {
      const value = Number(match[1]);
      if (ALLOWED_RAW.has(value)) continue;
      samples.push({ kind, value, text: match[0] });
    }
  }
  return samples;
}

const counts = {};
const details = {};
for (const file of SCAN_ROOTS.flatMap(walk)) {
  const rel = path.relative(ROOT, file).split(path.sep).join('/');
  const found = offendersIn(fs.readFileSync(file, 'utf8'));
  if (found.length === 0) continue;
  counts[rel] = found.length;
  details[rel] = found;
}

if (update) {
  const payload = {
    note: 'Ratchet baseline for raw z-index in map surfaces. Remove entries as files move to --z-* tokens; never increase a count.',
    counts: Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b))),
  };
  fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(
    `map-z-index: baseline written with ${Object.keys(counts).length} file(s), ${Object.values(counts).reduce((a, b) => a + b, 0)} offender(s)`
  );
  process.exit(0);
}

const baseline = fs.existsSync(BASELINE_PATH)
  ? JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8')).counts
  : {};

const added = [];
const removed = [];
for (const [file, count] of Object.entries(counts)) {
  const allowed = baseline[file] ?? 0;
  if (count > allowed) added.push({ file, count, allowed });
}
for (const [file, allowed] of Object.entries(baseline)) {
  const count = counts[file] ?? 0;
  if (count < allowed) removed.push({ file, count, allowed });
}

for (const entry of Object.entries(counts)) {
  const [file, count] = entry;
  const allowed = baseline[file] ?? 0;
  const status = count > allowed ? 'FAIL' : 'ok';
  console.log(`  ${status.padEnd(4)} ${file} (${count}${allowed ? ` / baseline ${allowed}` : ''})`);
  if (count > allowed) {
    for (const sample of details[file]) console.log(`         ${sample.text} (${sample.kind})`);
  }
}

const total = Object.values(counts).reduce((a, b) => a + b, 0);
console.log(`map-z-index: ${total} raw z-index use(s) in ${Object.keys(counts).length} file(s)`);

if (added.length > 0) {
  console.error(
    `\nFAIL: ${added.length} file(s) added raw z-index above baseline. Use z-[var(--z-*)] instead:`
  );
  for (const entry of added)
    console.error(`  ${entry.file}: ${entry.count} now, baseline ${entry.allowed}`);
  process.exit(1);
}
if (removed.length > 0) {
  console.error(
    `\nFAIL: baseline is stale (file improved). Run: node scripts/qa/check-map-z-index.mjs --update-baseline`
  );
  for (const entry of removed)
    console.error(`  ${entry.file}: ${entry.count} now, baseline ${entry.allowed}`);
  process.exit(1);
}
console.log('map-z-index: PASS (no new raw z-index; baseline is current)');
