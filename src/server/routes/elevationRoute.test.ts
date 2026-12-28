/**
 * ============================================================
 * FILE: src/server/routes/elevationRoute.test.ts
 * PURPOSE:
 *   Contract and static-guard tests for /api/maps/elevation and /api/maps/solar
 *   in server.ts. Ensures all hardcoded 32.5m elevation fallbacks are removed,
 *   Null-Island coordinates are rejected, HTTP 503 is returned on missing keys
 *   or upstream failures, and AbortSignal.timeout() is passed to both fetches.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const REPO_ROOT = join(new URL(import.meta.url).pathname, '..', '..', '..', '..');
const SERVER_SOURCE = readFileSync(join(REPO_ROOT, 'server.ts'), 'utf8');

function extractBlock(startMarker: string, endMarker: string): string {
  const start = SERVER_SOURCE.indexOf(startMarker);
  assert.ok(start !== -1, `Could not find ${startMarker} in server.ts`);
  const end = SERVER_SOURCE.indexOf(endMarker, start + startMarker.length);
  assert.ok(end !== -1, `Could not find ${endMarker} after ${startMarker} in server.ts`);
  return SERVER_SOURCE.slice(start, end);
}

describe('/api/maps/elevation honest fail-closed contract in server.ts', () => {
  const elevationBlock = extractBlock("app.all('/api/maps/elevation'", "app.post('/api/maps/placesNearby'");
  const solarBlock = extractBlock("app.post('/api/maps/solar'", "app.all('/api/maps/elevation'");

  it('removes all hardcoded 32.5m elevation fallbacks', () => {
    assert.ok(!elevationBlock.includes('32.5'), 'elevation handler must never contain hardcoded 32.5m fallback');
    assert.ok(!elevationBlock.includes('resolution: 4.77'), 'elevation handler must never contain fake resolution');
    assert.ok(!elevationBlock.includes('status: "OK"'), 'elevation handler must never fabricate status: "OK"');
  });

  it('returns HTTP 503 on missing key, non-OK upstream, and network exceptions', () => {
    const status503Count = (elevationBlock.match(/res\.status\(503\)/g) ?? []).length;
    assert.ok(
      status503Count >= 3,
      `expected at least 3 HTTP 503 branches (missing key, non-OK, catch), found ${status503Count}`,
    );
    assert.ok(elevationBlock.includes("reason: 'missing-api-key'"));
    assert.ok(elevationBlock.includes("reason: 'upstream-error'"));
  });

  it('rejects Null-Island coordinates with SpatialThresholdFailure', () => {
    assert.ok(elevationBlock.includes('SpatialThresholdFailure'), 'elevation route must reject Null-Island');
  });

  it('passes AbortSignal.timeout() to external fetches in both /api/maps/solar and /api/maps/elevation', () => {
    assert.match(solarBlock, /fetch\(url,\s*\{\s*signal:\s*AbortSignal\.timeout\(/);
    assert.match(elevationBlock, /fetch\(url,\s*\{\s*signal:\s*AbortSignal\.timeout\(/);
  });
});
