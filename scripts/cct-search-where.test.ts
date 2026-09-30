/**
 * ============================================================
 * FILE: scripts/cct-search-where.test.ts
 * PURPOSE:
 *   Offline regression guard for buildCoctSearchWhere(), the SQL builder in
 *   src/source_connectors/cctOpenDataClient.ts. Every assertion here encodes a
 *   behaviour that was proven against the LIVE CoCT Property FeatureServer on
 *   2026-09-27, and a failure means the search would again return a wrong or
 *   empty parcel that the UI is liable to present as an authoritative record.
 *
 * RESPONSIBILITIES:
 *   - Assert a bare Erf is matched by EQUALITY, never LIKE (the 'LIKE 102%'
 *     bug matched 102, 1020..1029 and presented unrelated parcels as live)
 *   - Assert compound statutory ids ("81889-RE", "CA948-13") are routed to the
 *     equality path instead of falling through to free-text address parsing
 *   - Assert a bare letter suffix ("5A") is NOT treated as an Erf, because it is
 *     indistinguishable from a house number
 *   - Assert the street TYPE is matched against LU_STR_NAME_TYPE and is never
 *     folded into the STR_NAME pattern (the bug that silently emptied every
 *     typed-address query and let a fixture fall through as a "live" no-match)
 *   - Assert ADR_NO uses equality and the alpha suffix is matched separately
 *     against ADR_NO_SFX, with TRIM() never used (TRIM caused HTTP 400)
 *   - Assert the character allowlist makes user input injection-proof (quotes,
 *     comment markers and SQL keywords are normalized away before interpolation)
 *   - Assert SQL literals stay quote-balanced, subcouncil numbers are never a LIKE
 *     target, and an empty term is anchored to a zero-row clause
 *
 * ARCHITECTURE ROLE:
 *   Executed by the offline contract gate (`npm run test:cct`) with the Node
 *   built-in test runner via tsx, alongside scripts/security-guardrails.test.ts.
 *   Purely string-in/string-out: no network, no Firebase, no emulator, and no
 *   browser globals, so it is safe to run in CI and in a fresh clone.
 *
 * KEY ELEMENTS:
 *   - erf-equality cases (bare numeric + compound statutory ids)
 *   - typed-address decomposition cases (number, suffix, street, type, area)
 *   - negative invariants (no LIKE on PRTY_NMBR/ADR_NO/SUB_CNCL_NMBR, no TRIM,
 *     no raw street type inside the STR_NAME pattern)
 *   - injection and empty-input cases
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - src/source_connectors/cctOpenDataClient.ts (buildCoctSearchWhere only)
 *
 * DATA FLOW:
 *   Input:
 *     A raw user search term, exactly as typed into the search palette.
 *   Output:
 *     A CoCT `where` clause string; assertions are made on the clause only, so
 *     no request is ever sent to the FeatureServer.
 *
 * CHANGE NOTES:
 *   - 2026-09-30: Created to lock in the two live search defects found during
 *     the zero-fiction audit. Do not "simplify" a clause into a LIKE to satisfy
 *     a linter; the equality-only rule is a correctness requirement, not style.
 *   - The `SUB_CNCL_NMBR` guard is deliberate: it is a subcouncil NUMBER and is
 *     neither free text nor an allotment area, so it must never appear as a LIKE
 *     target nor as a presented area value.
 *   - Injection safety comes from the `[^A-Z0-9]+` allowlist, NOT from
 *     escapeSqlLiteral. escapeSqlLiteral is a defence-in-depth backstop that the
 *     allowlist makes unreachable for quotes. Do not write an assertion that
 *     expects to see a doubled quote (e.g. "O''BRIEN"): user input can never
 *     reach the interpolator with a quote in it.
 *
 * AI AGENT NOTES:
 *   - These are contract assertions, not style assertions. If a real live
 *     response contradicts one, the LIVE service is the authority: fix the
 *     builder and this test together, never weaken the test alone.
 *   - Keep this file dependency-free and offline; the value of a regression
 *     guard collapses the moment it needs credentials or a network.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCoctSearchWhere } from '../src/source_connectors/cctOpenDataClient.ts';

test('bare numeric Erf is matched by equality, never by LIKE', () => {
  const where = buildCoctSearchWhere('1029');
  assert.match(where, /PRTY_NMBR = '1029'/);
  assert.match(where, /SG26_CODE = '1029'/);
  // The original defect: LIKE '102%' matched 102, 1020, 1021 ... 1029.
  assert.doesNotMatch(where, /PRTY_NMBR\s+LIKE/i);
  assert.doesNotMatch(where, /SG26_CODE\s+LIKE/i);
});

test('compound statutory Erf ids take the equality path, not free text', () => {
  for (const erf of ['81889-RE', 'CA948-13', 'CA948-12', '18-RE']) {
    const where = buildCoctSearchWhere(erf);
    assert.match(where, /PRTY_NMBR = '/, `${erf} should resolve by equality`);
    assert.match(
      where,
      new RegExp(`PRTY_NMBR = '${erf}'`),
      `${erf} must be matched exactly, not parsed as an address`
    );
    assert.doesNotMatch(where, /ADR_NO/i, `${erf} must not be parsed as a house number`);
  }
});

test('a bare letter suffix is not treated as an Erf', () => {
  const where = buildCoctSearchWhere('5A');
  // "5A" is indistinguishable from a house number; guessing would silently
  // convert a street search into an Erf lookup.
  assert.doesNotMatch(where, /PRTY_NMBR/i);
  assert.doesNotMatch(where, /SG26_CODE/i);
});

test('typed address decomposes into number, suffix, street, type and area', () => {
  const where = buildCoctSearchWhere('22A Aquila Way, Ocean View');
  // ADR_NO is numeric: equality, plus the alpha suffix matched separately.
  assert.match(where, /ADR_NO = '22'/);
  assert.match(where, /UPPER\(ADR_NO_SFX\) = 'A'/);
  // STR_NAME holds the street NAME only.
  assert.match(where, /UPPER\(STR_NAME\) LIKE '%AQUILA%'/);
  // The type lives in its own field, compared uppercased (register is title case).
  assert.match(where, /UPPER\(LU_STR_NAME_TYPE\) = 'WAY'/);
  // The suburb is the area clause.
  assert.match(where, /OCEAN VIEW/);
});

test('the street type is never folded into the STR_NAME pattern', () => {
  // Live evidence: STR_NAME LIKE '%RETREAT ROAD%' -> 0 rows, while
  // STR_NAME = 'RETREAT' AND LU_STR_NAME_TYPE = 'ROAD' -> rows. Folding the
  // type back into the name is what emptied every typed-address search.
  const where = buildCoctSearchWhere('5 Retreat Road, Cafda Village');
  assert.match(where, /UPPER\(STR_NAME\) LIKE '%RETREAT%'/);
  assert.match(where, /UPPER\(LU_STR_NAME_TYPE\) = 'ROAD'/);
  assert.doesNotMatch(where, /LIKE '%RETREAT ROAD%'/);
  assert.doesNotMatch(where, /LIKE '%AQUILA WAY%'/);
});

test('a bare house number uses ADR_NO equality so 5 cannot match 50/51/52', () => {
  const where = buildCoctSearchWhere('5 Retreat Road');
  assert.match(where, /ADR_NO = '5'/);
  assert.doesNotMatch(where, /ADR_NO\s+LIKE/i);
});

test('subcouncil numbers are never used as a LIKE target', () => {
  const where = buildCoctSearchWhere('22A Aquila Way, Ocean View');
  assert.doesNotMatch(where, /SUB_CNCL_NMBR/i);
});

test('TRIM() is never used against the register', () => {
  // ADR_NO_SFX stores absence as a single space; TRIM(...) returned HTTP 400.
  const where = buildCoctSearchWhere('22A Aquila Way, Ocean View');
  assert.doesNotMatch(where, /TRIM\s*\(/i);
});

test('SQL literals are injected-proof via the character allowlist', () => {
  // The guarantee comes from the `[^A-Z0-9]+ -> ' '` normalization in
  // buildCoctSearchWhere, which strips every quote, comment marker and
  // keyword BEFORE any value is interpolated. escapeSqlLiteral is a
  // defence-in-depth backstop that this path makes unreachable for quotes.
  const attacks = [
    "MaYlAne O'Brien",
    "1' OR '1'='1",
    "'; DROP TABLE parcels; --",
    "x' UNION SELECT SG26_CODE FROM parcels --",
    "5 RETREAT'; WAITFOR DELAY '0:0:5'--",
    "' OR ''='",
  ];
  for (const attack of attacks) {
    const where = buildCoctSearchWhere(attack);
    // Clause-level structure is fixed; the input can only ever land inside a
    // quoted literal as inert alphanumerics.
    assert.match(where, /^1=1 AND \(/, `input ${JSON.stringify(attack)}`);
    // An odd quote count would mean a literal was terminated early.
    const quotes = where.match(/'/g) ?? [];
    assert.equal(quotes.length % 2, 0, `unbalanced quotes for ${JSON.stringify(attack)}`);
    // No SQL keyword or comment marker may survive as executable structure.
    assert.doesNotMatch(where, /--/, `comment marker survived: ${JSON.stringify(attack)}`);
    assert.doesNotMatch(where, /;\s*(DROP|DELETE|UNION|SELECT)\b/i);
  }
});

test('punctuation is normalized to spaces rather than silently dropped', () => {
  // Documents WHY apostrophes become spaces: a naive "strip punctuation" would
  // concatenate tokens ("OBRIEN") and match the wrong street. The allowlist
  // maps separators to a single space instead ("O BRIEN").
  const where = buildCoctSearchWhere("O'Brien Street");
  assert.match(where, /LIKE '%O BRIEN%'/);
  assert.match(where, /UPPER\(LU_STR_NAME_TYPE\) = 'STREET'/);
});

test('every clause is anchored so a missing where is never sent', () => {
  assert.match(buildCoctSearchWhere('1029'), /^1=1 AND /);
  assert.match(buildCoctSearchWhere('Cafda Village'), /^1=1 AND /);
  assert.match(buildCoctSearchWhere('5 Retreat Road'), /^1=1 AND /);
});

test('empty or unusable input resolves to a zero-row clause', () => {
  // The server rejects a request with no where clause, so blank must still be a
  // syntactically valid predicate that matches nothing.
  for (const term of ['', '   ', '!!!', '---']) {
    assert.equal(buildCoctSearchWhere(term), '1=1 AND 1=0', `input ${JSON.stringify(term)}`);
  }
});

test('a bare place name searches the free-text fields', () => {
  const where = buildCoctSearchWhere('Cafda Village');
  assert.match(where, /UPPER\(OFC_SBRB_NAME\) LIKE '%CAFDA VILLAGE%'/);
  assert.match(where, /UPPER\(WARD_NAME\) LIKE '%CAFDA VILLAGE%'/);
  assert.doesNotMatch(where, /ADR_NO/i);
});
