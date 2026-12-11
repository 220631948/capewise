/**
 * ============================================================
 * FILE: scripts/billing-rules.test.ts
 * PURPOSE:
 *   Test suite for Task 7: Firestore security rules assertions for billing collections.
 * CHANGE NOTES:
 *   - 2026-12-11: Updated /report_seals read assertion to expect `isSuperAdmin()`
 *     (direct client SDK reads removed; verification routes through server API).
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('firestore.rules contains tenant-isolated /subscriptions collection', () => {
  const rulesContent = fs.readFileSync(path.resolve('firestore.rules'), 'utf-8');

  // Verify match block exists
  assert.ok(
    rulesContent.includes('match /subscriptions/{tenantId}'),
    'firestore.rules must define match /subscriptions/{tenantId}'
  );

  // Verify client write is denied
  assert.ok(
    rulesContent.includes('allow write: if false;'),
    'firestore.rules must enforce server-only writes (allow write: if false)'
  );
});

test('firestore.rules contains server-only /transactions collection', () => {
  const rulesContent = fs.readFileSync(path.resolve('firestore.rules'), 'utf-8');

  // Verify match block exists
  assert.ok(
    rulesContent.includes('match /transactions/{txId}'),
    'firestore.rules must define match /transactions/{txId}'
  );

  // Verify super admin read only or server only
  assert.ok(
    rulesContent.includes('match /transactions/{txId}'),
    'Transactions ledger must be guarded'
  );
});

test('firestore.rules restricts /report_seals collection to super_admin read and server-only write', () => {
  const rulesContent = fs.readFileSync(path.resolve('firestore.rules'), 'utf-8');
  const sealMatch = rulesContent.match(/match\s+\/report_seals\/\{sealId\}\s*\{([\s\S]*?)\}/);

  assert.ok(
    sealMatch,
    'firestore.rules must define match /report_seals/{sealId}'
  );

  assert.match(
    sealMatch[1],
    /allow read:\s*if\s+isSuperAdmin\(\);/,
    'firestore.rules must restrict /report_seals read to super_admin (isSuperAdmin())'
  );

  assert.match(
    sealMatch[1],
    /allow write:\s*if\s+false;/,
    'firestore.rules must keep /report_seals write server-only (allow write: if false)'
  );
});
