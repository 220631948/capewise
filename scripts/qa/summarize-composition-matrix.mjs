/**
 * ============================================================
 * FILE: scripts/qa/summarize-composition-matrix.mjs
 * PURPOSE:
 *   Turns the per-cell JSON reports written by
 *   map-workspace-composition.mjs into the 7B.14 state x viewport
 *   regression matrix, so the deliverable is generated from measured
 *   browser data rather than retyped from terminal scrollback.
 *
 * RESPONSIBILITIES:
 *   - Walk a results directory and read every cell report
 *   - Classify each cell PASS / FAIL / BLOCKED / NOT TESTED
 *   - Print the matrix plus the collision pairs behind every FAIL
 *   - Print the modal interaction locks the probe excluded, with what they
 *     covered, so an intentionally locked cell stays auditable
 *   - Emit the same table as JSON for the report document
 *
 * ARCHITECTURE ROLE:
 *   QA reporting. Read-only over artifacts/composition/**; it drives no
 *   browser and owns no composition logic. A cell is only ever PASS when
 *   the probe itself proved the state was reached.
 *
 * KEY ELEMENTS:
 *   - classify(cell)
 *   - collect(root)
 *   - main()
 *
 * DEPENDENCIES:
 *   - node:fs, node:path (stdlib only)
 *
 * DATA FLOW:
 *   Input:  argv[2] = results root (default artifacts/composition/sweep).
 *   Output: stdout matrix + artifacts/composition/matrix.json.
 *
 * CHANGE NOTES:
 *   - stateReached=false is BLOCKED, not FAIL: the driver could not put the
 *     app into the state, so the geometry was never observed. Reporting that
 *     as a pass would be the exact failure mode this campaign is fixing.
 *   - The probe writes each cell into <out-dir>/<label>/<label>.json, so the
 *     walk descends one level rather than globbing *.json at the root.
 *   - consoleErrors count toward FAIL because an exception during a state
 *     transition can leave a stale overlay mounted.
 *   - 2026-10-02: cells now carry interactionLock (the omni-search scrim is an
 *     intentional modal interaction lock, excluded by the probe from
 *     collisions/occlusion) and stateEvidence/stateActions. The table shows a
 *     lock marker so a locked-clean cell is never mistaken for an unmeasured
 *     one, and BLOCKED cells print the missing DOM marker instead of just a
 *     verdict. classify() thresholds are unchanged.
 *
 * AI AGENT NOTES:
 *   - Do not relax classify() to make the matrix greener; fix the geometry.
 *   - collisions is the measured overlap list from the probe, not an
 *     inference from CSS; keep it as the single PASS/FAIL signal.
 * ============================================================
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.argv[2] || 'artifacts/composition/sweep';
const OUT = 'artifacts/composition/matrix.json';
const VIEWPORT_ORDER = [
  '1920x1080',
  '1600x900',
  '1440x900',
  '1280x800',
  '1024x768',
  '768x1024',
  '390x844',
];

function isCell(cell) {
  return !!cell && typeof cell.state === 'string' && typeof cell.viewport === 'string';
}

function readCell(cells, file) {
  if (!file.endsWith('.json')) return;
  try {
    const cell = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (isCell(cell)) cells.push(cell);
  } catch {
    /* a half-written or unrelated JSON file is simply not evidence yet */
  }
}

function collect(root) {
  const cells = [];
  if (!fs.existsSync(root)) return cells;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    // The probe writes one file per run, so accept both the per-cell
    // sub-directories of the sweep and cells written flat into the root.
    if (entry.isDirectory()) {
      for (const file of fs.readdirSync(full)) readCell(cells, path.join(full, file));
    } else if (entry.name.endsWith('.json')) {
      readCell(cells, full);
    }
  }
  return cells;
}

function classify(cell) {
  if (!cell) return 'NOT TESTED';
  if (cell.stateReached !== true) return 'BLOCKED';
  const collisions = cell.collisions?.length ?? 0;
  const errors = cell.consoleErrors?.length ?? 0;
  if (collisions > 0) return 'FAIL';
  if (errors > 0) return 'FAIL';
  return 'PASS';
}

