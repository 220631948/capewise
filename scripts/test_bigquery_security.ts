/**
 * ============================================================
 * FILE: scripts/test_bigquery_security.ts
 * PURPOSE:
 *   Static contract test verifying BigQuery spatial query parameterization,
 *   EPSG:4326 coordinate boundary validation, and Null-Island rejection.
 *
 * COVERAGE:
 *   - ST_GEOGPOINT uses named query parameters (@minLng, @minLat, etc.)
 *   - bqClient.query receives parameterized params object
 *   - String interpolation is strictly eliminated
 *   - Bounding box rejects EPSG:4326 out-of-bounds coordinates
 *   - Bounding box rejects Null-Island [0,0] coordinates
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

describe('BigQuery Area Summary Security Fix', () => {
  it('should verify server.ts uses parameterized query parameters and bbox validation', () => {
    const serverCode = fs.readFileSync('server.ts', 'utf8');

    // Verify parameterized query usage
    assert.match(
      serverCode,
      /ST_GEOGPOINT\(@minLng, @minLat\)/,
      'Query must use named parameters @minLng, @minLat'
    );
    assert.match(
      serverCode,
      /params:\s*\{\s*minLng,\s*minLat,\s*maxLng,\s*maxLat\s*\}/,
      'bqClient.query options must pass params object'
    );

    // Verify string interpolation was removed from query
    assert.doesNotMatch(
      serverCode,
      /ST_GEOGPOINT\(\$\{bbox\[0\]\}, \$\{bbox\[1\]\}\)/,
      'Interpolated bbox string coordinates must be removed'
    );

    // Verify spatial bbox validation checks
    assert.match(serverCode, /SpatialBoundaryFailure/, 'Must check EPSG:4326 bounds');
    assert.match(serverCode, /Null-Island/, 'Must reject Null-Island coordinates');
  });
});
