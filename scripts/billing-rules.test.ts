/**
 * ============================================================
 * FILE: scripts/billing-rules.test.ts
 * PURPOSE:
 *   Test suite for Task 7: Firestore security rules assertions for billing collections.
 * CHANGE NOTES:
 *   - 2026-12-28: Replaced whole-file `includes()` checks and regex extraction
 *     with the shared brace-depth block parser (`scripts/qa/firestore-rules-parser.mjs`),
 *     removed the duplicated `/transactions/{txId}` assertion, and enforced scoped
 *     `allow read` + `allow write: if false` checks inside each billing match block.
 *   - 2026-12-11: Updated /report_seals read assertion to expect `isSuperAdmin()`
 *     (direct client SDK reads removed; verification routes through server API).
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { extractMatchBlock } from './qa/firestore-rules-parser.mjs';

const rulesContent = fs.readFileSync(path.resolve('firestore.rules'), 'utf-8');

test('firestore.rules enforces tenant-isolated read and server-only write on /subscriptions/{tenantId}', () => {
  const subBlock = extractMatchBlock(rulesContent, '/subscriptions/{tenantId}');

  assert.ok(
    subBlock,
    'firestore.rules must define match /subscriptions/{tenantId}'
  );

  assert.match(
    subBlock.directBody,
    /\ballow\s+read:\s*if\s+isAuth\(\)\s*&&\s*\(request\.auth\.token\.tenantId\s*==\s*tenantId\s*\|\|\s*isSuperAdmin\(\)\)\s*;/,
    'firestore.rules must restrict /subscriptions/{tenantId} read to the matching tenant or super_admin'
  );

  assert.match(
    subBlock.directBody,
    /\ballow\s+write:\s*if\s+false\s*;/,
    'firestore.rules must enforce server-only writes (allow write: if false) inside /subscriptions/{tenantId}'
  );

  assert.doesNotMatch(
    subBlock.directBody,
    /\ballow\s+(?:write|create|update|delete)\b[^;]*\btrue\b/,
    'firestore.rules must never open client writes inside /subscriptions/{tenantId}'
  );
});

test('firestore.rules restricts /transactions/{txId} to super_admin read and server-only write', () => {
  const txBlock = extractMatchBlock(rulesContent, '/transactions/{txId}');

  assert.ok(
    txBlock,
    'firestore.rules must define match /transactions/{txId}'
  );

  assert.match(
    txBlock.directBody,
    /\ballow\s+read:\s*if\s+isSuperAdmin\(\)\s*;/,
    'firestore.rules must restrict /transactions/{txId} read to super_admin (isSuperAdmin())'
  );

  assert.match(
    txBlock.directBody,
    /\ballow\s+write:\s*if\s+false\s*;/,
    'firestore.rules must enforce server-only writes (allow write: if false) inside /transactions/{txId}'
  );

  assert.doesNotMatch(
    txBlock.directBody,
    /\ballow\s+(?:write|create|update|delete)\b[^;]*\btrue\b/,
    'firestore.rules must never open client writes inside /transactions/{txId}'
  );
});

test('firestore.rules restricts /report_seals/{sealId} to super_admin read and server-only write', () => {
  const sealBlock = extractMatchBlock(rulesContent, '/report_seals/{sealId}');

  assert.ok(
    sealBlock,
    'firestore.rules must define match /report_seals/{sealId}'
  );

  assert.match(
    sealBlock.directBody,
    /\ballow\s+read:\s*if\s+isSuperAdmin\(\)\s*;/,
    'firestore.rules must restrict /report_seals/{sealId} read to super_admin (isSuperAdmin())'
  );

  assert.match(
    sealBlock.directBody,
    /\ballow\s+write:\s*if\s+false\s*;/,
    'firestore.rules must keep /report_seals/{sealId} write server-only (allow write: if false)'
  );

  assert.doesNotMatch(
    sealBlock.directBody,
    /\ballow\s+(?:write|create|update|delete)\b[^;]*\btrue\b/,
    'firestore.rules must never open client writes inside /report_seals/{sealId}'
  );
});
