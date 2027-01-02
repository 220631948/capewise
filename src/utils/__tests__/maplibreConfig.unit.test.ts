/**
 * ============================================================
 * FILE: src/utils/__tests__/maplibreConfig.unit.test.ts
 * PURPOSE:
 *   Unit tests for MapLibre request transformation in
 *   `src/utils/maplibreConfig.ts`, verifying API origin resolution
 *   and auth/guest header behavior across Firebase Hosting, localhost,
 *   already-absolute URLs, external tile URLs, and pmtiles:// archives.
 *
 * RESPONSIBILITIES:
 *   - Verify relative `/api/` and same-origin canonicalized `/api/` URLs
 *     rewrite to the Azure API origin on Firebase Hosting
 *   - Verify localhost origins keep tile requests on the local server origin
 *   - Verify Firebase Bearer Authorization header injection for authenticated
 *     sessions and empty-protobuf substitution for unauthenticated `/api/tiles`
 *   - Verify already-absolute API URLs, external tile providers, and
 *     `pmtiles://` URLs are preserved without unintended rewrites
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite run by `npm run test:discover`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../maplibreConfig
 *
 * CHANGE NOTES:
 *   - 2027-01-02: Initial creation covering defaultTransformRequest and
 *     transformMapLibreRequest URL resolution and header behavior.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultTransformRequest,
  transformMapLibreRequest,
} from '../maplibreConfig';

const DEFAULT_AZURE_API_ORIGIN = 'https://capewise-fd-dev-api.azurewebsites.net';
const EMPTY_PROTOBUF_DATA_URL = 'data:application/x-protobuf;base64,';

interface MockLocation {
  protocol: string;
  hostname: string;
  port: string;
  origin: string;
}

function withMockWindowLocation<T>(location: MockLocation, fn: () => T): T {
  const globalRecord = globalThis as Record<string, unknown>;
  const hadWindow = Object.prototype.hasOwnProperty.call(globalRecord, 'window');
  const previousWindow = globalRecord.window;
  globalRecord.window = { location };
  try {
    return fn();
  } finally {
    if (hadWindow) {
      globalRecord.window = previousWindow;
    } else {
      delete globalRecord.window;
    }
  }
}

test('defaultTransformRequest resolves relative /api/ tile URLs to Azure API origin on Firebase Hosting', () => {
  withMockWindowLocation(
    {
      protocol: 'https:',
      hostname: 'capewise-fd-dev.web.app',
      port: '',
      origin: 'https://capewise-fd-dev.web.app',
    },
    () => {
      const eeTile = defaultTransformRequest('/api/earth-engine/tiles/sentinel2-ndvi/11/1128/1230');
      assert.deepEqual(eeTile, {
        url: `${DEFAULT_AZURE_API_ORIGIN}/api/earth-engine/tiles/sentinel2-ndvi/11/1128/1230`,
      });

      const historicalTile = defaultTransformRequest('/api/earth-engine/tiles/2021/12/2256/2461');
      assert.deepEqual(historicalTile, {
        url: `${DEFAULT_AZURE_API_ORIGIN}/api/earth-engine/tiles/2021/12/2256/2461`,
      });
    },
  );
});

test('defaultTransformRequest rewrites same-origin canonicalized /api/ URLs to Azure API origin on Firebase Hosting', () => {
  withMockWindowLocation(
    {
      protocol: 'https:',
      hostname: 'capewise-fd-dev.web.app',
      port: '',
      origin: 'https://capewise-fd-dev.web.app',
    },
    () => {
      const canonicalized = defaultTransformRequest(
        'https://capewise-fd-dev.web.app/api/earth-engine/tiles/dynamic-world/10/564/615?format=png',
      );
      assert.deepEqual(canonicalized, {
        url: `${DEFAULT_AZURE_API_ORIGIN}/api/earth-engine/tiles/dynamic-world/10/564/615?format=png`,
      });
    },
  );
});

test('defaultTransformRequest routes relative and same-origin /api/ URLs to localhost in local dev', () => {
  withMockWindowLocation(
    {
      protocol: 'http:',
      hostname: 'localhost',
      port: '3001',
      origin: 'http://localhost:3001',
    },
    () => {
      const relative = defaultTransformRequest('/api/earth-engine/tiles/srtm-elevation/11/1128/1230');
      assert.deepEqual(relative, {
        url: 'http://localhost:3001/api/earth-engine/tiles/srtm-elevation/11/1128/1230',
      });

      const sameOrigin = defaultTransformRequest(
        'http://localhost:3001/api/earth-engine/tiles/2024/11/1128/1230',
      );
      assert.deepEqual(sameOrigin, {
        url: 'http://localhost:3001/api/earth-engine/tiles/2024/11/1128/1230',
      });
    },
  );
});

test('defaultTransformRequest suppresses unauthenticated /api/tiles with empty protobuf on both Firebase Hosting and localhost', () => {
  withMockWindowLocation(
    {
      protocol: 'https:',
      hostname: 'capewise-fd-dev.web.app',
      port: '',
      origin: 'https://capewise-fd-dev.web.app',
    },
    () => {
      assert.deepEqual(defaultTransformRequest('/api/tiles/parcels/14/9024/9844.pbf'), {
        url: EMPTY_PROTOBUF_DATA_URL,
      });
      assert.deepEqual(
        defaultTransformRequest('https://capewise-fd-dev.web.app/api/tiles/parcels/14/9024/9844.pbf'),
        {
          url: EMPTY_PROTOBUF_DATA_URL,
        },
      );
    },
  );

  withMockWindowLocation(
    {
      protocol: 'http:',
      hostname: 'localhost',
      port: '3001',
      origin: 'http://localhost:3001',
    },
    () => {
      assert.deepEqual(defaultTransformRequest('/api/tiles/contours/12/2256/2461.pbf'), {
        url: EMPTY_PROTOBUF_DATA_URL,
      });
    },
  );
});

test('transformMapLibreRequest injects Authorization Bearer header alongside resolved API URL for authenticated sessions', () => {
  const getMockToken = () => 'firebase-id-token-abc123';

  withMockWindowLocation(
    {
      protocol: 'https:',
      hostname: 'capewise-fd-dev.web.app',
      port: '',
      origin: 'https://capewise-fd-dev.web.app',
    },
    () => {
      assert.deepEqual(
        transformMapLibreRequest('/api/earth-engine/tiles/sentinel2-ndvi/11/1128/1230', getMockToken),
        {
          url: `${DEFAULT_AZURE_API_ORIGIN}/api/earth-engine/tiles/sentinel2-ndvi/11/1128/1230`,
          headers: {
            Authorization: 'Bearer firebase-id-token-abc123',
          },
        },
      );

      assert.deepEqual(
        transformMapLibreRequest(
          'https://capewise-fd-dev.web.app/api/tiles/parcels/14/9024/9844.pbf',
          getMockToken,
        ),
        {
          url: `${DEFAULT_AZURE_API_ORIGIN}/api/tiles/parcels/14/9024/9844.pbf`,
          headers: {
            Authorization: 'Bearer firebase-id-token-abc123',
          },
        },
      );

      // Already-absolute Azure API URL preserves URL and attaches Bearer token
      assert.deepEqual(
        transformMapLibreRequest(
          `${DEFAULT_AZURE_API_ORIGIN}/api/earth-engine/tiles/2024/11/1128/1230`,
          getMockToken,
        ),
        {
          url: `${DEFAULT_AZURE_API_ORIGIN}/api/earth-engine/tiles/2024/11/1128/1230`,
          headers: {
            Authorization: 'Bearer firebase-id-token-abc123',
          },
        },
      );
    },
  );
});

test('defaultTransformRequest leaves external tile URLs and pmtiles:// archives unchanged', () => {
  const getMockToken = () => 'firebase-id-token-abc123';

  withMockWindowLocation(
    {
      protocol: 'https:',
      hostname: 'capewise-fd-dev.web.app',
      port: '',
      origin: 'https://capewise-fd-dev.web.app',
    },
    () => {
      const oamUrl = 'https://tiles.openaerialmap.org/5f2a/0/14/9024/9844.png';
      assert.deepEqual(defaultTransformRequest(oamUrl), { url: oamUrl });
      assert.deepEqual(transformMapLibreRequest(oamUrl, getMockToken), { url: oamUrl });

      const basemapUrl = 'https://basemaps.cartocdn.com/rastertiles/voyager/12/2256/2461.png';
      assert.deepEqual(defaultTransformRequest(basemapUrl), { url: basemapUrl });
      assert.deepEqual(transformMapLibreRequest(basemapUrl, getMockToken), { url: basemapUrl });

      const pmtilesUrl = 'pmtiles://https://capewiseprod.blob.core.windows.net/cadastre/master.pmtiles';
      assert.deepEqual(defaultTransformRequest(pmtilesUrl), { url: pmtilesUrl });
      assert.deepEqual(transformMapLibreRequest(pmtilesUrl, getMockToken), { url: pmtilesUrl });
    },
  );
});
