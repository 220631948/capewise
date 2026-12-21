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
 *   - 2026-12-11: Added assertions for single canonical /gis_reports/{reportId}
 *     match block and super_admin-only /report_seals/{sealId} reads; wired
 *     into `npm run test:quality`.
 *   - 2026-10-27: the impersonation_logs assertions previously REQUIRED an
 *     `isAuth()` create branch, which codified an audit-trail pollution hole.
 *     They now require `allow create: if false;` and reject any `isAuth()`
 *     fallback in that block.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const rulesContent = fs.readFileSync(rulesPath, 'utf8');

test('Firestore Rules: Platform audit logs must be immutable and client-write denied', () => {
  const platformMatch = rulesContent.match(
    /match\s+\/__platform__\/superadmin\/auditLogs\/\{logId\}\s*\{([\s\S]*?)\}/
  );
  assert.ok(platformMatch, 'Platform auditLogs rule match block must exist in firestore.rules');
  const body = platformMatch[1];

  assert.ok(
    body.includes('allow get, list: if isSuperAdmin();') ||
      body.includes('allow read: if isSuperAdmin();'),
    'Platform audit logs must allow read/list to super_admin'
  );
  assert.ok(
    !body.includes('allow read, write: if isSuperAdmin();'),
    'Platform audit logs must NOT allow unrestricted write to super_admin'
  );
  assert.ok(
    body.includes('allow update, delete: if false;') ||
      body.includes('allow create, update, delete: if false;'),
    'Platform audit logs must deny update and delete completely (immutable)'
  );
  assert.ok(
    body.includes('allow create: if false;') ||
      body.includes('allow create, update, delete: if false;'),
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

  const legacyInviteMatch = rulesContent.match(
    /match\s+\/invites\/\{inviteCode\}\s*\{([\s\S]*?)\}/
  );
  assert.ok(
    legacyInviteMatch,
    'match /invites/{inviteCode} rule block must exist in firestore.rules'
  );
  assert.ok(
    legacyInviteMatch[1].includes('allow read, write: if false;'),
    'Legacy invites must deny direct client read and write'
  );
});

test('Firestore Rules: Legacy audit logs and internal tenant audit logs must be immutable', () => {
  const legacyLogsMatch = rulesContent.match(/match\s+\/audit_logs\/\{logId\}\s*\{([\s\S]*?)\}/);
  assert.ok(
    legacyLogsMatch,
    'Legacy /audit_logs/{logId} match block must exist in firestore.rules'
  );
  assert.ok(
    legacyLogsMatch[1].includes('allow get, list: if isSuperAdmin();'),
    'Legacy audit logs must allow read only to super_admin'
  );
  assert.ok(
    legacyLogsMatch[1].includes('allow create, update, delete: if false;'),
    'Legacy audit logs must deny direct client create, update, and delete'
  );

  const internalTenantLogsMatch = rulesContent.match(
    /match\s+\/system_internal\/auditLogs\/\{logId\}\s*\{([\s\S]*?)\}/
  );
  assert.ok(
    internalTenantLogsMatch,
    'Internal tenant /system_internal/auditLogs/{logId} match block must exist in firestore.rules'
  );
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
  const impersonationMatch = rulesContent.match(
    /match\s+\/impersonation_logs\/\{logId\}\s*\{([\s\S]*?)\}/
  );
  assert.ok(
    impersonationMatch,
    'match /impersonation_logs/{logId} rule block must exist in firestore.rules'
  );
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

test('Firestore Rules: /gis_reports/{reportId} has exactly one canonical match block scoped by tenant and solo-owner', () => {
  const gisMatches = [
    ...rulesContent.matchAll(/match\s+\/gis_reports\/\{reportId\}\s*\{([\s\S]*?)\n\s*\}/g),
  ];
  assert.equal(
    gisMatches.length,
    1,
    `firestore.rules must contain exactly 1 match /gis_reports/{reportId} block (found ${gisMatches.length})`
  );

  const body = gisMatches[0][1];
  assert.ok(
    body.includes('isDocTenantMember()'),
    'gis_reports read/update must allow isDocTenantMember()'
  );
  assert.ok(
    body.includes('isDocOwner()'),
    'gis_reports read/update must support solo-owner isDocOwner()'
  );
  assert.ok(
    body.includes('isRequestTenantMatch()'),
    'gis_reports create must enforce isRequestTenantMatch()'
  );
  assert.ok(
    body.includes('isRequestOwnerMatch()'),
    'gis_reports create must support solo-owner isRequestOwnerMatch()'
  );
  assert.ok(body.includes('isSuperAdmin()'), 'gis_reports must preserve isSuperAdmin() access');
  assert.match(
    body,
    /allow delete:\s*if\s+isSuperAdmin\(\);/,
    'gis_reports delete must require isSuperAdmin()'
  );
});

test('Firestore Rules: /report_seals/{sealId} restricts client reads to isSuperAdmin() and denies client writes', () => {
  const sealMatch = rulesContent.match(/match\s+\/report_seals\/\{sealId\}\s*\{([\s\S]*?)\}/);
  assert.ok(sealMatch, 'match /report_seals/{sealId} rule block must exist in firestore.rules');
  const body = sealMatch[1];

  assert.match(
    body,
    /allow read:\s*if\s+isSuperAdmin\(\);/,
    '/report_seals/{sealId} must restrict read to isSuperAdmin()'
  );
  assert.ok(
    !body.includes('allow read: if isAuth();'),
    '/report_seals/{sealId} must not grant cross-tenant isAuth() read access'
  );
  assert.match(
    body,
    /allow write:\s*if\s+false;/,
    '/report_seals/{sealId} must deny client writes'
  );
});
