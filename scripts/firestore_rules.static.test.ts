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
 *   - 2026-12-25: Updated static contract assertions to enforce
 *     isTenantUnchanged() and isRequestTenantMatch() on allow update across all
 *     twenty tenant-scoped collections (including /deals, /erfs,
 *     /source_catalog, /import_jobs, /import_jobs/{jobId}/rows, /property_notes,
 *     /field_observations, /property_leads, /propertyEnrichment, and /placeCache)
 *     and restored the assertions for the other ten collections.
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

test('Firestore Rules: /erfs, /source_catalog, /propertyEnrichment, and /placeCache split create/update and enforce isDocTenantMember() && isRequestTenantMatch() && isTenantUnchanged() on update', () => {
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
      /allow update:\s*if\s+isDocTenantMember\(\)\s*&&\s*isRequestTenantMatch\(\)\s*&&\s*isTenantUnchanged\(\);/,
      `${col.name} update must enforce isDocTenantMember() && isRequestTenantMatch() && isTenantUnchanged()`
    );
    assert.ok(
      !body.includes('isRequestOwnerMatch()'),
      `${col.name} must not use unscoped isRequestOwnerMatch()`
    );
  }
});

test('Firestore Rules: /property_notes, /field_observations, and /property_leads remove unscoped owner fallbacks and enforce tenant checks + immutability on create/read/update', () => {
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
      /allow update:\s*if\s+isDocTenantMember\(\)\s*&&\s*isRequestTenantMatch\(\)\s*&&\s*isTenantUnchanged\(\)/,
      `${col.name} update must enforce isDocTenantMember() && isRequestTenantMatch() && isTenantUnchanged()`
    );
    assert.ok(
      !body.includes('isRequestOwnerMatch()'),
      `${col.name} must not fall back to unscoped isRequestOwnerMatch()`
    );
  }
});

test('Firestore Rules: /import_jobs and /import_jobs/{jobId}/rows enforce tenant-scoped isolation and tenant immutability matching imported_geojson', () => {
  const blockMatch = rulesContent.match(
    /match\s+\/import_jobs\/\{jobId\}\s*\{([\s\S]*?)match\s+\/rows\/\{chunkId\}\s*\{([\s\S]*?)\}\s*\}/,
  );
  assert.ok(blockMatch, 'match /import_jobs/{jobId} with nested match /rows/{chunkId} must exist in firestore.rules');
  const parentBody = blockMatch[1];
  const rowsBody = blockMatch[2];

  assert.match(parentBody, /allow read:\s*if\s+isDocTenantMember\(\);/);
  assert.match(parentBody, /allow create:\s*if\s+isRequestTenantMatch\(\);/);
  const parentUpdate = parentBody.match(/allow update:\s*if\s+[^;]+;/);
  assert.ok(parentUpdate, '/import_jobs/{jobId} must define allow update');
  assert.ok(
    parentUpdate[0].includes('isDocTenantMember()'),
    '/import_jobs/{jobId} update must enforce isDocTenantMember()'
  );
  assert.ok(
    parentUpdate[0].includes('isRequestTenantMatch()'),
    '/import_jobs/{jobId} update must enforce isRequestTenantMatch()'
  );
  assert.ok(
    parentUpdate[0].includes('isTenantUnchanged()'),
    '/import_jobs/{jobId} update must enforce isTenantUnchanged()'
  );
  assert.match(parentBody, /allow delete:\s*if\s+isDocTenantMember\(\)/);

  assert.match(rowsBody, /allow read:\s*if\s+isDocTenantMember\(\);/);
  assert.match(rowsBody, /allow create:\s*if\s+isRequestTenantMatch\(\);/);
  assert.ok(
    !rowsBody.includes('allow update, delete:'),
    '/import_jobs/{jobId}/rows/{chunkId} must split update and delete into separate rules'
  );
  const rowsUpdate = rowsBody.match(/allow update:\s*if\s+[^;]+;/);
  assert.ok(rowsUpdate, '/import_jobs/{jobId}/rows/{chunkId} must define allow update');
  assert.ok(
    rowsUpdate[0].includes('isDocTenantMember()'),
    '/import_jobs/{jobId}/rows/{chunkId} update must enforce isDocTenantMember()'
  );
  assert.ok(
    rowsUpdate[0].includes('isRequestTenantMatch()'),
    '/import_jobs/{jobId}/rows/{chunkId} update must enforce isRequestTenantMatch()'
  );
  assert.ok(
    rowsUpdate[0].includes('isTenantUnchanged()'),
    '/import_jobs/{jobId}/rows/{chunkId} update must enforce isTenantUnchanged()'
  );
  assert.ok(
    rowsUpdate[0].includes("isTenantAdmin(resource.data.get('tenantId', ''))"),
    '/import_jobs/{jobId}/rows/{chunkId} update must enforce isTenantAdmin on stored tenantId'
  );
  const rowsDelete = rowsBody.match(/allow delete:\s*if\s+[^;]+;/);
  assert.ok(rowsDelete, '/import_jobs/{jobId}/rows/{chunkId} must define allow delete');
  assert.ok(
    !rowsDelete[0].includes('request.resource') &&
    !rowsDelete[0].includes('isRequestTenantMatch') &&
    !rowsDelete[0].includes('isTenantUnchanged'),
    '/import_jobs/{jobId}/rows/{chunkId} delete must not reference request.resource'
  );
});