const cells = collect(ROOT);
const states = [...new Set(cells.map((c) => c.state))].sort();
const viewports = [...new Set(cells.map((c) => c.viewport))].sort(
  (a, b) => VIEWPORT_ORDER.indexOf(a) - VIEWPORT_ORDER.indexOf(b)
);

// One cell per state x viewport is shown; when several labels exist for the same
// coordinate (pre/post runs) the newest generatedAt wins, so the table never
// silently reports whichever file readdir happened to read last.
const byKey = new Map();
for (const c of cells) {
  const key = `${c.state}|${c.viewport}`;
  const prev = byKey.get(key);
  if (!prev || String(c.generatedAt || '') >= String(prev.generatedAt || '')) byKey.set(key, c);
}

const rows = [];

for (const state of states) {
  const row = { state, cells: {} };
  for (const viewport of viewports) {
    const cell = byKey.get(`${state}|${viewport}`);
    row.cells[viewport] = {
      result: classify(cell),
      label: cell?.label ?? null,
      collisions: cell?.collisions?.length ?? null,
      occlusionPct: cell?.canvasOcclusionPct ?? null,
      surfaces: cell?.surfaceCount ?? null,
      consoleErrors: cell?.consoleErrors?.length ?? null,
      interactionLock: cell?.interactionLock?.present ?? null,
      lockOcclusionPct: cell?.interactionLock?.lockCanvasOcclusionPct ?? null,
      stateEvidence: cell?.stateEvidence ?? null,
      pairs: (cell?.collisions ?? []).map((c) => `${c.a} ~ ${c.b}`),
    };
  }
  rows.push(row);
}

const pad = (s, n) => String(s).padEnd(n);
console.log(pad('State', 8) + viewports.map((v) => pad(v, 14)).join(''));
for (const row of rows) {
  const flag = (v) => (row.cells[v].interactionLock ? '*' : ' ');
  console.log(
    pad(row.state, 8) + viewports.map((v) => pad(flag(v) + row.cells[v].result, 14)).join('')
  );
}
console.log(
  '\n* = a declared modal interaction lock (data-overlay-modal-lock) was present and excluded'
);
console.log(
  '  from collisions/occlusion by the probe; see the lock detail below for what it covered.'
);

console.log('\n-- non-PASS detail --');
let failures = 0;
for (const row of rows) {
  for (const viewport of viewports) {
    const c = row.cells[viewport];
    if (c.result === 'PASS') continue;
    failures += 1;
    console.log(
      `${row.state}@${viewport} ${c.result} [${c.label ?? '-'}] collisions=${c.collisions ?? '-'} occlusion=${c.occlusionPct ?? '-'}% surfaces=${c.surfaces ?? '-'} errors=${c.consoleErrors ?? '-'} lock=${c.interactionLock === null ? '-' : `${c.interactionLock ? 'yes' : 'no'}(${c.lockOcclusionPct ?? '-'}%)`}`
    );
    if (c.stateEvidence) console.log(`    state: ${c.stateEvidence}`);
    for (const pair of c.pairs) console.log(`    ${pair}`);
  }
}
if (failures === 0) console.log('(none)');

const locked = rows
  .flatMap((row) => viewports.map((viewport) => ({ row, viewport })))
  .filter(({ row, viewport }) => row.cells[viewport].interactionLock);
if (locked.length) {
  console.log('\n-- modal interaction locks measured (not counted as surfaces) --');
  for (const { row, viewport } of locked) {
    const cell = byKey.get(`${row.state}|${viewport}`);
    const lock = cell.interactionLock;
    console.log(
      `${row.state}@${viewport} ids=${(lock.ids || []).join(', ') || '-'} overlays=${(lock.overlays || []).join(', ') || '-'} surfaces=${lock.scopedSurfaceCount ?? 0} canvasOcclusionByLock=${lock.lockCanvasOcclusionPct ?? 0}% countedOcclusion=${cell.canvasOcclusionPct ?? '-'}% collisions=${cell.collisions.length}`
    );
  }
}

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(
  OUT,
  JSON.stringify({ generatedAt: new Date().toISOString(), root: ROOT, viewports, rows }, null, 2)
);
console.log(`\nwrote ${OUT} (${cells.length} cells read)`);
