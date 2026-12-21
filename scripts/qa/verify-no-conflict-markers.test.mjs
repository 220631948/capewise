/**
 * ============================================================
 * FILE: scripts/qa/verify-no-conflict-markers.test.mjs
 * PURPOSE:
 *   Positive control for the conflict-marker gate. Proves the detector fires on a
 *   real marker pair and does NOT fire on Markdown setext underlines or inline mentions,
 *   so a green gate run is evidence rather than an untested scanner.
 *
 * RESPONSIBILITIES:
 *   - Assert START/END markers are detected with correct line numbers
 *   - Assert `=======` alone (setext heading) is ignored
 *   - Assert an inline mention inside prose is ignored
 *
 * ARCHITECTURE ROLE:
 *   Guard for `npm run qa:conflict-markers`; wired into `test:quality`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./verify-no-conflict-markers.mjs
 *
 * DATA FLOW: Input: synthetic strings  Output: pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-11-04: Created with the gate.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findConflictMarkers } from './verify-no-conflict-markers.mjs';

test('detects a START/END conflict marker pair with line numbers', () => {
  const text = [
    'const a = 1;',
    '<<<<<<< HEAD',
    'const b = 2;',
    '=======',
    'const b = 3;',
    '>>>>>>> 0a781224 (sync)',
  ].join('\n');
  const hits = findConflictMarkers(text);
  assert.equal(hits.length, 2);
  assert.deepEqual(
    hits.map((h) => h.line),
    [2, 6]
  );
});

test('ignores a Markdown setext heading underline', () => {
  const text = ['Title', '=======', '', 'Body'].join('\n');
  assert.deepEqual(findConflictMarkers(text), []);
});

test('ignores inline mentions inside prose', () => {
  const text = 'Resolve `<<<<<<< HEAD` before committing; see the >>>>>>> docs.';
  assert.deepEqual(findConflictMarkers(text), []);
});

test('detects a lone unterminated START marker', () => {
  const hits = findConflictMarkers('<<<<<<< HEAD\nconst x = 1;');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].line, 1);
});
