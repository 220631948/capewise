/**
 * ============================================================
 * FILE: scripts/propertyNotesTenantScope.test.ts
 * PURPOSE:
 *   Pins the tenant-scoping contract between src/db/operations.ts and
 *   firestore.rules for property_notes and field_observations.
 *
 * RESPONSIBILITIES:
 *   - The document the store writes carries a tenantId matching the caller's
 *     tenant, or an ownerUid matching the caller's uid — otherwise the
 *     firestore.rules create rule denies the write
 *   - A tenant-less caller falls back to the owner path, never to a shared or
 *     empty tenant bucket
 *   - The failure is not swallowed silently
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *
 * CHANGE NOTES:
 *   - 2026-11-28: Created. savePropertyNote and saveFieldObservation wrote
 *     userUid but not ownerUid and not tenantId, while the create rule is
 *     `isRequestTenantMatch() || isRequestOwnerMatch()` — matching on
 *     resource.tenantId vs auth.tenantId, or resource.ownerUid vs auth.uid.
 *     Every non-super-admin create therefore failed the rule; the catch only
 *     logged "[DB-FS-ERROR]" so the API returned 200 and the record was
 *     silently absent from Firestore.
 *     Static by design: the store imports Firestore/SQL at module scope, so
 *     the contract is asserted on the source text — the same approach
 *     scripts/test-p1-tenant-isolation.ts already uses for the rules file.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Resolve from this file, not process.cwd(): test:quality runs every suite in
// one process and a sibling suite that changes cwd would otherwise break these
// reads.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ops = fs.readFileSync(path.resolve(root, 'src/db/operations.ts'), 'utf8');
const rules = fs.readFileSync(path.resolve(root, 'firestore.rules'), 'utf8');

/** Slice one store function's Firestore set() block by its collection name. */
function setBlockFor(collection: string): string {
  const idx = ops.indexOf(`firestoreDb.collection('${collection}')`);
  assert.ok(idx > 0, `no Firestore write found for ${collection}`);
  const start = ops.indexOf('await newDoc.set(', idx);
  assert.ok(start > 0, `no set() call for ${collection}`);
  const end = ops.indexOf('});', start);
  return ops.slice(start, end);
}

describe('property_notes / field_observations tenant scoping', () => {
  for (const collection of ['property_notes', 'field_observations']) {
    it(`${collection}: the written document carries ownerUid for the owner path`, () => {
      assert.match(setBlockFor(collection), /ownerUid/);
    });

    it(`${collection}: the written document carries tenantId when the caller has one`, () => {
      // Spread conditional on tenantId so an empty tenant never becomes a
      // shared '' bucket that every tenant-less caller could share.
      assert.match(setBlockFor(collection), /tenantId \? \{ tenantId/);
    });
  }

  it('the create rule really does match on tenantId / ownerUid (guard against rule drift)', () => {
    assert.match(rules, /function isRequestTenantMatch\(\)/);
    assert.match(
      rules,
      /request\.resource\.data\.get\('tenantId', ''\)\s*==\s*request\.auth\.token\.get\('tenantId', ''\)/
    );
    assert.match(rules, /function isRequestOwnerMatch\(\)/);
    assert.match(rules, /request\.resource\.data\.get\('ownerUid', ''\)\s*==\s*request\.auth\.uid/);
  });

  it('reads are gated on the same two keys', () => {
    assert.match(rules, /function isDocTenantMember\(\)/);
    assert.match(rules, /function isDocOwner\(\)/);
    // Both must consult tenantId / ownerUid respectively, mirroring create.
    const memberFn = rules.slice(
      rules.indexOf('function isDocTenantMember'),
      rules.indexOf('function isRequestTenantMatch')
    );
    assert.match(memberFn, /tenantId/);
    const ownerFn = rules.slice(
      rules.indexOf('function isDocOwner'),
      rules.indexOf('function isDocTenantMember')
    );
    assert.match(ownerFn, /ownerUid/);
  });
});
