/**
 * ============================================================
 * FILE: src/services/__tests__/gisEncumbranceService.test.ts
 * PURPOSE:
 *   Unit tests for live CoCT GIS spatial encumbrance discovery
 *   (HPOZ, wetlands, floodlines, servitudes via /api/proxy), verifying
 *   Null Island rejection, dataset provenance, and honest unavailable states.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { scanParcelEncumbrances } from '../gisEncumbranceService.ts';

describe('gisEncumbranceService', () => {
  it('rejects Null Island [0, 0] coordinates fail-closed', async () => {
    await assert.rejects(
      () => scanParcelEncumbrances([0, 0]),
      /Null Island \[0,0\]/i
    );
  });

  it('queries CoCT overlays via /api/proxy and returns provenance-tagged hits and honest layer statuses', async () => {
    const requestedUrls: string[] = [];
    const mockFetch: typeof fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      const decoded = decodeURIComponent(url);

      if (decoded.includes('ODP_SPLIT_3/FeatureServer/3')) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: { HPO_NAME: 'Bo-Kaap HPOZ', GRADE: 'Grade II' },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (decoded.includes('Wetlands/FeatureServer')) {
        return new Response(
          JSON.stringify({ type: 'FeatureCollection', features: [] }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }

      if (decoded.includes('ODP_SPLIT_2/FeatureServer/11')) {
        return new Response('Upstream unavailable', { status: 503 });
      }

      // Servitudes hit
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: { SERVITUDE_TYPE: 'Stormwater Drainage Servitude', WIDTH: '3m' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    const result = await scanParcelEncumbrances([18.4148, -33.9206], {
      fetchImpl: mockFetch,
    });

    assert.equal(requestedUrls.length, 4);
    assert.ok(requestedUrls.every((u) => u.startsWith('/api/proxy?url=')));
    assert.equal(result.hits.length, 2);

    const hpozHit = result.hits.find((h) => h.category === 'HPOZ');
    assert.ok(hpozHit);
    assert.equal(hpozHit.datasetId, 'cct-odp-hpoz-split3');
    assert.match(hpozHit.summary, /Bo-Kaap HPOZ/);

    const servitudeHit = result.hits.find((h) => h.category === 'SERVITUDE');
    assert.ok(servitudeHit);
    assert.match(servitudeHit.summary, /Stormwater Drainage Servitude/);

    const wetlandStatus = result.layersChecked.find((l) => l.category === 'WETLAND');
    assert.equal(wetlandStatus?.status, 'NO_INTERSECTION');

    const floodStatus = result.layersChecked.find((l) => l.category === 'FLOODLINE');
    assert.equal(floodStatus?.status, 'UNAVAILABLE');
  });
});
