/**
 * ============================================================
 * FILE: scripts/test-p1-tenant-isolation.ts
 * PURPOSE:
 *   Static contract verification for P1 cross-tenant isolation on
 *   drawings, annotations, bookmarks, watchlists, saved maps, and tasks.
 *   Validates:
 *   - Firestore rules enforce tenant scoping on each collection
 *   - server.ts route registrations require requireAuth() for
 *     tenant-owned endpoints
 *   - Provenance fields exist on each schema interface
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const rules = fs.readFileSync(rulesPath, 'utf8');

const serverPath = path.resolve(process.cwd(), 'server.ts');
const serverContent = fs.readFileSync(serverPath, 'utf8');

const hooksDir = path.resolve(process.cwd(), 'src/hooks');

function readHook(name: string): string {
  return fs.readFileSync(path.join(hooksDir, name), 'utf8');
}

function assertContains(label: string, haystack: string, needle: string) {
  assert.ok(
    haystack.includes(needle),
    `${label}: expected to find "${needle}"`
  );
}

function assertNotContains(label: string, haystack: string, needle: string) {
  assert.ok(
    !haystack.includes(needle),
    `${label}: expected NOT to find "${needle}"`
  );
}

// ---------------------------------------------------------------------------
// Firestore rules: tenant scoping on each P1 collection
// ---------------------------------------------------------------------------

const collections = [
  { name: 'drawings', path: '/drawings/{drawingId}' },
  { name: 'annotations', path: '/annotations/{annotationId}' },
  { name: 'saved_views', path: '/saved_views/{viewId}' },
  { name: 'bookmarks', path: '/bookmarks/{bookmarkId}' },
  { name: 'watchlists', path: '/watchlists/{watchlistId}' },
  { name: 'tasks', path: '/tasks/{taskId}' },
];

for (const coll of collections) {
  test(`P1-Firestore: ${coll.name} rules require tenant scoping`, () => {
    const idx = rules.indexOf(coll.path);
    assert.ok(idx !== -1, `${coll.name}: rule block not found for ${coll.path}`);
    const block = rules.slice(idx, idx + 600);
    const endIdx = block.indexOf('    }');
    const ruleBlock = block.slice(0, endIdx + 4);

    // Read must be scoped: either tenant-member (tenant collections) or owner (user-scoped collections)
    const readScoped = ruleBlock.includes('isDocTenantMember()');
    const ownerScoped = ruleBlock.includes('isDocOwner()');
    assert.ok(
      readScoped || ownerScoped,
      `${coll.name}: read must be scoped by isDocTenantMember() or isDocOwner()`
    );
    const needle = readScoped ? 'isDocTenantMember()' : 'isDocOwner()';
    assertContains(
      `${coll.name}: read is access-controlled`,
      ruleBlock,
      needle
    );

    // Create must require owner match; tenant-scoped collections also require tenant match
    const createHasOwner = ruleBlock.includes('isRequestOwnerMatch()');
    const createHasTenant = ruleBlock.includes('isRequestTenantMatch()');
    assert.ok(
      createHasOwner,
      `${coll.name}: create must require isRequestOwnerMatch()`
    );
    assertContains(
      `${coll.name}: create requires owner match`,
      ruleBlock,
      'isRequestOwnerMatch()'
    );
    // Only assert tenant match and update immutability on tenant-scoped collections (not watchlists/tasks)
    if (readScoped) {
      assertContains(
        `${coll.name}: create requires request tenant match`,
        ruleBlock,
        'isRequestTenantMatch()'
      );
      const updateMatch = ruleBlock.match(/allow update:[\s\S]*?;/);
      assert.ok(updateMatch, `${coll.name}: must define an allow update rule`);
      const updateRule = updateMatch[0];
      assert.ok(
        updateRule.includes('isValidTenantUpdate()') ||
          updateRule.includes('isValidTenantAdminUpdate()') ||
          updateRule.includes('isTenantUnchanged()'),
        `${coll.name}: allow update must enforce isValidTenantUpdate() or isTenantUnchanged()`
      );
    }
  });
}

const tenantUpdateHardenedCollections = [
  { name: 'deals', path: '/deals/{dealId}' },
  { name: 'erfs', path: '/erfs/{erfId}' },
  { name: 'source_catalog', path: '/source_catalog/{sourceId}' },
  { name: 'property_notes', path: '/property_notes/{noteId}' },
  { name: 'field_observations', path: '/field_observations/{obsId}' },
  { name: 'property_leads', path: '/property_leads/{leadId}' },
  { name: 'propertyEnrichment', path: '/propertyEnrichment/{docId}' },
  { name: 'placeCache', path: '/placeCache/{docId}' },
];

for (const coll of tenantUpdateHardenedCollections) {
  test(`P1-Firestore: ${coll.name} allow update enforces tenant immutability`, () => {
    const idx = rules.indexOf(`match ${coll.path}`);
    assert.ok(idx !== -1, `${coll.name}: rule block not found for match ${coll.path}`);
    const block = rules.slice(idx, idx + 800);
    const endIdx = block.indexOf('    }');
    const ruleBlock = block.slice(0, endIdx + 4);
    const updateMatch = ruleBlock.match(/allow update:[\s\S]*?;/);
    assert.ok(updateMatch, `${coll.name}: must define an allow update rule`);
    const updateRule = updateMatch[0];
    assert.ok(
      updateRule.includes('isValidTenantUpdate()') ||
        updateRule.includes('isValidTenantAdminUpdate()') ||
        updateRule.includes('isTenantUnchanged()'),
      `${coll.name}: allow update must enforce isValidTenantUpdate() or isTenantUnchanged()`
    );
  });
}

// ---------------------------------------------------------------------------
// server.ts: requireAuth() on tenant-owned routes
// ---------------------------------------------------------------------------

const tenantRoutes = [
  { method: 'get', path: '/api/parcels/detail/:identifier' },
  { method: 'get', path: '/api/planning/heritage/:parcelId' },
  { method: 'get', path: '/api/planning/heritage' },
  { method: 'post', path: '/api/spatial/parcels/:sg26/environmental-hazard' },
  { method: 'get', path: '/api/spatial/parcels/:sg26/environmental-hazard' },
  { method: 'get', path: '/api/planning/accessibility/:id' },
  { method: 'get', path: '/api/planning/resilience/:id' },
  { method: 'post', path: '/api/planning/parcel/:id/pre-screen' },
  { method: 'get', path: '/api/planning/parcel/:id/potential' },
  { method: 'get', path: '/api/parcels/:parcelId/sectional-scheme' },
];

for (const ep of tenantRoutes) {
  test(`P1-server: ${ep.method.toUpperCase()} ${ep.path} has requireAuth()`, () => {
    const escapedPath = ep.path.replace(/\//g, '\\/').replace(/:[a-zA-Z0-9_]+/g, ':[a-zA-Z0-9_]+');
    const regex = new RegExp(`app\\.${ep.method}\\(\\s*['"]${escapedPath}['"]([\\s\\S]*?)(?:=>|function)`);
    const match = regex.exec(serverContent);
    assert.ok(match, `${ep.path}: route must exist in server.ts`);
    const middlewareChain = match[1];
    assert.ok(
      middlewareChain.includes('requireAuth(') || middlewareChain.includes('adminRequireRole('),
      `${ep.path}: must have requireAuth() or adminRequireRole() guard`
    );
  });
}

// ---------------------------------------------------------------------------
// Hook schemas: provenance fields on each interface
// ---------------------------------------------------------------------------

const hookProvenance = [
  { file: 'useDrawings.ts', interface: 'Drawing', field: 'provenance?' },
  { file: 'useAnnotations.ts', interface: 'Annotation', field: 'provenance?' },
  { file: 'useBookmarks.ts', interface: 'Bookmark', field: 'provenance?' },
  { file: 'useSavedMaps.ts', interface: 'SavedMap', field: 'provenance?' },
  { file: 'useTasks.ts', interface: 'Task', field: 'provenance?' },
];

for (const hp of hookProvenance) {
  test(`P1-schema: ${hp.file} ${hp.interface} has provenance field`, () => {
    const content = readHook(hp.file);
    // Search for "export interface X " (with trailing space) to avoid matching
    // "export interface XxxStyle" as a substring prefix.
    const idx = content.indexOf(`export interface ${hp.interface} `);
    assert.ok(idx !== -1, `${hp.file}: interface ${hp.interface} not found`);
    // Read the entire interface block (up to the matching closing brace at top level)
    const rest = content.slice(idx);
    let braceDepth = 0;
    let interfaceEnd = -1;
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === '{') braceDepth++;
      else if (rest[i] === '}') {
        braceDepth--;
        if (braceDepth === 0) {
          interfaceEnd = i;
          break;
        }
      }
    }
    assert.ok(interfaceEnd !== -1, `${hp.file}: could not find end of ${hp.interface}`);
    const interfaceBlock = rest.slice(0, interfaceEnd + 1);
    assertContains(
      `${hp.file}: ${hp.interface} has provenance field`,
      interfaceBlock,
      hp.field
    );
    assertContains(
      `${hp.file}: ${hp.interface} provenance has source`,
      interfaceBlock,
      'source?: string'
    );
    assertContains(
      `${hp.file}: ${hp.interface} provenance has crs`,
      interfaceBlock,
      'crs?: string'
    );
    assertContains(
      `${hp.file}: ${hp.interface} provenance has confidence`,
      interfaceBlock,
      'confidence?: number'
    );
    assertContains(
      `${hp.file}: ${hp.interface} provenance has limitation`,
      interfaceBlock,
      'limitation?: string'
    );
  });
}

console.log('\nP1 Tenant Isolation Suite: All static contract tests defined.');
