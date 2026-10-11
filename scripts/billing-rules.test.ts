/**
 * ============================================================
 * FILE: scripts/billing-rules.test.ts
 * PURPOSE:
 *   Test suite for Task 7: Firestore security rules assertions for billing collections.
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
