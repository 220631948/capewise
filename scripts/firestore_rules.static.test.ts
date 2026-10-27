/**
 * ============================================================
 * FILE: scripts/firestore_rules.static.test.ts
 * PURPOSE:
 *   Static contract verification test suite for Firestore Security Rules.
 *   Validates immutability of audit log collections and secure isolation
 *   of tenant invites without requiring the live Firestore emulator.
 * RESPONSIBILITIES:
 *   - Assert audit/impersonation log collections deny client create/update/delete
 *   - Assert tenant invite redemption stays server-only
 * CHANGE NOTES:
 *   - 2026-10-27: the impersonation_logs assertions previously REQUIRED an
 *     `isAuth()` create branch, which codified an audit-trail pollution hole.
 *     They now require `allow create: if false;` and reject any `isAuth()`
 *     fallback in that block.
 *   - This file is not wired into `npm run test:quality`; run it directly with
 *     `npx tsx --test scripts/firestore_rules.static.test.ts`.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const rulesContent = fs.readFileSync(rulesPath, 'utf8');

test('Firestore Rules: Platform audit logs must be immutable and client-write denied', () => {
  const platformMatch = rulesContent.match(/match\s+\/__platform__\/superadmin\/auditLogs\/\{logId\}\s*\{([\s\S]*?)\}/);
  assert.ok(platformMatch, 'Platform auditLogs rule match block must exist in firestore.rules');
  const body = platformMatch[1];

  assert.ok(
    body.includes('allow get, list: if isSuperAdmin();') || body.includes('allow read: if isSuperAdmin();'),
    'Platform audit logs must allow read/list to super_admin'
  );
  assert.ok(
    !body.includes('allow read, write: if isSuperAdmin();'),
    'Platform audit logs must NOT allow unrestricted write to super_admin'
  );
  assert.ok(
    body.includes('allow update, delete: if false;') || body.includes('allow create, update, delete: if false;'),
    'Platform audit logs must deny update and delete completely (immutable)'
  );
  assert.ok(
    body.includes('allow create: if false;') || body.includes('allow create, update, delete: if false;'),
    'Platform audit logs must deny direct client create (Admin SDK only)'
  );
});

test('Firestore Rules: Tenant audit logs must be immutable and deny client create/update/delete', () => {
  const tenantMatch = rulesContent.match(/match\s+\/auditLogs\/\{logId\}\s*\{([\s\S]*?)\}/);
  assert.ok(tenantMatch, 'Tenant auditLogs rule match block must exist in firestore.rules');
  const body = tenantMatch[1];

  assert.ok(
    body.includes('isTenantAdmin(tenantId)') || body.includes('isSuperAdmin()'),
    'Tenant audit logs must be readable by tenant_admin or super_admin'
  );
  assert.ok(
    body.includes('allow update, delete: if false;'),
    'Tenant audit logs must deny update and delete completely'
  );
  assert.ok(
    body.includes('allow create: if false;'),
    'Tenant audit logs must deny client create (Admin SDK writes only)'
  );
  assert.ok(
    !body.includes('allow create: if isTenantMember(tenantId);'),
    'Tenant audit logs must not allow regular tenant members to create audit logs directly'
  );
});

test('Firestore Rules: Tenant invites must be locked to client direct read/write', () => {
  const inviteMatch = rulesContent.match(/match\s+\/tenant_invites\/\{code\}\s*\{([\s\S]*?)\}/);
  assert.ok(inviteMatch, 'match /tenant_invites/{code} rule block must exist in firestore.rules');
  const body = inviteMatch[1];

  assert.ok(
    body.includes('allow read, write: if false;'),
    'Tenant invites must deny direct client read and write (Admin SDK transactional redemption only)'
  );

  const legacyInviteMatch = rulesContent.match(/match\s+\/invites\/\{inviteCode\}\s*\{([\s\S]*?)\}/);
  assert.ok(legacyInviteMatch, 'match /invites/{inviteCode} rule block must exist in firestore.rules');
  assert.ok(
    legacyInviteMatch[1].includes('allow read, write: if false;'),
    'Legacy invites must deny direct client read and write'
  );
});

test('Firestore Rules: Legacy audit logs and internal tenant audit logs must be immutable', () => {
  const legacyLogsMatch = rulesContent.match(/match\s+\/audit_logs\/\{logId\}\s*\{([\s\S]*?)\}/);
  assert.ok(legacyLogsMatch, 'Legacy /audit_logs/{logId} match block must exist in firestore.rules');
  assert.ok(
    legacyLogsMatch[1].includes('allow get, list: if isSuperAdmin();'),
    'Legacy audit logs must allow read only to super_admin'
  );
  assert.ok(
    legacyLogsMatch[1].includes('allow create, update, delete: if false;'),
    'Legacy audit logs must deny direct client create, update, and delete'
  );

  const internalTenantLogsMatch = rulesContent.match(/match\s+\/system_internal\/auditLogs\/\{logId\}\s*\{([\s\S]*?)\}/);
  assert.ok(internalTenantLogsMatch, 'Internal tenant /system_internal/auditLogs/{logId} match block must exist in firestore.rules');
  assert.ok(
    internalTenantLogsMatch[1].includes('allow create: if false;'),
    'Internal tenant audit logs must deny client create'
  );
  assert.ok(
    internalTenantLogsMatch[1].includes('allow update, delete: if false;'),
    'Internal tenant audit logs must deny update and delete completely'
  );
});

test('Firestore Rules: Platform impersonation logs must be readable only by super_admin and strictly immutable', () => {
  const impersonationMatch = rulesContent.match(/match\s+\/impersonation_logs\/\{logId\}\s*\{([\s\S]*?)\}/);
  assert.ok(impersonationMatch, 'match /impersonation_logs/{logId} rule block must exist in firestore.rules');
  const body = impersonationMatch[1];

  assert.ok(
    body.includes('allow get, list: if isSuperAdmin();'),
    'Impersonation logs must restrict get/list to isSuperAdmin()'
  );
  assert.ok(
    body.includes('allow update, delete: if false;'),
    'Impersonation logs must be strictly immutable (update and delete denied)'
  );
  assert.ok(
    body.includes('allow create: if false;'),
    'Impersonation logs must deny client create (Admin SDK writes only)'
  );
  assert.ok(
    !body.includes('isAuth()'),
    'Impersonation logs create must not fall back to any authenticated caller'
  );
});

