/**
 * ============================================================
 * FILE: src/hooks/__tests__/useOSINTVerification.test.ts
 * PURPOSE:
 *   Unit tests for useOSINTVerification helpers verifying tenant-scoped
 *   document IDs, required tenantId/featureId payload fields, and the
 *   imported_geojson target collection constant.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  IMPORTED_GEOJSON_COLLECTION,
  buildVerifiedLocationDocId,
  buildVerifiedLocationPayload,
} from '../useOSINTVerification';

describe('useOSINTVerification tenant scoping and target collection', () => {
  it('keys verified_locations documents by tenantId, layerId, and featureId to prevent cross-tenant collisions', () => {
    const tenantADoc = buildVerifiedLocationDocId('tenant-A', 'schools', '42');
    const tenantBDoc = buildVerifiedLocationDocId('tenant-B', 'schools', '42');

    assert.equal(tenantADoc, 'tenant-A_schools_42');
    assert.equal(tenantBDoc, 'tenant-B_schools_42');
    assert.notEqual(tenantADoc, tenantBDoc);
  });

  it('includes tenantId and featureId on every verified_locations payload', () => {
    const payload = buildVerifiedLocationPayload({
      tenantId: 'tenant-A',
      layerId: 'schools',
      featureId: '42',
      originalCoords: [18.42, -33.92],
      newCoords: [18.425, -33.925],
      reason: 'Confirmed main entrance via aerial imagery',
      verifiedBy: 'u-analyst-a',
      verifiedAt: 'SERVER_TS',
    });

    assert.equal(payload.tenantId, 'tenant-A');
    assert.equal(payload.layerId, 'schools');
    assert.equal(payload.featureId, '42');
    assert.deepEqual(payload.originalCoords, [18.42, -33.92]);
    assert.deepEqual(payload.newCoords, [18.425, -33.925]);
    assert.equal(payload.verifiedBy, 'u-analyst-a');
  });

  it('targets imported_geojson instead of legacy nonexistent importedGeoJsonLayers', () => {
    assert.equal(IMPORTED_GEOJSON_COLLECTION, 'imported_geojson');
    const source = fs.readFileSync(
      path.resolve(process.cwd(), 'src/hooks/useOSINTVerification.ts'),
      'utf8'
    );
    assert.ok(
      !source.includes("'importedGeoJsonLayers'") && !source.includes('"importedGeoJsonLayers"'),
      'useOSINTVerification.ts must not reference nonexistent importedGeoJsonLayers collection'
    );
  });
});