test('Firestore Rules: /deals/{dealId} update enforces isRequestTenantMatch() and isTenantUnchanged()', () => {
  const dealsMatch = rulesContent.match(/match\s+\/deals\/\{dealId\}\s*\{([\s\S]*?)\n\s*\}/);
  assert.ok(dealsMatch, 'match /deals/{dealId} rule block must exist in firestore.rules');
  const updateLine = dealsMatch[1].match(/allow update:\s*if\s+[^;]+;/);
  assert.ok(updateLine, '/deals/{dealId} must define allow update');
  assert.ok(
    updateLine[0].includes('isRequestTenantMatch()'),
    '/deals/{dealId} update must enforce isRequestTenantMatch()'
  );
  assert.ok(
    updateLine[0].includes('isTenantUnchanged()'),
    '/deals/{dealId} update must enforce isTenantUnchanged()'
  );
});

test('Firestore Rules: isTenantUnchanged() helper enforces tenantId immutability for non-super-admins', () => {
  const helperMatch = rulesContent.match(/function\s+isTenantUnchanged\(\)\s*\{([\s\S]*?)\n\s*\}/);
  assert.ok(helperMatch, 'isTenantUnchanged() helper must exist in firestore.rules');
  const body = helperMatch[1];

  assert.ok(
    body.includes("request.resource.data.get('tenantId', '') == resource.data.get('tenantId', '')"),
    'isTenantUnchanged() must compare incoming and stored tenantId values'
  );
  assert.ok(
    body.includes('isSuperAdmin()'),
    'isTenantUnchanged() must preserve isSuperAdmin() cross-tenant maintenance access'
  );
});

