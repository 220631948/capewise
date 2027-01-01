/**
 * ============================================================
 * FILE: scripts/test-p0-security-fixes.ts
 * PURPOSE:
 *   Regression verification for P0 security fixes (R1-R12, 2026-11-06).
 *   Validates:
 *   R1: /api/tiles/properties/* requires requireAuth() + tenant filtering
 *   R2: /api/tiles/:layerId/* requires requireAuth() + tenant ownership check
 *   R3: resolvePlanningParcel has no silent fallback to CADASTRE_PARCELS_STORE[0]
 *   R4: Parcel lookup uses exact id/erfNumber match (no .endsWith suffix collision)
 *   R5: verifyOrProvisionUser has no generic stub fallback for arbitrary IDs
 *   R6: createCapewiseMcpServer accepts actorContext; SSE route passes resolved identity
 *   R7: resolvePlanningTenant dev header identity is ALLOW_DEV_HEADER_IDENTITY-gated
 *   R8: PermitWise dossier seal recomputes CoCT rates server-side via coctFY2025()
 *   R9: /api/property/enrichment/:propertyId requires explicit tenantId (no uid fallback)
 *   R10: /api/search tenant-scoped query failure does NOT fall back to all tenants
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const serverPath = path.resolve(process.cwd(), 'server.ts');
const serverContent = fs.readFileSync(serverPath, 'utf8');

const mcpPath = path.resolve(process.cwd(), 'src/mcp/capewiseMcpServer.ts');
const mcpContent = fs.readFileSync(mcpPath, 'utf8');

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
// R1: /api/tiles/properties/* requires requireAuth()
// ---------------------------------------------------------------------------
test('P0-R1: /api/tiles/properties/:z/:x/:y.pbf is guarded by requireAuth()', () => {
  assertContains(
    'P0-R1 tile properties auth',
    serverContent,
    "app.get('/api/tiles/properties/:z/:x/:y.pbf', requireAuth(),"
  );
});

test('P0-R1: tile properties response is Cache-Control private (tenant-scoped)', () => {
  assertContains(
    'P0-R1 tile properties cache private',
    serverContent,
    "res.setHeader('Cache-Control', 'private, max-age=300'); // tenant-scoped, not shared"
  );
});

test('P0-R1: tile properties filters features by caller tenant', () => {
  assertContains(
    'P0-R1 tile properties tenant filter',
    serverContent,
    'const allowedTenant = (docTenantId: string | undefined | null): boolean => {'
  );
  assertContains(
    'P0-R1 tile properties super_admin bypass',
    serverContent,
    'if (isSuper) return true; // super_admin sees all tenant data'
  );
  assertContains(
    'P0-R1 tile properties delegates to propertiesTileFallbackHandler',
    serverContent,
    'return propertiesTileFallbackHandler(req, res, next);'
  );
  const propertiesTileFallbackContent = fs.readFileSync(
    path.resolve(process.cwd(), 'src/server/routes/propertiesTileFallbackRoute.ts'),
    'utf8'
  );
  assertContains(
    'P0-R1 propertiesTileFallbackRoute delegates to propertyTileService',
    propertiesTileFallbackContent,
    'const pbfBuffer = await deps.propertyTileService.getTilePbf({'
  );
  assertContains(
    'P0-R1 propertiesTileFallbackRoute uses privilege-scoped cache key',
    propertiesTileFallbackContent,
    'const cacheKey = buildPropertiesTileCacheKey(isSuper, callerTenant);'
  );
  const propertyTileServiceContent = fs.readFileSync(
    path.resolve(process.cwd(), 'src/server/tiles/propertyTileService.ts'),
    'utf8'
  );
  assertContains(
    'P0-R1 propertyTileService uses privilege-scoped cache scope',
    propertyTileServiceContent,
    'return buildTileCacheScope(isSuper, callerTenant);'
  );
});

// ---------------------------------------------------------------------------
// R2: /api/tiles/:layerId/* requires requireAuth() + tenant ownership
// ---------------------------------------------------------------------------
test('P0-R2: /api/tiles/:layerId/:z/:x/:y.pbf is guarded by requireAuth()', () => {
  assertContains(
    'P0-R2 tile layerId auth',
    serverContent,
    "app.get('/api/tiles/:layerId/:z/:x/:y.pbf', requireAuth(),"
  );
});

test('P0-R2: tile layerId checks imported_geojson tenant ownership', () => {
  assertContains(
    'P0-R2 server delegates to importedLayerTileService',
    serverContent,
    'const result = await importedLayerTileService.getTilePbf({'
  );
  assertContains(
    'P0-R2 server returns 403 on forbidden result',
    serverContent,
    "if (result.status === 'forbidden') {"
  );
  const importedLayerTileServiceContent = fs.readFileSync(
    path.resolve(process.cwd(), 'src/server/tiles/importedLayerTileService.ts'),
    'utf8'
  );
  assertContains(
    'P0-R2 tile layerId tenant check',
    importedLayerTileServiceContent,
    'if (!isSuper && meta.tenantId && meta.tenantId !== callerTenant) {'
  );
  assertContains(
    'P0-R2 tile layerId 403 TENANT_MISMATCH on mismatch',
    importedLayerTileServiceContent,
    "code: 'TENANT_MISMATCH',"
  );
  assertContains(
    'P0-R2 tile layerId privilege-scoped cache scope',
    importedLayerTileServiceContent,
    'const tenantScope = buildTileCacheScope(isSuper, callerTenant);'
  );
});

// ---------------------------------------------------------------------------
// R3: resolvePlanningParcel has no silent fallback
// ---------------------------------------------------------------------------
test('P0-R3: resolvePlanningParcel returns undefined (no silent fallback to store[0])', () => {
  assertNotContains(
    'P0-R3 no silent fallback',
    serverContent,
    ') || CADASTRE_PARCELS_STORE[0];'
  );
  assertContains(
    'P0-R3 returns undefined on miss',
    serverContent,
    'return CADASTRE_PARCELS_STORE.find('
  );
  assertContains(
    'P0-R3 return type includes undefined',
    serverContent,
    ': CadastreParcelRecord | undefined => {'
  );
});

// ---------------------------------------------------------------------------
// R4: Parcel lookup exact match (no .endsWith suffix collision)
// ---------------------------------------------------------------------------
test('P0-R4: parcel lookup uses exact id/erfNumber match only (no .endsWith)', () => {
  assertNotContains(
    'P0-R4 no endsWith collision',
    serverContent,
    'p.id.endsWith(cleanId)'
  );
  assertContains(
    'P0-R4 exact match conditions',
    serverContent,
    'p.id === parcelId || p.id === cleanId || p.erfNumber === parcelId || p.erfNumber === cleanId'
  );
});

// ---------------------------------------------------------------------------
// R5: verifyOrProvisionUser has no generic stub fallback
// ---------------------------------------------------------------------------
test('P0-R5: verifyOrProvisionUser has no generic stub auto-creation', () => {
  assertNotContains(
    'P0-R5 no generic stub fallback',
    serverContent,
    'Generic stub fallback for any unresolvable ID'
  );
  assertNotContains(
    'P0-R5 no stub email domain pattern',
    serverContent,
    'targetUid.toLowerCase().replace'
  );
  assertNotContains(
    'P0-R5 no generic stub creation block',
    serverContent,
    'Auto-creating generic Auth stub'
  );
  assertContains(
    'P0-R5 returns null on missing user',
    serverContent,
    'return null;'
  );
});

// ---------------------------------------------------------------------------
// R6: MCP server accepts actorContext; SSE passes resolved identity
// ---------------------------------------------------------------------------
test('P0-R6: createCapewiseMcpServer accepts optional McpActorContext', () => {
  assertContains(
    'P0-R6 MCP actorContext param',
    mcpContent,
    'export function createCapewiseMcpServer(actorContext?: McpActorContext | null): McpServer {'
  );
  assertContains(
    'P0-R6 McpActorContext interface',
    mcpContent,
    'export interface McpActorContext {'
  );
  assertContains(
    'P0-R6 McpActorContext has tenantId',
    mcpContent,
    'tenantId: string | null;'
  );
  assertContains(
    'P0-R6 McpActorContext has sessionId',
    mcpContent,
    'sessionId: string | null;'
  );
});

test('P0-R6: MCP SSE route passes resolved identity to createCapewiseMcpServer', () => {
  assertContains(
    'P0-R6 SSE creates MCP server with actorContext',
    serverContent,
    'const mcpServer = createCapewiseMcpServer(actorContext);'
  );
  assertContains(
    'P0-R6 SSE resolves identity before MCP server creation',
    serverContent,
    'const identity = await resolveRequesterIdentity(result.decoded, { db: getDb() });'
  );
  assertContains(
    'P0-R6 authenticateMcp returns decoded token',
    serverContent,
    'const decoded = await adminAuth.verifyIdToken(token);'
  );
  assertContains(
    'P0-R6 authenticateMcp returns authed object',
    serverContent,
    'return { authed: true, decoded };'
  );
});

// ---------------------------------------------------------------------------
// R7: resolvePlanningTenant dev header identity removed entirely (stricter than gated)
// Header identity (x-tenant-id, x-user-role, x-user-id) is never trusted.
// All planning routes require a valid Bearer token verified against Firebase Admin.
// ---------------------------------------------------------------------------
test('P0-R7: resolvePlanningTenant rejects header identity, requires Bearer token', () => {
  // Scope to resolvePlanningTenant function only
  const anchor = serverContent.indexOf('const resolvePlanningTenant');
  assert.ok(anchor > 0, 'resolvePlanningTenant function found');
  const fn = serverContent.slice(anchor, anchor + 2000);
  
  assertContains(
    'P0-R7 header identity removed (no adminApp)',
    fn,
    "const authHeader = String(req.headers.authorization || '');"
  );
  assertContains(
    'P0-R7 header identity removed (bearer required)',
    fn,
    "Bearer token missing"
  );
  assertContains(
    'P0-R7 verifyIdToken called',
    fn,
    "adminAuth.verifyIdToken(bearerToken)"
  );
  assertNotContains(
    'P0-R7 header identity NOT used in resolvePlanningTenant',
    fn,
    "req.headers['x-tenant-id']"
  );
  assertNotContains(
    'P0-R7 ALLOW_DEV_HEADER_IDENTITY NOT referenced in resolvePlanningTenant',
    fn,
    "ALLOW_DEV_HEADER_IDENTITY"
  );
});

// ---------------------------------------------------------------------------
// R8: PermitWise dossier seal recomputes CoCT rates server-side
// ---------------------------------------------------------------------------
test('P0-R8: dossier route recomputes rates via coctFY2025()', () => {
  assertContains(
    'P0-R8 server-side rate recomputation',
    serverContent,
    'const serverRates = coctFY2025(declaredValuation, declaredZoning);'
  );
  assertContains(
    'P0-R8 rate mismatch rejection',
    serverContent,
    "code: 'RATES_MISMATCH'"
  );
  assertContains(
    'P0-R8 1% tolerance',
    serverContent,
    'const rateTolerance = Math.max(1, Math.abs(serverMonthlyRates) * 0.01); // 1% or 1 ZAR'
  );
});

// ---------------------------------------------------------------------------
// R9: /api/property/enrichment/:propertyId requires explicit tenantId
// ---------------------------------------------------------------------------
test('P0-R9: enrichment route requires explicit tenantId (no uid fallback)', () => {
  assertContains(
    'P0-R9 enrichment callerTenant from identity.tenantId only',
    serverContent,
    'const callerTenant = identity.tenantId;'
  );
  assertContains(
    'P0-R9 enrichment 403 on missing tenant',
    serverContent,
    "return res.status(403).json({ error: 'Forbidden: No tenant context for caller', code: 'NO_TENANT_CONTEXT' });"
  );
  assertNotContains(
    'P0-R9 no uid fallback',
    serverContent,
    'const callerTenant = identity.tenantId || decodedToken.uid;'
  );
  assert.match(
    serverContent,
    /const enrichPropertyContextHandler = createEnrichPropertyContextHandler\(\{\s*getDb\b/,
    'P0-R9 POST enrichment delegates to tenant-isolated handler'
  );
  assertContains(
    'P0-R9 POST enrichment route mounts enrichPropertyContextHandler behind requireAuth()',
    serverContent,
    "app.post('/api/property/context/enrich', requireAuth(), (req, res, next) =>"
  );
  assertContains(
    'P0-R9 GET enrichment enforces fail-closed tenant access helper',
    serverContent,
    'const access = evaluateEnrichmentTenantAccess(docData,'
  );
  assertNotContains(
    'P0-R9 GET enrichment no longer skips missing tenantId',
    serverContent,
    'if (docData && !isSuper && docData.tenantId && docData.tenantId !== callerTenant)'
  );
});

// ---------------------------------------------------------------------------
// R10: /api/search tenant-scoped query failure does NOT fall back to all tenants
// ---------------------------------------------------------------------------
test('P0-R10: search tenant query failure returns 500 instead of all-tenant fallback', () => {
  assertContains(
    'P0-R10 search no all-tenant fallback',
    serverContent,
    "return response.status(500).json({ error: 'Search query failed', code: 'SEARCH_QUERY_FAILED' });"
  );
  assertNotContains(
    'P0-R10 no silent all-tenant get()',
    serverContent,
    "console.warn('[LOCAL_SEARCH_TENANT] tenant-scoped query failed, falling back to client-side filter:"
  );
});

// ---------------------------------------------------------------------------
// R11: server.ts and src/server/ must use modular firebase-admin subpath imports
// (mirrors scripts/functions-security.test.ts root namespace import guard)
// ---------------------------------------------------------------------------
test('P0-R11: server.ts and src/server/ use modular firebase-admin subpath imports without root namespace imports', () => {
  const rootAdminImportPattern = /(?:from\s+|require\(\s*)['"]firebase-admin['"]/;
  const serverRootDir = path.resolve('src/server');

  const collectTsFiles = (dir: string): string[] => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const files: string[] = [];
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        files.push(...collectTsFiles(fullPath));
      } else if (entry.isFile() && entry.name.endsWith('.ts')) {
        files.push(fullPath);
      }
    }
    return files;
  };

  const targets = [path.resolve('server.ts'), ...collectTsFiles(serverRootDir).sort()];
  assert.ok(targets.length > 1, 'expected server.ts and TypeScript source files under src/server/');

  for (const filePath of targets) {
    const rel = path.relative(process.cwd(), filePath);
    const content = fs.readFileSync(filePath, 'utf8');
    assert.equal(
      rootAdminImportPattern.test(content),
      false,
      `${rel} must not import the root 'firebase-admin' namespace`
    );
    assert.equal(
      content.includes('ensureAdminAppCompat'),
      false,
      `${rel} must not reference legacy ensureAdminAppCompat`
    );
  }
});

console.log('\nP0 Security Fix Regression Suite: All static contract tests defined.');
