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
 *   - 2026-12-26: Added static contract assertions for superadmin/roles
 *     immutability in isSelfEscalatingCreate(), /users/{uid}, and
 *     /user_profiles/{uid}; tenantId immutability and update/delete split on
 *     /import_jobs/{jobId} and /import_jobs/{jobId}/rows/{chunkId}; and
 *     isOwnerUnchanged() + isRequestOwnerMatch() + update/delete splits on
 *     /tasks, /watchlists, /match_logs, /project_evidence, and
 *     /property_attachments.
 *   - 2026-12-24: Added static contract assertions for isTenantUnchanged() and
 *     isRequestTenantMatch() on allow update across /saved_projects, /drawings,
 *     /annotations, /saved_views, /bookmarks, /imported_geojson,
 *     /imported_geojson/{layerId}/features, /jobs, /participatory_submissions,
 *     and /gis_reports.
 *   - 2026-12-21: Added static contract assertions for hardened tenant-scoped
 *     write guards on /erfs, /source_catalog, /property_notes,
 *     /field_observations, /property_leads, /propertyEnrichment, /placeCache,
 *     super_admin-only /ai_configurations writes, and server-only
 *     /tenants/{tenantId}/system_internal/quotaUsage writes (allow write: if false).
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

  const sessionsMatch = rulesContent.match(/match\s+\/impersonation_sessions\/\{sessionId\}\s*\{([\s\S]*?)\}/);
  assert.ok(sessionsMatch, 'match /impersonation_sessions/{sessionId} rule block must exist in firestore.rules');
  assert.ok(
    sessionsMatch[1].includes('allow read, write: if false;'),
    'Impersonation sessions must deny all direct client reads and writes (Admin SDK only)'
  );
});