test('Firestore Rules: saved_projects, drawings, annotations, saved_views, bookmarks, imported_geojson, jobs, and participatory_submissions enforce isRequestTenantMatch() and isTenantUnchanged() on update', () => {
  const docMemberCollections = [
    { name: '/saved_projects/{projectId}', pattern: /match\s+\/saved_projects\/\{projectId\}\s*\{([\s\S]*?)\n\s*\}/ },
    { name: '/drawings/{drawingId}', pattern: /match\s+\/drawings\/\{drawingId\}\s*\{([\s\S]*?)\n\s*\}/ },
    { name: '/annotations/{annotationId}', pattern: /match\s+\/annotations\/\{annotationId\}\s*\{([\s\S]*?)\n\s*\}/ },
    { name: '/saved_views/{viewId}', pattern: /match\s+\/saved_views\/\{viewId\}\s*\{([\s\S]*?)\n\s*\}/ },
    { name: '/bookmarks/{bookmarkId}', pattern: /match\s+\/bookmarks\/\{bookmarkId\}\s*\{([\s\S]*?)\n\s*\}/ },
    { name: '/imported_geojson/{layerId}', pattern: /match\s+\/imported_geojson\/\{layerId\}\s*\{([\s\S]*?)\n\s*match\s+\/features\/\{featureId\}/ },
    { name: '/jobs/{jobId}', pattern: /match\s+\/jobs\/\{jobId\}\s*\{([\s\S]*?)\n\s*\}/ },
  ];

  for (const col of docMemberCollections) {
    const match = rulesContent.match(col.pattern);
    assert.ok(match, `match ${col.name} rule block must exist in firestore.rules`);
    const body = match[1];
    const updateLine = body.match(/allow update:\s*if\s+[^;]+;/);
    assert.ok(updateLine, `${col.name} must define an allow update rule`);
    assert.ok(
      updateLine[0].includes('isDocTenantMember()'),
      `${col.name} update must enforce isDocTenantMember()`
    );
    assert.ok(
      updateLine[0].includes('isRequestTenantMatch()'),
      `${col.name} update must enforce isRequestTenantMatch()`
    );
    assert.ok(
      updateLine[0].includes('isTenantUnchanged()'),
      `${col.name} update must enforce isTenantUnchanged()`
    );
  }

  const subMatch = rulesContent.match(/match\s+\/participatory_submissions\/\{submissionId\}\s*\{([\s\S]*?)\n\s*\}/);
  assert.ok(subMatch, 'match /participatory_submissions/{submissionId} rule block must exist in firestore.rules');
  const subUpdate = subMatch[1].match(/allow update:\s*if\s+[^;]+;/);
  assert.ok(subUpdate, '/participatory_submissions/{submissionId} must define an allow update rule');
  assert.ok(
    subUpdate[0].includes("isTenantAdmin(resource.data.get('tenantId', ''))"),
    '/participatory_submissions/{submissionId} update must check isTenantAdmin on stored tenantId'
  );
  assert.ok(
    subUpdate[0].includes('isRequestTenantMatch()'),
    '/participatory_submissions/{submissionId} update must enforce isRequestTenantMatch()'
  );
  assert.ok(
    subUpdate[0].includes('isTenantUnchanged()'),
    '/participatory_submissions/{submissionId} update must enforce isTenantUnchanged()'
  );
  assert.ok(
    subUpdate[0].includes('isSuperAdmin()'),
    '/participatory_submissions/{submissionId} update must preserve isSuperAdmin()'
  );
});

test('Firestore Rules: /imported_geojson/{layerId}/features/{featureId} splits update and delete and enforces tenant validation on update only', () => {
  const featuresMatch = rulesContent.match(/match\s+\/features\/\{featureId\}\s*\{([\s\S]*?)\n\s*\}/);
  assert.ok(featuresMatch, 'match /features/{featureId} rule block must exist under imported_geojson');
  const body = featuresMatch[1];

  assert.ok(
    !body.includes('allow update, delete:'),
    '/imported_geojson/{layerId}/features/{featureId} must split update and delete into separate rules'
  );

  const updateLine = body.match(/allow update:\s*if\s+[^;]+;/);
  assert.ok(updateLine, '/imported_geojson/{layerId}/features/{featureId} must define allow update');
  assert.ok(
    updateLine[0].includes('isDocTenantMember()'),
    'features update must enforce isDocTenantMember()'
  );
  assert.ok(
    updateLine[0].includes('isRequestTenantMatch()'),
    'features update must enforce isRequestTenantMatch()'
  );
  assert.ok(
    updateLine[0].includes('isTenantUnchanged()'),
    'features update must enforce isTenantUnchanged()'
  );
  assert.ok(
    updateLine[0].includes("isTenantAdmin(resource.data.get('tenantId', ''))"),
    'features update must enforce isTenantAdmin on stored tenantId'
  );

  const deleteLine = body.match(/allow delete:\s*if\s+[^;]+;/);
  assert.ok(deleteLine, '/imported_geojson/{layerId}/features/{featureId} must define allow delete');
  assert.ok(
    !deleteLine[0].includes('request.resource') && !deleteLine[0].includes('isRequestTenantMatch') && !deleteLine[0].includes('isTenantUnchanged'),
    'features delete must not reference request.resource'
  );
});

test('Firestore Rules: /gis_reports/{reportId} update enforces isRequestTenantMatch(), isTenantUnchanged(), and solo-owner empty/null request tenantId', () => {
  const gisMatch = rulesContent.match(/match\s+\/gis_reports\/\{reportId\}\s*\{([\s\S]*?)\n\s*\}/);
  assert.ok(gisMatch, 'match /gis_reports/{reportId} rule block must exist in firestore.rules');
  const updateBlock = gisMatch[1].match(/allow update:\s*if\s+[\s\S]*?;/);
  assert.ok(updateBlock, '/gis_reports/{reportId} must define allow update');
  const updateRule = updateBlock[0];

  assert.ok(
    updateRule.includes('isDocTenantMember() && isRequestTenantMatch() && isTenantUnchanged()'),
    '/gis_reports/{reportId} tenant-scoped update must enforce isDocTenantMember() && isRequestTenantMatch() && isTenantUnchanged()'
  );
  assert.ok(
    updateRule.includes("request.resource.data.get('tenantId', '') == ''") &&
    updateRule.includes("request.resource.data.get('tenantId', null) == null"),
    '/gis_reports/{reportId} solo-owner update must require incoming tenantId to remain empty or null'
  );
  assert.ok(
    updateRule.includes('isSuperAdmin()'),
    '/gis_reports/{reportId} update must preserve isSuperAdmin() access'
  );
});

