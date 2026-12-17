/**
 * FILE: scripts/all-sources-parity.test.ts
 * PURPOSE: Parity gate for the map source catalog (BL-02).
 *   The header of src/sources/index.ts used to state "(20 entries)" while the
 *   runtime registry held 21 - a drift that no gate caught. This file asserts
 *   the three things that must always agree:
 *     1. the registry's runtime length
 *     2. the constant names documented under KEY ELEMENTS in the file header
 *     3. those constants actually appearing in the ALL_SOURCES literal
 *   and that ids are unique. Adding a source without documenting it, or
 *   documenting one that no longer exists, now fails loudly.
 * Run: npx tsx --test scripts/all-sources-parity.test.ts
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { ALL_SOURCES } from '../src/sources/index.ts';

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('ALL_SOURCES — catalog parity (BL-02)', () => {
  it('registry ids are unique', () => {
    const ids = ALL_SOURCES.map((s) => s.id);
    const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
    assert.deepEqual(dupes, [], `duplicate source ids in ALL_SOURCES: ${dupes.join(', ')}`);
  });

  it('every documented KEY ELEMENTS source constant exists in the registry literal', () => {
    const src = read('src/sources/index.ts');
    const keyElements = src.slice(
      src.indexOf('KEY ELEMENTS:'),
      src.indexOf('- getSourceById(id)')
    );
    const documented = [...keyElements.matchAll(/\b[A-Z][A-Za-z0-9]*Source\b/g)].map((m) => m[0]);
    assert.ok(documented.length > 0, 'no source constants found under KEY ELEMENTS');

    const arrayLiteral = src.slice(src.indexOf('export const ALL_SOURCES'), src.indexOf('\n];'));
    const missing = [...new Set(documented)].filter((name) => !arrayLiteral.includes(name));
    assert.deepEqual(
      missing,
      [],
      `documented in KEY ELEMENTS but absent from the ALL_SOURCES array: ${missing.join(', ')}`
    );
  });

  it('the number of documented constants matches the runtime registry length', () => {
    const src = read('src/sources/index.ts');
    const keyElements = src.slice(
      src.indexOf('KEY ELEMENTS:'),
      src.indexOf('- getSourceById(id)')
    );
    const documented = [...new Set([...keyElements.matchAll(/\b[A-Z][A-Za-z0-9]*Source\b/g)].map((m) => m[0]))];
    assert.equal(
      documented.length,
      ALL_SOURCES.length,
      `documented ${documented.length} source constants but the registry exports ${ALL_SOURCES.length} ` +
        '- add the new source to KEY ELEMENTS or remove the stale entry'
    );
  });

  it('the header no longer states a hardcoded entry count that can drift', () => {
    const src = read('src/sources/index.ts');
    assert.ok(
      !/\(\d+ entries\)/.test(src),
      'src/sources/index.ts states a hardcoded entry count again; remove it - this test is the guard'
    );
  });
});