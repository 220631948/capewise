/**
 * ============================================================
 * FILE: scripts/qa/verify-subprocessor-drift.test.mjs
 * PURPOSE:
 *   CI drift test that scans production outbound API modules (server.ts,
 *   src/server/, src/services/, and src/agent-core/tools/) for external
 *   hostnames and fails if any PII-bearing or query-bearing processor host
 *   is missing from src/config/subprocessorRegister.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify SUBPROCESSOR_REGISTER contains all 13 active processors with
 *     complete POPIA Section 18 / Section 72 metadata
 *   - Scan production outbound API modules for external HTTP(S) hosts
 *   - Fail if any discovered external host is absent from both
 *     SUBPROCESSOR_REGISTER and the documented non-PII open-data/own-origin set
 *   - Prove the drift detector catches an undisclosed external host via a
 *     synthetic test fixture
 *
 * ARCHITECTURE ROLE:
 *   Wired into `npm run test:quality`, `npm run test:discover`, and
 *   `scripts/quality/compliance-check.sh`.
 *
 * KEY ELEMENTS:
 *   - NON_PII_OPEN_DATA_AND_OWN_HOSTS: explicitly justified non-PII open data
 *     and own-origin hosts excluded from sub-processor disclosure
 *   - scanOutboundHostsFromSource / detectSubprocessorDrift: exported scanner helpers
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url
 *   - ../../src/config/subprocessorRegister.ts
 *
 * DATA FLOW:
 *   Input: production source trees + SUBPROCESSOR_REGISTER
 *   Output: pass/fail assertions on sub-processor disclosure completeness
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to prevent future undisclosed outbound processor egress.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SUBPROCESSOR_REGISTER,
  getAllRegisteredOutboundHosts,
  isRegisteredOutboundHost,
} from '../../src/config/subprocessorRegister.ts';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const PRODUCTION_SCAN_ROOTS = [
  'server.ts',
  'src/server',
  'src/services',
  'src/agent-core/tools',
];

/**
 * Config / fixture files that list CSP/CORS origins or static neighborhood
 * reference URLs rather than making outbound server API calls.
 */
const EXCLUDED_NON_EGRESS_FILES = new Set([
  'src/server/contentSecurityPolicy.ts',
  'src/server/corsConfig.ts',
  'src/services/neighborhood/fixtures.ts',
]);

/**
 * Documented non-PII public open geospatial / municipal / statutory reference
 * APIs and CapeWise own-origin domains. Any new third-party processor handling
 * PII, user queries, OAuth tokens, or payment metadata MUST be added to
 * src/config/subprocessorRegister.ts rather than this map.
 */
