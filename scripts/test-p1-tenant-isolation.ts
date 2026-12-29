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
    // Only assert tenant match on tenant-scoped collections (not watchlists/tasks)
    if (readScoped) {
      assertContains(
        `${coll.name}: create requires request tenant match`,
        ruleBlock,
        'isRequestTenantMatch()'
      );
    }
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
  { method: 'post', path: '/api/process-geojson' },
  { method: 'get', path: '/api/tiles/:layerId/:z/:x/:y.pbf' },
];

for (const ep of tenantRoutes) {
  test(`P1-server: ${ep.method.toUpperCase()} ${ep.path} has requireAuth()`, () => {
    const escapedPath = ep.path
      .replace(/\./g, '\\.')
      .replace(/\//g, '\\/')
      .replace(/:[a-zA-Z0-9_]+/g, ':[a-zA-Z0-9_]+');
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

test('P1-server: imported layer routes validate single-segment layerId and fail closed on tenant checks', () => {
  const processStart = serverContent.indexOf("app.post('/api/process-geojson'");
  assert.ok(processStart !== -1, 'POST /api/process-geojson must exist in server.ts');
  const processBlock = serverContent.slice(processStart, processStart + 2500);
  assertContains('POST /api/process-geojson validates layerId', processBlock, 'isValidLayerId(layerId)');
  assertContains('POST /api/process-geojson checks layerSnap.exists', processBlock, 'if (!layerSnap.exists)');
  assertContains('POST /api/process-geojson uses fail-closed authorization', processBlock, 'isAuthorizedForImportedLayer(');
  assertNotContains('POST /api/process-geojson has no fail-open tenant check', processBlock, 'layerData?.tenantId && layerData.tenantId !==');

  const tilesStart = serverContent.indexOf("app.get('/api/tiles/:layerId/:z/:x/:y.pbf'");
  assert.ok(tilesStart !== -1, 'GET /api/tiles/:layerId/:z/:x/:y.pbf must exist in server.ts');
  const tilesBlock = serverContent.slice(tilesStart, tilesStart + 3200);
  assertContains('GET /api/tiles/:layerId validates layerId', tilesBlock, 'isValidLayerId(layerId)');
  assertContains('GET /api/tiles/:layerId uses fail-closed authorization', tilesBlock, 'isAuthorizedForImportedLayer(');
  assertNotContains('GET /api/tiles/:layerId has no fail-open tenant check', tilesBlock, 'data?.tenantId && data.tenantId !==');
});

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
