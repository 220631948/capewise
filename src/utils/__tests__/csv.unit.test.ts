/**
 * ============================================================
 * FILE: src/utils/__tests__/csv.unit.test.ts
 * PURPOSE:
 *   Unit tests for src/utils/csv.ts covering conditional quoting,
 *   always-quoted cells, non-empty quoting, null values, object
 *   JSON stringification, UTF-8 BOM, CRLF/LF line endings,
 *   empty-row trailing newline behavior, and formula neutralization.
 *
 * RESPONSIBILITIES:
 *   - Verify escapeCsvCell across all quoting modes and option combinations
 *   - Verify sanitizeCsvCell neutralizes leading formula trigger characters
 *   - Verify serializeCsv across BOM, line endings, header escaping, and empty rows
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed via tsx --test and registered in package.json test:unit.
 *
 * KEY ELEMENTS:
 *   - escapeCsvCell, sanitizeCsvCell, serializeCsv
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../csv.ts
 *
 * DATA FLOW:
 *   Input:
 *     Representative cell values, nested objects, formula payloads, and row matrices
 *   Output:
 *     Exact byte-level CSV string assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Added initial unit test suite for shared pure CSV utility.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { escapeCsvCell, sanitizeCsvCell, serializeCsv } from '../csv.ts';

describe('escapeCsvCell', () => {
  it('applies conditional RFC 4180 quoting by default', () => {
    assert.equal(escapeCsvCell('plain'), 'plain');
    assert.equal(escapeCsvCell(42), '42');
    assert.equal(escapeCsvCell('a,b'), '"a,b"');
    assert.equal(escapeCsvCell('say "hi"'), '"say ""hi"""');
    assert.equal(escapeCsvCell('line1\nline2'), '"line1\nline2"');
    assert.equal(escapeCsvCell('line1\r\nline2'), '"line1\r\nline2"');
    assert.equal(escapeCsvCell(''), '');
  });

  it('always wraps cells in double quotes when quote is "always"', () => {
    assert.equal(escapeCsvCell('plain', { quote: 'always' }), '"plain"');
    assert.equal(escapeCsvCell(123, { quote: 'always' }), '"123"');
    assert.equal(escapeCsvCell('a"b', { quote: 'always' }), '"a""b"');
    assert.equal(escapeCsvCell('', { quote: 'always' }), '""');
    assert.equal(escapeCsvCell(null, { quote: 'always' }), '""');
    assert.equal(escapeCsvCell(undefined, { quote: 'always' }), '""');
  });

  it('quotes non-empty cells and leaves empty/null cells unquoted when quote is "non-empty"', () => {
    assert.equal(escapeCsvCell('plain', { quote: 'non-empty' }), '"plain"');
    assert.equal(escapeCsvCell('a"b', { quote: 'non-empty' }), '"a""b"');
    assert.equal(escapeCsvCell(0, { quote: 'non-empty' }), '"0"');
    assert.equal(escapeCsvCell(false, { quote: 'non-empty' }), '"false"');
    assert.equal(escapeCsvCell('', { quote: 'non-empty' }), '');
    assert.equal(escapeCsvCell(null, { quote: 'non-empty' }), '');
    assert.equal(escapeCsvCell(undefined, { quote: 'non-empty' }), '');
  });

  it('supports custom nullValue across quoting modes', () => {
    assert.equal(escapeCsvCell(null), '');
    assert.equal(escapeCsvCell(undefined), '');
    assert.equal(escapeCsvCell(null, { nullValue: 'N/A' }), 'N/A');
    assert.equal(escapeCsvCell(undefined, { nullValue: 'a,b' }), '"a,b"');
    assert.equal(escapeCsvCell(null, { quote: 'always', nullValue: 'N/A' }), '"N/A"');
    assert.equal(escapeCsvCell(null, { quote: 'non-empty', nullValue: 'N/A' }), '"N/A"');
  });

  it('stringifies non-null objects as JSON only when stringifyObjects is true', () => {
    const obj = { erf: 101, label: 'Green "Point"' };
    assert.equal(
      escapeCsvCell(obj, { quote: 'non-empty', stringifyObjects: true }),
      '"{""erf"":101,""label"":""Green \\""Point\\""""}"',
    );
    assert.equal(
      escapeCsvCell([1, 2], { quote: 'conditional', stringifyObjects: true }),
      '"[1,2]"',
    );
    assert.equal(escapeCsvCell(obj, { quote: 'conditional', stringifyObjects: false }), '[object Object]');
    assert.equal(escapeCsvCell(null, { quote: 'non-empty', stringifyObjects: true }), '');
  });

  it('leaves formula prefixes untouched by default and neutralizes them when enabled', () => {
    assert.equal(escapeCsvCell('=SUM(A1:A2)'), '=SUM(A1:A2)');
    assert.equal(escapeCsvCell('+1+1'), '+1+1');
    assert.equal(escapeCsvCell('-33.9249'), '-33.9249');
    assert.equal(escapeCsvCell('@cmd'), '@cmd');

    assert.equal(escapeCsvCell('=SUM(A1:A2)', { neutralizeFormulas: true }), "'=SUM(A1:A2)");
    assert.equal(escapeCsvCell('+1+1', { neutralizeFormulas: true }), "'+1+1");
    assert.equal(escapeCsvCell('-33.9249', { neutralizeFormulas: true }), "'-33.9249");
    assert.equal(escapeCsvCell('@cmd', { neutralizeFormulas: true }), "'@cmd");
    assert.equal(escapeCsvCell('\tpayload', { neutralizeFormulas: true }), "'\tpayload");
    assert.equal(escapeCsvCell('\rpayload', { neutralizeFormulas: true }), "\"'\rpayload\"");
  });
});

describe('sanitizeCsvCell', () => {
  it('always quotes values and neutralizes leading formula characters', () => {
    assert.equal(sanitizeCsvCell('normal'), '"normal"');
    assert.equal(sanitizeCsvCell(null), '""');
    assert.equal(sanitizeCsvCell(undefined), '""');
    assert.equal(sanitizeCsvCell(''), '""');
    assert.equal(sanitizeCsvCell('=CMD()'), `"'=CMD()"`);
    assert.equal(sanitizeCsvCell('+123'), `"'+123"`);
    assert.equal(sanitizeCsvCell('-123'), `"'-123"`);
    assert.equal(sanitizeCsvCell('@user'), `"'@user"`);
    assert.equal(sanitizeCsvCell('\tval'), `"'\tval"`);
    assert.equal(sanitizeCsvCell('\rval'), `"'\rval"`);
    assert.equal(sanitizeCsvCell('=1+"2"'), `"'=1+""2"""`);
  });
});

describe('serializeCsv', () => {
  it('uses LF, no BOM, and conditional header/cell escaping by default', () => {
    const csv = serializeCsv(
      ['Name', 'Note, Extra'],
      [
        ['Cape Town', 'A, "B"'],
        ['Stellenbosch', null],
      ],
    );
    assert.equal(csv, 'Name,"Note, Extra"\nCape Town,"A, ""B"""\nStellenbosch,');
  });

  it('supports UTF-8 BOM and CRLF line endings', () => {
    const csv = serializeCsv(['A', 'B'], [[1, 2], [3, 4]], {
      bom: true,
      lineEnding: '\r\n',
    });
    assert.equal(csv, '\uFEFFA,B\r\n1,2\r\n3,4');
  });

  it('supports unescaped headers and pre-formatted rows', () => {
    const csv = serializeCsv(
      ['id', 'label'],
      [['1', '"Cape, Town"']],
      { escapeHeaders: false, escapeCells: false },
    );
    assert.equal(csv, 'id,label\n1,"Cape, Town"');
  });

  it('supports cellOptions for uniform row quoting', () => {
    const csv = serializeCsv(
      ['Metric', 'Value'],
      [['Region', 'Atlantic "Seaboard"'], ['Empty', null]],
      { escapeHeaders: false, cellOptions: { quote: 'always' } },
    );
    assert.equal(csv, 'Metric,Value\n"Region","Atlantic ""Seaboard"""\n"Empty",""');
  });

  it('controls trailing newline behavior when rows are empty', () => {
    assert.equal(serializeCsv(['a', 'b'], []), 'a,b');
    assert.equal(serializeCsv(['a', 'b'], [], { trailingNewlineWhenEmpty: true }), 'a,b\n');
    assert.equal(
      serializeCsv(['a', 'b'], [], { bom: true, lineEnding: '\r\n', trailingNewlineWhenEmpty: true }),
      '\uFEFFa,b\r\n',
    );
  });
});