test('Firestore Rules: /gis_reports/{reportId} has exactly one canonical match block scoped by tenant and solo-owner', () => {
  const gisMatches = [...rulesContent.matchAll(/match\s+\/gis_reports\/\{reportId\}\s*\{([\s\S]*?)\n\s*\}/g)];
  assert.equal(
    gisMatches.length,
    1,
    `firestore.rules must contain exactly 1 match /gis_reports/{reportId} block (found ${gisMatches.length})`
  );

  const body = gisMatches[0][1];
  assert.ok(body.includes('isDocTenantMember()'), 'gis_reports read/update must allow isDocTenantMember()');
  assert.ok(body.includes('isDocOwner()'), 'gis_reports read/update must support solo-owner isDocOwner()');
  assert.ok(body.includes('isRequestTenantMatch()'), 'gis_reports create must enforce isRequestTenantMatch()');
  assert.ok(body.includes('isRequestOwnerMatch()'), 'gis_reports create must support solo-owner isRequestOwnerMatch()');
  assert.ok(body.includes('isSuperAdmin()'), 'gis_reports must preserve isSuperAdmin() access');
  assert.match(body, /allow delete:\s*if\s+isSuperAdmin\(\);/, 'gis_reports delete must require isSuperAdmin()');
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

test('Firestore Rules: /tenants/{tenantId}/system_internal/quotaUsage allows tenant/super_admin read and denies all client writes', () => {
  const quotaMatch = rulesContent.match(/match\s+\/system_internal\/quotaUsage\s*\{([\s\S]*?)\}/);
  assert.ok(quotaMatch, 'match /system_internal/quotaUsage rule block must exist in firestore.rules');
  const body = quotaMatch[1];

  assert.match(
    body,
    /allow read:\s*if\s+isTenantMember\(tenantId\)\s*\|\|\s*isSuperAdmin\(\);/,
    'quotaUsage must allow read to tenant members or super_admin'
  );
  assert.match(
    body,
    /allow write:\s*if\s+false;/,
    'quotaUsage must deny all client writes (server Admin SDK only)'
  );
  assert.ok(
    !body.includes('allow read, write:'),
    'quotaUsage must not combine read and write into a single client-writable rule'
  );
});

test('Firestore Rules: /tenants/{tenantId}/apiKeys/{keyId} and /api_key_hashes/{keyHash} deny all client reads and writes', () => {
  const apiKeysMatch = rulesContent.match(/match\s+\/apiKeys\/\{keyId\}\s*\{([\s\S]*?)\}/);
  assert.ok(apiKeysMatch, 'match /apiKeys/{keyId} rule block must exist in firestore.rules');
  assert.match(
    apiKeysMatch[1],
    /allow read:\s*if\s+false;/,
    '/tenants/{tenantId}/apiKeys/{keyId} must deny client reads'
  );
  assert.match(
    apiKeysMatch[1],
    /allow write:\s*if\s+false;/,
    '/tenants/{tenantId}/apiKeys/{keyId} must deny client writes'
  );

  const hashMatch = rulesContent.match(/match\s+\/api_key_hashes\/\{keyHash\}\s*\{([\s\S]*?)\}/);
  assert.ok(hashMatch, 'match /api_key_hashes/{keyHash} rule block must exist in firestore.rules');
  assert.match(
    hashMatch[1],
    /allow read,\s*write:\s*if\s+false;/,
    '/api_key_hashes/{keyHash} must deny all client reads and writes'
  );
});

test('Firestore Rules: /ai_configurations/{docId} restricts writes to isSuperAdmin() only', () => {
  const aiMatch = rulesContent.match(/match\s+\/ai_configurations\/\{docId\}\s*\{([\s\S]*?)\}/);
  assert.ok(aiMatch, 'match /ai_configurations/{docId} rule block must exist in firestore.rules');
  const body = aiMatch[1];

  assert.match(
    body,
    /allow read:\s*if\s+isAuth\(\);/,
    '/ai_configurations/{docId} must allow authenticated read'
  );
  assert.match(
    body,
    /allow write:\s*if\s+isSuperAdmin\(\);/,
    '/ai_configurations/{docId} must restrict write strictly to isSuperAdmin()'
  );
  assert.ok(
    !body.includes("hasRole('tenant_admin')"),
    '/ai_configurations/{docId} must not permit tenant_admin writes'
  );
});

test('Firestore Rules: /erfs, /source_catalog, /propertyEnrichment, and /placeCache split create/update and enforce isDocTenantMember() && isRequestTenantMatch() on update', () => {
  const collections = [
    { name: '/erfs/{erfId}', pattern: /match\s+\/erfs\/\{erfId\}\s*\{([\s\S]*?)\n\s*\}/ },
    { name: '/source_catalog/{sourceId}', pattern: /match\s+\/source_catalog\/\{sourceId\}\s*\{([\s\S]*?)\n\s*\}/ },
    { name: '/propertyEnrichment/{docId}', pattern: /match\s+\/propertyEnrichment\/\{docId\}\s*\{([\s\S]*?)\n\s*\}/ },
    { name: '/placeCache/{docId}', pattern: /match\s+\/placeCache\/\{docId\}\s*\{([\s\S]*?)\n\s*\}/ },
  ];

  for (const col of collections) {
    const match = rulesContent.match(col.pattern);
    assert.ok(match, `match ${col.name} rule block must exist in firestore.rules`);
    const body = match[1];

    assert.ok(
      !body.includes('allow create, update:'),
      `${col.name} must split create and update into separate rules`
    );
    assert.match(
      body,
      /allow create:\s*if\s+isRequestTenantMatch\(\)/,
      `${col.name} create must enforce isRequestTenantMatch()`
    );
    assert.match(
      body,
      /allow update:\s*if\s+isDocTenantMember\(\)\s*&&\s*isRequestTenantMatch\(\);/,
      `${col.name} update must enforce isDocTenantMember() && isRequestTenantMatch()`
    );
    assert.ok(
      !body.includes('isRequestOwnerMatch()'),
      `${col.name} must not use unscoped isRequestOwnerMatch()`
    );
  }
});

test('Firestore Rules: /property_notes, /field_observations, and /property_leads remove unscoped owner fallbacks and enforce tenant checks on create/read/update', () => {
  const collections = [
    { name: '/property_notes/{noteId}', pattern: /match\s+\/property_notes\/\{noteId\}\s*\{([\s\S]*?)\n\s*\}/ },
    { name: '/field_observations/{obsId}', pattern: /match\s+\/field_observations\/\{obsId\}\s*\{([\s\S]*?)\n\s*\}/ },
    { name: '/property_leads/{leadId}', pattern: /match\s+\/property_leads\/\{leadId\}\s*\{([\s\S]*?)\n\s*\}/ },
  ];

  for (const col of collections) {
    const match = rulesContent.match(col.pattern);
    assert.ok(match, `match ${col.name} rule block must exist in firestore.rules`);
    const body = match[1];

    assert.match(
      body,
      /allow read:\s*if\s+isDocTenantMember\(\);/,
      `${col.name} read must enforce isDocTenantMember() without unscoped || isDocOwner()`
    );
    assert.match(
      body,
      /allow create:\s*if\s+isRequestTenantMatch\(\);/,
      `${col.name} create must enforce isRequestTenantMatch() without unscoped || isRequestOwnerMatch()`
    );
    assert.match(
      body,
      /allow update:\s*if\s+isDocTenantMember\(\)\s*&&\s*isRequestTenantMatch\(\)/,
      `${col.name} update must enforce isDocTenantMember() && isRequestTenantMatch()`
    );
    assert.ok(
      !body.includes('isRequestOwnerMatch()'),
      `${col.name} must not fall back to unscoped isRequestOwnerMatch()`
    );
  }
});

test('Firestore Rules: /import_jobs and /import_jobs/{jobId}/rows enforce tenant-scoped isolation and tenantId immutability matching imported_geojson', () => {
  const blockMatch = rulesContent.match(
    /match\s+\/import_jobs\/\{jobId\}\s*\{([\s\S]*?)match\s+\/rows\/\{chunkId\}\s*\{([\s\S]*?)\}\s*\}/,
  );
  assert.ok(blockMatch, 'match /import_jobs/{jobId} with nested match /rows/{chunkId} must exist in firestore.rules');
  const parentBody = blockMatch[1];
  const rowsBody = blockMatch[2];

  assert.match(parentBody, /allow read:\s*if\s+isDocTenantMember\(\);/);
  assert.match(parentBody, /allow create:\s*if\s+isRequestTenantMatch\(\);/);
  const parentUpdate = parentBody.match(/allow update:[^;]+;/)?.[0];
  assert.ok(parentUpdate, '/import_jobs/{jobId} must define an explicit allow update rule');
  assert.ok(parentUpdate.includes('isDocTenantMember()'), '/import_jobs/{jobId} update must check isDocTenantMember()');
  assert.ok(parentUpdate.includes('isRequestTenantMatch()'), '/import_jobs/{jobId} update must enforce isRequestTenantMatch()');
  assert.ok(parentUpdate.includes('isTenantUnchanged()'), '/import_jobs/{jobId} update must enforce isTenantUnchanged()');

  const parentDelete = parentBody.match(/allow delete:[^;]+;/)?.[0];
  assert.ok(parentDelete, '/import_jobs/{jobId} must define an explicit allow delete rule');
  assert.ok(parentDelete.includes('isDocTenantMember()'), '/import_jobs/{jobId} delete must check isDocTenantMember()');
  assert.ok(!parentDelete.includes('request.resource'), '/import_jobs/{jobId} delete must never reference request.resource');
  assert.ok(!parentDelete.includes('isRequestTenantMatch()'), '/import_jobs/{jobId} delete must not call isRequestTenantMatch()');
  assert.ok(!parentDelete.includes('isTenantUnchanged()'), '/import_jobs/{jobId} delete must not call isTenantUnchanged()');

  assert.match(rowsBody, /allow read:\s*if\s+isDocTenantMember\(\);/);
  assert.match(rowsBody, /allow create:\s*if\s+isRequestTenantMatch\(\);/);
  assert.ok(!rowsBody.includes('allow update, delete:'), '/import_jobs/{jobId}/rows/{chunkId} must split update and delete into separate rules');

  const rowsUpdate = rowsBody.match(/allow update:[^;]+;/)?.[0];
  assert.ok(rowsUpdate, '/import_jobs/{jobId}/rows/{chunkId} must define an explicit allow update rule');
  assert.ok(rowsUpdate.includes('isDocTenantMember()'), '/import_jobs/{jobId}/rows/{chunkId} update must check isDocTenantMember()');
  assert.ok(rowsUpdate.includes('isRequestTenantMatch()'), '/import_jobs/{jobId}/rows/{chunkId} update must enforce isRequestTenantMatch()');
  assert.ok(rowsUpdate.includes('isTenantUnchanged()'), '/import_jobs/{jobId}/rows/{chunkId} update must enforce isTenantUnchanged()');
  assert.ok(rowsUpdate.includes("isTenantAdmin(resource.data.get('tenantId', ''))"), '/import_jobs/{jobId}/rows/{chunkId} update must require isTenantAdmin');

  const rowsDelete = rowsBody.match(/allow delete:[^;]+;/)?.[0];
  assert.ok(rowsDelete, '/import_jobs/{jobId}/rows/{chunkId} must define an explicit allow delete rule');
  assert.ok(rowsDelete.includes('isDocTenantMember()'), '/import_jobs/{jobId}/rows/{chunkId} delete must check isDocTenantMember()');
  assert.ok(rowsDelete.includes("isTenantAdmin(resource.data.get('tenantId', ''))"), '/import_jobs/{jobId}/rows/{chunkId} delete must require isTenantAdmin');
  assert.ok(!rowsDelete.includes('request.resource'), '/import_jobs/{jobId}/rows/{chunkId} delete must never reference request.resource');
  assert.ok(!rowsDelete.includes('isRequestTenantMatch()'), '/import_jobs/{jobId}/rows/{chunkId} delete must not call isRequestTenantMatch()');
  assert.ok(!rowsDelete.includes('isTenantUnchanged()'), '/import_jobs/{jobId}/rows/{chunkId} delete must not call isTenantUnchanged()');
});

test('Firestore Rules: isSelfEscalatingCreate() blocks superadmin: true alongside isSuperAdmin, role, roles, and tenantId', () => {
  const fnMatch = rulesContent.match(/function\s+isSelfEscalatingCreate\(\)\s*\{([\s\S]*?)\n\s*\}/);
  assert.ok(fnMatch, 'isSelfEscalatingCreate() helper must exist in firestore.rules');
  const body = fnMatch[1];

  assert.ok(
    body.includes("request.resource.data.get('superadmin', false) == true"),
    'isSelfEscalatingCreate() must block superadmin: true'
  );
  assert.ok(
    body.includes("request.resource.data.get('isSuperAdmin', false) == true"),
    'isSelfEscalatingCreate() must block isSuperAdmin: true'
  );
  assert.ok(
    body.includes("isPrivilegedRoleValue(request.resource.data.get('role', 'standard_user'))"),
    'isSelfEscalatingCreate() must block privileged role values'
  );
  assert.ok(
    body.includes("request.resource.data.get('roles', []).hasAny(['super_admin', 'superadmin', 'tenant_admin', 'owner'])"),
    'isSelfEscalatingCreate() must block privileged roles entries'
  );
  assert.ok(
    body.includes("request.resource.data.get('crudPermissions', [])") && body.includes('(crudPerms != null && crudPerms != [])'),
    'isSelfEscalatingCreate() must block non-empty crudPermissions'
  );
  assert.ok(
    body.includes("request.resource.data.get('customRoleId', null)") && body.includes("(customRoleId != null && customRoleId != '')"),
    'isSelfEscalatingCreate() must block non-empty customRoleId'
  );
  assert.ok(
    body.includes("request.resource.data.get('customRoleName', null)") && body.includes("(customRoleName != null && customRoleName != '')"),
    'isSelfEscalatingCreate() must block non-empty customRoleName'
  );
});

test('Firestore Rules: /users/{uid} and /user_profiles/{uid} freeze superadmin, roles, role, isSuperAdmin, and tenantId on update', () => {
  const collections = [
    { name: '/users/{uid}', pattern: /match\s+\/users\/\{uid\}\s*\{([\s\S]*?)\n\s*\}/ },
    { name: '/user_profiles/{uid}', pattern: /match\s+\/user_profiles\/\{uid\}\s*\{([\s\S]*?)\n\s*\}/ },
  ];

  for (const col of collections) {
    const match = rulesContent.match(col.pattern);
    assert.ok(match, `match ${col.name} rule block must exist in firestore.rules`);
    const body = match[1];

    const updateRule = body.match(/allow update:[\s\S]*?;/)?.[0];
    assert.ok(updateRule, `${col.name} must define an allow update rule`);
    assert.ok(updateRule.includes('isSuperAdmin()'), `${col.name} update must preserve isSuperAdmin() bypass`);
    assert.ok(
      updateRule.includes("request.resource.data.get('superadmin', false) == resource.data.get('superadmin', false)"),
      `${col.name} update must freeze superadmin`
    );
    assert.ok(
      updateRule.includes("request.resource.data.get('roles', []) == resource.data.get('roles', [])"),
      `${col.name} update must freeze roles`
    );
    assert.ok(
      updateRule.includes("request.resource.data.get('isSuperAdmin', false) == resource.data.get('isSuperAdmin', false)"),
      `${col.name} update must freeze isSuperAdmin`
    );
    assert.ok(
      updateRule.includes("request.resource.data.get('tenantId', '') == resource.data.get('tenantId', '')"),
      `${col.name} update must freeze tenantId`
    );
    assert.ok(
      updateRule.includes("request.resource.data.get('role', resource.data.get('role', 'standard_user')) == resource.data.get('role', 'standard_user')"),
      `${col.name} update must freeze role`
    );
    assert.ok(
      updateRule.includes("request.resource.data.get('crudPermissions', []) == resource.data.get('crudPermissions', [])"),
      `${col.name} update must freeze crudPermissions`
    );
    assert.ok(
      updateRule.includes("request.resource.data.get('customRoleId', null) == resource.data.get('customRoleId', null)"),
      `${col.name} update must freeze customRoleId`
    );
    assert.ok(
      updateRule.includes("request.resource.data.get('customRoleName', null) == resource.data.get('customRoleName', null)"),
      `${col.name} update must freeze customRoleName`
    );
  }
});

test('Firestore Rules: isOwnerUnchanged() helper exists and pins ownerUid on update', () => {
  const fnMatch = rulesContent.match(/function\s+isOwnerUnchanged\(\)\s*\{([\s\S]*?)\n\s*\}/);
  assert.ok(fnMatch, 'isOwnerUnchanged() helper must exist in firestore.rules');
  const body = fnMatch[1];

  assert.ok(body.includes('isSuperAdmin()'), 'isOwnerUnchanged() must preserve isSuperAdmin() bypass');
  assert.ok(
    body.includes("request.resource.data.get('ownerUid', '') == resource.data.get('ownerUid', '')"),
    'isOwnerUnchanged() must compare request.resource.data ownerUid to resource.data ownerUid'
  );
});

test('Firestore Rules: /tasks, /watchlists, /match_logs, /project_evidence, and /property_attachments split update/delete and pin ownerUid on update', () => {
  const collections = [
    { name: '/tasks/{taskId}', pattern: /match\s+\/tasks\/\{taskId\}\s*\{([\s\S]*?)\n\s*\}/, superAdmin: false, allowDelete: 'isDocOwner()' },
    { name: '/watchlists/{watchlistId}', pattern: /match\s+\/watchlists\/\{watchlistId\}\s*\{([\s\S]*?)\n\s*\}/, superAdmin: false, allowDelete: 'isDocOwner()' },
    { name: '/match_logs/{logId}', pattern: /match\s+\/match_logs\/\{logId\}\s*\{([\s\S]*?)\n\s*\}/, superAdmin: false, allowDelete: 'false' },
    { name: '/project_evidence/{evidenceId}', pattern: /match\s+\/project_evidence\/\{evidenceId\}\s*\{([\s\S]*?)\n\s*\}/, superAdmin: true, allowDelete: 'isDocOwner() || isSuperAdmin()' },
    { name: '/property_attachments/{attachmentId}', pattern: /match\s+\/property_attachments\/\{attachmentId\}\s*\{([\s\S]*?)\n\s*\}/, superAdmin: true, allowDelete: 'isDocOwner() || isSuperAdmin()' },
  ];

  for (const col of collections) {
    const match = rulesContent.match(col.pattern);
    assert.ok(match, `match ${col.name} rule block must exist in firestore.rules`);
    const body = match[1];

    assert.ok(!body.includes('allow read, write:'), `${col.name} must not combine read and write`);
    assert.ok(!body.includes('allow update, delete:'), `${col.name} must split update and delete into separate rules`);

    const updateRule = body.match(/allow update:[^;]+;/)?.[0];
    assert.ok(updateRule, `${col.name} must define an explicit allow update rule`);
    assert.ok(updateRule.includes('isDocOwner()'), `${col.name} update must require isDocOwner()`);
    assert.ok(updateRule.includes('isRequestOwnerMatch()'), `${col.name} update must enforce isRequestOwnerMatch()`);
    assert.ok(updateRule.includes('isOwnerUnchanged()'), `${col.name} update must enforce isOwnerUnchanged()`);
    if (col.superAdmin) {
      assert.ok(updateRule.includes('isSuperAdmin()'), `${col.name} update must preserve isSuperAdmin() bypass`);
    }

    const deleteRule = body.match(/allow delete:[^;]+;/)?.[0];
    assert.ok(deleteRule, `${col.name} must define an explicit allow delete rule`);
    assert.ok(deleteRule.includes(col.allowDelete), `${col.name} delete must enforce ${col.allowDelete}`);
    assert.ok(!deleteRule.includes('request.resource'), `${col.name} delete must never reference request.resource`);
    assert.ok(!deleteRule.includes('isRequestOwnerMatch()'), `${col.name} delete must not call isRequestOwnerMatch()`);
    assert.ok(!deleteRule.includes('isOwnerUnchanged()'), `${col.name} delete must not call isOwnerUnchanged()`);
  }
});

test('Firestore Rules: /site_assemblies/{assemblyId} enforces tenant isolation and owner/admin write guards matching saved_projects', () => {
  const match = rulesContent.match(/match\s+\/site_assemblies\/\{assemblyId\}\s*\{([\s\S]*?)\n\s*\}/);
  assert.ok(match, 'match /site_assemblies/{assemblyId} rule block must exist in firestore.rules');
  const body = match[1];

  assert.match(body, /allow read:\s*if\s+isDocTenantMember\(\);/, '/site_assemblies read must enforce isDocTenantMember()');
  assert.match(
    body,
    /allow create:\s*if\s+isRequestOwnerMatch\(\)\s*&&\s*isRequestTenantMatch\(\);/,
    '/site_assemblies create must enforce isRequestOwnerMatch() && isRequestTenantMatch()',
  );

  const updateRule = body.match(/allow update:[^;]+;/)?.[0];
  assert.ok(updateRule, '/site_assemblies must define an explicit allow update rule');
  assert.ok(updateRule.includes('isDocTenantMember()'), '/site_assemblies update must require isDocTenantMember()');
  assert.ok(updateRule.includes('isRequestTenantMatch()'), '/site_assemblies update must enforce isRequestTenantMatch()');
  assert.ok(updateRule.includes('isTenantUnchanged()'), '/site_assemblies update must enforce isTenantUnchanged()');
  assert.ok(
    updateRule.includes("isDocOwner() || isTenantAdmin(resource.data.get('tenantId', ''))"),
    '/site_assemblies update must restrict writes to owner or tenant_admin',
  );

  const deleteRule = body.match(/allow delete:[^;]+;/)?.[0];
  assert.ok(deleteRule, '/site_assemblies must define an explicit allow delete rule');
  assert.ok(deleteRule.includes('isDocTenantMember()'), '/site_assemblies delete must require isDocTenantMember()');
  assert.ok(
    deleteRule.includes("isDocOwner() || isTenantAdmin(resource.data.get('tenantId', ''))"),
    '/site_assemblies delete must restrict deletes to owner or tenant_admin',
  );
  assert.ok(!deleteRule.includes('request.resource'), '/site_assemblies delete must never reference request.resource');
});

test('Firestore Rules: /site_assemblies/{assemblyId}/payload/{docId} enforces tenant isolation and owner/admin write guards', () => {
  const siteAssembliesBlock = rulesContent.match(
    /match\s+\/site_assemblies\/\{assemblyId\}\s*\{([\s\S]*?)\n\s{4}\}/,
  );
  assert.ok(siteAssembliesBlock, 'match /site_assemblies/{assemblyId} block must exist');

  const payloadMatch = siteAssembliesBlock[1].match(/match\s+\/payload\/\{docId\}\s*\{([\s\S]*?)\n\s{6}\}/);
  assert.ok(payloadMatch, 'nested match /payload/{docId} rule block must exist inside /site_assemblies/{assemblyId}');
  const body = payloadMatch[1];

  assert.match(
    body,
    /allow read:\s*if\s+isDocTenantMember\(\);/,
    '/site_assemblies/payload read must enforce isDocTenantMember()',
  );

  const createRule = body.match(/allow create:[^;]+;/)?.[0];
  assert.ok(createRule, '/site_assemblies/payload must define an explicit allow create rule');
  assert.ok(createRule.includes('isRequestTenantMatch()'), '/site_assemblies/payload create must enforce isRequestTenantMatch()');
  assert.ok(
    createRule.includes('isRequestOwnerMatch()') && createRule.includes('isTenantAdmin('),
    '/site_assemblies/payload create must restrict writes to owner or tenant_admin',
  );
  assert.ok(
    createRule.includes('getAfter(/databases/$(database)/documents/site_assemblies/$(assemblyId))'),
    '/site_assemblies/payload create must verify parent assembly tenant match via getAfter',
  );

  const updateRule = body.match(/allow update:[^;]+;/)?.[0];
  assert.ok(updateRule, '/site_assemblies/payload must define an explicit allow update rule');
  assert.ok(updateRule.includes('isDocTenantMember()'), '/site_assemblies/payload update must require isDocTenantMember()');
  assert.ok(updateRule.includes('isRequestTenantMatch()'), '/site_assemblies/payload update must enforce isRequestTenantMatch()');
  assert.ok(updateRule.includes('isTenantUnchanged()'), '/site_assemblies/payload update must enforce isTenantUnchanged()');
  assert.ok(
    updateRule.includes("isDocOwner() || isTenantAdmin(resource.data.get('tenantId', ''))"),
    '/site_assemblies/payload update must restrict writes to owner or tenant_admin',
  );

  const deleteRule = body.match(/allow delete:[^;]+;/)?.[0];
  assert.ok(deleteRule, '/site_assemblies/payload must define an explicit allow delete rule');
  assert.ok(deleteRule.includes('isDocTenantMember()'), '/site_assemblies/payload delete must require isDocTenantMember()');
  assert.ok(
    deleteRule.includes("isDocOwner() || isTenantAdmin(resource.data.get('tenantId', ''))"),
    '/site_assemblies/payload delete must restrict deletes to owner or tenant_admin',
  );
  assert.ok(!deleteRule.includes('request.resource'), '/site_assemblies/payload delete must never reference request.resource');
});

test('Firestore Rules: /watchlist_monitor_snapshots/{snapshotId} denies client writes and restricts reads to owner or super_admin', () => {
  const snapMatch = rulesContent.match(
    /match\s+\/watchlist_monitor_snapshots\/\{snapshotId\}\s*\{([\s\S]*?)\n\s*\}/
  );
  assert.ok(snapMatch, 'match /watchlist_monitor_snapshots/{snapshotId} rule block must exist in firestore.rules');
  const body = snapMatch[1];

  assert.ok(
    body.includes('allow read: if isDocOwner() || isSuperAdmin();'),
    'watchlist_monitor_snapshots must restrict reads to isDocOwner() || isSuperAdmin()'
  );
  assert.ok(
    body.includes('allow write: if false;'),
    'watchlist_monitor_snapshots must deny all client writes (server Admin SDK only)'
  );
});

test('Firestore Rules: /watchlist_monitor_state/{watchlistId} allows owner/super_admin read and denies all client writes', () => {
  const stateMatch = rulesContent.match(/match\s+\/watchlist_monitor_state\/\{watchlistId\}\s*\{([\s\S]*?)\}/);
  assert.ok(stateMatch, 'match /watchlist_monitor_state/{watchlistId} rule block must exist in firestore.rules');
  const body = stateMatch[1];

  assert.match(
    body,
    /allow read:\s*if\s+isDocOwner\(\)\s*\|\|\s*isSuperAdmin\(\);/,
    '/watchlist_monitor_state/{watchlistId} must restrict read to isDocOwner() || isSuperAdmin()'
  );
  assert.match(
    body,
    /allow write:\s*if\s+false;/,
    '/watchlist_monitor_state/{watchlistId} must deny all client writes'
  );
});
