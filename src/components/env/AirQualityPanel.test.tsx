/**
 * ============================================================
 * FILE: src/components/env/AirQualityPanel.test.tsx
 * PURPOSE:
 *   Unit tests verifying that AirQualityPanelContent renders OpenAQ measured
 *   station readings alongside dynamic upstream provider/owner/license
 *   attribution while preserving Open-Meteo modelled current attribution.
 *
 * RESPONSIBILITIES:
 *   - Verify measured station section renders dynamic attribution and license details
 *   - Verify modelled-only fallback keeps open-data badge and modelled attribution
 *   - Verify unsafe non-http(s) license attribution URLs are not rendered as links
 *
 * ARCHITECTURE ROLE:
 *   Offline React SSR unit test for src/components/env/AirQualityPanel.tsx.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-dom/server
 *   - ./AirQualityPanel.tsx
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created alongside OpenAQ v3 license allowlist and dynamic
 *     upstream attribution enforcement.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  AirQualityPanelContent,
  type AirQualityApiResponse,
} from './AirQualityPanel.tsx';

const MODELLED_CURRENT = {
  timestamp: '2027-01-01T10:00:00Z',
  usAqi: 38,
  pm25: 7.4,
  pm10: 14.2,
  no2: 6.1,
  o3: 52.0,
  so2: 1.3,
  co: 190,
  dominantPollutant: 'co',
  role: 'current' as const,
  attribution: 'Open-Meteo air-quality (modelled, CAMS). Not a CoCT station reading.',
};

test('AirQualityPanelContent renders measured station readings with dynamic upstream attribution and license details', () => {
  const payload: AirQualityApiResponse = {
    status: 'available',
    current: MODELLED_CURRENT,
    measured: {
      stationId: 2178,
      stationName: 'Table View Station',
      distanceKm: 1.45,
      coordinates: [18.4241, -33.9249],
      measuredAt: '2027-01-01T09:45:00.000Z',
      parameters: { pm25: 9.4, no2: 14.0 },
      unit: 'µg/m³',
      provider: 'SAAQIS',
      owner: 'City of Cape Town',
      license: {
        id: 1,
        name: 'CC BY 4.0',
        attributionName: 'City of Cape Town Air Quality',
        attributionUrl: 'https://creativecommons.org/licenses/by/4.0/',
      },
      attribution: 'SAAQIS / City of Cape Town via OpenAQ (CC BY 4.0)',
      role: 'measured',
    },
    evidenceBadge: { tier: 1, label: 'measured', source: 'open-aq-measured' },
  };

  const html = renderToStaticMarkup(React.createElement(AirQualityPanelContent, { data: payload }));

  assert.match(html, /Tier-1 · measured/);
  assert.match(html, /Measured Station: Table View Station/);
  assert.match(html, /1\.45 km/);
  assert.match(html, /9\.4 µg\/m³/);
  assert.match(html, /SAAQIS \/ City of Cape Town via OpenAQ \(CC BY 4\.0\)/);
  assert.match(html, /License: CC BY 4\.0/);
  assert.match(html, /Provider: SAAQIS/);
  assert.match(html, /Owner: City of Cape Town/);
  assert.match(html, /href="https:\/\/creativecommons\.org\/licenses\/by\/4\.0\/"/);
  // Modelled attribution must remain present for data.current
  assert.match(html, /Open-Meteo air-quality \(modelled, CAMS\)\. Not a CoCT station reading\./);
});

test('AirQualityPanelContent renders modelled-only open-data state when measured is null and strips unsafe URLs', () => {
  const modelledOnly: AirQualityApiResponse = {
    status: 'available',
    current: MODELLED_CURRENT,
    measured: null,
    evidenceBadge: { tier: 1, label: 'open-data', source: 'open-meteo-air-quality' },
  };

  const html = renderToStaticMarkup(
    React.createElement(AirQualityPanelContent, { data: modelledOnly }),
  );
  assert.match(html, /Tier-1 · open-data/);
  assert.doesNotMatch(html, /Measured Station:/);
  assert.match(html, /Open-Meteo air-quality \(modelled, CAMS\)/);

  const unsafeUrlPayload: AirQualityApiResponse = {
    status: 'available',
    current: MODELLED_CURRENT,
    measured: {
      stationId: 99,
      stationName: 'Harbour Monitor',
      distanceKm: 2.1,
      coordinates: [18.43, -33.91],
      measuredAt: '2027-01-01T09:45:00.000Z',
      parameters: { pm25: 11.2 },
      unit: 'µg/m³',
      provider: 'AirNow',
      owner: 'AirNow',
      license: {
        id: 2,
        name: 'US Public Domain',
        attributionName: null,
        attributionUrl: 'javascript:alert(1)',
      },
      attribution: 'AirNow via OpenAQ (US Public Domain)',
      role: 'measured',
    },
  };

  const unsafeHtml = renderToStaticMarkup(
    React.createElement(AirQualityPanelContent, { data: unsafeUrlPayload }),
  );
  assert.doesNotMatch(unsafeHtml, /javascript:/);
  assert.match(unsafeHtml, /AirNow via OpenAQ \(US Public Domain\)/);
});
