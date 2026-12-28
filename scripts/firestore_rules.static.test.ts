/**
 * ============================================================
 * FILE: scripts/firestore_rules.static.test.ts
 * PURPOSE:
 *   Static contract verification test suite for Firestore Security Rules
 *   paths that the offline Firestore emulator cannot seed or address directly
 *   (reserved `__platform__` collection IDs and legacy 5-segment internal
 *   audit log paths). All seedable collections are verified at runtime via
 *   `npm run test:rules` (`scripts/qa/rules-emulator-harness.mjs`) in the
 *   blocking CI `rules-test` job.
 * RESPONSIBILITIES:
 *   - Assert `/__platform__/superadmin/auditLogs/{logId}` stays super_admin-read
 *     and denies client create/update/delete (unseedable in offline emulator)
 *   - Assert `/tenants/{tenantId}/system_internal/auditLogs/{logId}` denies
 *     client create/update/delete (odd-segment legacy path unseedable as a doc)
 * CHANGE NOTES:
 *   - 2026-12-28: Retired duplicated regex assertions now proven at runtime by
 *     `scripts/qa/rules-emulator-harness.mjs` in the blocking CI `rules-test`
 *     job; retained only static guards for paths the offline emulator cannot
 *     seed (`__platform__/superadmin/auditLogs` and `system_internal/auditLogs`).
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
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const rulesContent = fs.readFileSync(rulesPath, 'utf8');

test('Firestore Rules: Platform audit logs (__platform__) must be immutable and client-write denied', () => {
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

test('Firestore Rules: Internal tenant audit logs (system_internal/auditLogs) must be immutable and client-write denied', () => {
  const internalTenantLogsMatch = rulesContent.match(/match\s+\/system_internal\/auditLogs\/\{logId\}\s*\{([\s\S]*?)\}/);
  assert.ok(internalTenantLogsMatch, 'Internal tenant /system_internal/auditLogs/{logId} match block must exist in firestore.rules');
  const body = internalTenantLogsMatch[1];

  assert.ok(
    body.includes('isTenantAdmin(tenantId)') || body.includes('isSuperAdmin()'),
    'Internal tenant audit logs must restrict read to tenant_admin or super_admin'
  );
  assert.ok(
    body.includes('allow create: if false;'),
    'Internal tenant audit logs must deny client create'
  );
  assert.ok(
    body.includes('allow update, delete: if false;'),
    'Internal tenant audit logs must deny update and delete completely'
  );
});
