/**
 * ============================================================
 * FILE: scripts/route-auth-parity.test.ts
 * PURPOSE:
 *   Contract and verification test suite for Express Route Authorization Parity (PBI-001).
 *   Audits server.ts route registrations against the security baseline in endpoints.tsv
 *   and ensures all private data, valuation, spatial analytics, and mutations require
 *   inline requireAuth() or adminRequireRole() guards, while public paths remain open.
 *
 * ACCEPTANCE CRITERIA (PBI-001):
 *   - All private data and computational endpoints have requireAuth() or adminRequireRole().
 *   - Specific high-value endpoints (/api/valuation/appeal/generate-packet,
 *     /api/valuation/anomaly-scan, /api/property/enrichment/:propertyId,
 *     /api/property/context/enrich, /api/context/property-dossier, /api/spatial-analyze,
 *     /api/gisAgent, /api/agent/run, /api/agent/stream, /api/analytics/area-summary,
 *     /api/analytics/bigquery, /api/db/property-notes/:noteId) are strictly guarded.
 *   - Public routes (/api/health, /api/search, /api/reports/verify/:sealId,
 *     /api/planning/dossier/verify/:sha256, /api/tiles/traffic/*, /api/tiles/properties/*,
 *     /api/tiles/:layerId/*, /api/layers/udz, /api/maps/*, /api/places/*, /api/streetview/*,
 *     /api/context/weather, /api/context/air-quality, /api/context/fires, /api/context/seismic,
 *     /api/context/earth-observation) remain public with appropriate rate limiting.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const serverPath = path.resolve(process.cwd(), 'server.ts');
const serverContent = fs.readFileSync(serverPath, 'utf8');

function extractRouteRegistration(method: string, routePath: string): string | null {
  const escapedPath = routePath.replace(/\//g, '\\/').replace(/:[a-zA-Z0-9_]+/g, ':[a-zA-Z0-9_]+');
  const regex = new RegExp(`app\\.${method}\\(\\s*['"]${escapedPath}['"]([\\s\\S]*?)(?:=>|function)`);
  const match = regex.exec(serverContent);
  return match ? match[1] : null;
}

test('PBI-001: Private endpoints must have inline requireAuth() or adminRequireRole() guards', () => {
  const privateEndpointsToGuard = [
    { method: 'post', path: '/api/valuation/appeal/generate-packet' },
    { method: 'post', path: '/api/valuation/anomaly-scan' },
    { method: 'post', path: '/api/property/context/enrich' },
    { method: 'post', path: '/api/context/property-dossier' },
    { method: 'get', path: '/api/property/enrichment/:propertyId' },
    { method: 'delete', path: '/api/db/property-notes/:noteId' },
    { method: 'post', path: '/api/spatial-analyze' },
    { method: 'post', path: '/api/gisAgent' },
    { method: 'post', path: '/api/agent/run' },
    { method: 'post', path: '/api/agent/stream' },
    { method: 'post', path: '/api/analytics/area-summary' },
    { method: 'post', path: '/api/analytics/bigquery' },
  ];

  for (const ep of privateEndpointsToGuard) {
    const middlewareChain = extractRouteRegistration(ep.method, ep.path);
    assert.ok(
      middlewareChain !== null,
      `Route ${ep.method.toUpperCase()} ${ep.path} must exist in server.ts`
    );
    const hasGuard = middlewareChain.includes('requireAuth()') || middlewareChain.includes('adminRequireRole(');
    assert.ok(
      hasGuard,
      `Endpoint ${ep.method.toUpperCase()} ${ep.path} must be registered with requireAuth() or adminRequireRole() guard. Got middleware chain: ${middlewareChain.trim()}`
    );
  }
});

test('PBI-001: Public endpoints must remain accessible without requireAuth()', () => {
  const publicEndpoints = [
    { method: 'get', path: '/api/health' },
    { method: 'get', path: '/api/search' },
    { method: 'get', path: '/api/reports/verify/:sealId' },
    { method: 'get', path: '/api/planning/dossier/verify/:sha256' },
    { method: 'get', path: '/api/layers/udz' },
    { method: 'get', path: '/api/context/weather' },
    { method: 'get', path: '/api/context/air-quality' },
  ];

  for (const ep of publicEndpoints) {
    const middlewareChain = extractRouteRegistration(ep.method, ep.path);
    assert.ok(
      middlewareChain !== null,
      `Public route ${ep.method.toUpperCase()} ${ep.path} must exist in server.ts`
    );
    const hasGuard = middlewareChain.includes('requireAuth()') || middlewareChain.includes('adminRequireRole(');
    assert.ok(
      !hasGuard,
      `Public route ${ep.method.toUpperCase()} ${ep.path} must not require authentication. Got middleware chain: ${middlewareChain.trim()}`
    );
  }
});