export const NON_PII_OPEN_DATA_AND_OWN_HOSTS = new Map([
  // CapeWise own-origin domains
  ['capewise.co.za', 'CapeWise primary own-origin application domain'],
  ['capewise.io', 'CapeWise own-origin reference domain'],
  ['capewise-fd-dev.web.app', 'CapeWise Firebase Hosting own-origin URL (User-Agent/CORS)'],
  ['capewise-fd-dev.firebaseapp.com', 'CapeWise Firebase Hosting own-origin URL'],

  // South African municipal & government public open data / statutory portals (read-only, no user PII)
  ['services6.arcgis.com', 'City of Cape Town public ArcGIS Open Data FeatureServer (read-only municipal layers)'],
  ['gis.westerncape.gov.za', 'Western Cape Government public GIS open data portal'],
  ['esapqa.capetown.gov.za', 'City of Cape Town public spatial portal'],
  ['www.capetown.gov.za', 'City of Cape Town public statutory tariff/permission reference links'],
  ['www.westerncape.gov.za', 'Western Cape Government public reference links'],
  ['www.nersa.org.za', 'NERSA public regulatory reference links'],
  ['www.sars.gov.za', 'SARS public tax/UDZ statutory reference links'],

  // Public environmental, weather, satellite & open geospatial APIs (coordinate-only, no user PII)
  ['api.open-meteo.com', 'Open-Meteo public weather API (parcel coordinates only)'],
  ['air-quality-api.open-meteo.com', 'Open-Meteo public air quality API (parcel coordinates only)'],
  ['open-meteo.com', 'Open-Meteo public documentation/attribution URL'],
  ['api.openaq.org', 'OpenAQ public air quality stations API (parcel coordinates only)'],
  ['earth-search.aws.element84.com', 'Element84 public Sentinel-2 STAC catalog (parcel bbox only)'],
  ['planetarycomputer.microsoft.com', 'Microsoft Planetary Computer public STAC catalog (parcel bbox only)'],
  ['earthdata.nasa.gov', 'NASA Earthdata public wildfire attribution/documentation URL'],
  ['firms.modaps.eosdis.nasa.gov', 'NASA FIRMS public active fire hotspot API (parcel bbox only)'],
  ['earthquake.usgs.gov', 'USGS public seismic catalog API (parcel coordinates only)'],
  ['earthengine.googleapis.com', 'Google Earth Engine public earth-observation raster API'],
  ['developers.google.com', 'Google developer documentation reference URL'],
  ['re.jrc.ec.europa.eu', 'EU JRC PVGIS public solar irradiance API (parcel coordinates only)'],
  ['overpass-api.de', 'OpenStreetMap Overpass public geospatial query API (bbox only)'],
  ['overpass.kumi.systems', 'OpenStreetMap Overpass public mirror (bbox only)'],
  ['wiki.openstreetmap.org', 'OpenStreetMap public wiki reference URL'],
]);

const URL_HOST_RE = /https?:\/\/([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g;

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

export function extractOutboundHostsFromSource(source) {
  const cleaned = stripComments(source);
  const hosts = new Set();
  let match;
  URL_HOST_RE.lastIndex = 0;
  while ((match = URL_HOST_RE.exec(cleaned)) !== null) {
    const host = match[1].toLowerCase().replace(/\.$/, '');
    // Ignore obvious local/example placeholder hosts
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.invalid')
    ) {
      continue;
    }
    hosts.add(host);
  }
  return [...hosts].sort();
}

function collectProductionFiles(rootDir) {
  const files = [];

  function walk(absPath) {
    const st = statSync(absPath);
    if (st.isDirectory()) {
      for (const entry of readdirSync(absPath)) {
        if (entry === '__tests__' || entry === 'node_modules') continue;
        walk(join(absPath, entry));
      }
      return;
    }

    const relPath = relative(rootDir, absPath).replace(/\\/g, '/');
    if (!/\.(ts|tsx|js|mjs|cjs)$/.test(relPath)) return;
    if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(relPath)) return;
    if (EXCLUDED_NON_EGRESS_FILES.has(relPath)) return;
    files.push({ relPath, absPath });
  }

  for (const relRoot of PRODUCTION_SCAN_ROOTS) {
    walk(resolve(rootDir, relRoot));
  }

  return files;
}

/**
 * Scans production source files (plus optional synthetic fixtures) and returns
 * any external hosts that are neither registered in SUBPROCESSOR_REGISTER nor
 * explicitly listed in NON_PII_OPEN_DATA_AND_OWN_HOSTS.
 */
export function detectSubprocessorDrift({ rootDir = REPO_ROOT, extraFixtures = [] } = {}) {
  const findings = [];

  for (const { relPath, absPath } of collectProductionFiles(rootDir)) {
    const source = readFileSync(absPath, 'utf8');
    for (const host of extractOutboundHostsFromSource(source)) {
      if (!isRegisteredOutboundHost(host) && !NON_PII_OPEN_DATA_AND_OWN_HOSTS.has(host)) {
        findings.push({ file: relPath, host });
      }
    }
  }

  for (const fixture of extraFixtures) {
    for (const host of extractOutboundHostsFromSource(fixture.content)) {
      if (!isRegisteredOutboundHost(host) && !NON_PII_OPEN_DATA_AND_OWN_HOSTS.has(host)) {
        findings.push({ file: fixture.file, host });
      }
    }
  }

  return findings;
}

describe('POPIA Section 72 sub-processor registry & CI drift checks', () => {
  it('registers all 13 active processors with complete POPIA metadata', () => {
    assert.equal(
      SUBPROCESSOR_REGISTER.length,
      13,
      `Expected 13 active processors in SUBPROCESSOR_REGISTER, found ${SUBPROCESSOR_REGISTER.length}`
    );

    const expectedIds = [
      'azure-app-service-blob',
      'firebase-authentication',
      'cloud-firestore',
      'google-gemini-api',
      'algolia-search',
      'google-analytics-ga4',
      'resend',
      'stripe',
      'payfast',
      'opencage',
      'openstreetmap-nominatim',
      'google-meet',
      'google-maps-platform',
    ];
    const actualIds = SUBPROCESSOR_REGISTER.map((entry) => entry.id);
    for (const id of expectedIds) {
      assert.ok(actualIds.includes(id), `SUBPROCESSOR_REGISTER is missing processor id "${id}"`);
    }

    for (const entry of SUBPROCESSOR_REGISTER) {
      assert.ok(entry.name.trim().length > 0, `Processor ${entry.id} missing name`);
      assert.ok(entry.hostingRegion.trim().length > 0, `Processor ${entry.id} missing hostingRegion`);
      assert.ok(entry.dataScope.trim().length > 0, `Processor ${entry.id} missing dataScope`);
      assert.ok(entry.section72Safeguard.trim().length > 0, `Processor ${entry.id} missing section72Safeguard`);
      assert.ok(entry.triggerCondition.trim().length > 0, `Processor ${entry.id} missing triggerCondition`);
      assert.ok(entry.outboundHosts.length > 0, `Processor ${entry.id} must declare at least one outbound host`);
    }

    const allHosts = getAllRegisteredOutboundHosts();
    for (const requiredHost of [
      'api.resend.com',
      'api.stripe.com',
      'www.payfast.co.za',
      'api.opencagedata.com',
      'nominatim.openstreetmap.org',
      'meet.googleapis.com',
      'places.googleapis.com',
      'addressvalidation.googleapis.com',
      'routes.googleapis.com',
    ]) {
      assert.ok(
        allHosts.includes(requiredHost),
        `Registered outbound hosts must include ${requiredHost}`
      );
    }
  });

  it('finds zero undisclosed external hosts across server.ts, src/server/, src/services/, and src/agent-core/tools/', () => {
    const findings = detectSubprocessorDrift({ rootDir: REPO_ROOT });
    assert.deepEqual(
      findings,
      [],
      `Undisclosed outbound external host(s) detected. Add POPIA metadata to src/config/subprocessorRegister.ts:\n${findings
        .map((f) => `  - ${f.file}: ${f.host}`)
        .join('\n')}`
    );
  });

  it('fails drift check when a synthetic fixture introduces an undisclosed external host', () => {
    const findings = detectSubprocessorDrift({
      rootDir: REPO_ROOT,
      extraFixtures: [
        {
          file: 'src/services/syntheticUndisclosedVendor.ts',
          content: `
            export async function sendBuyerProfile(email: string) {
              return fetch('https://api.undisclosed-vendor.example/v1/profiles', {
                method: 'POST',
                body: JSON.stringify({ email }),
              });
            }
          `,
        },
      ],
    });

    assert.equal(findings.length, 1, 'Expected exactly 1 undisclosed host finding for synthetic fixture');
    assert.deepEqual(findings[0], {
      file: 'src/services/syntheticUndisclosedVendor.ts',
      host: 'api.undisclosed-vendor.example',
    });
  });
});
