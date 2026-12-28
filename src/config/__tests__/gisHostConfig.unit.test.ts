/**
 * ============================================================
 * FILE: src/config/__tests__/gisHostConfig.unit.test.ts
 * PURPOSE:
 *   Unit tests for centralized CoCT GIS host selection, environment overrides,
 *   failover URL ordering, zero-dependency bundle boundaries, and static
 *   enforcement that no runtime GIS endpoint hardcodes esapqa.capetown.gov.za.
 *
 * RESPONSIBILITIES:
 *   - Verify citymaps.capetown.gov.za is primary and esapqa.capetown.gov.za is fallback
 *   - Verify COCT_GIS_PRIMARY_HOST / COCT_GIS_FALLBACK_HOST environment overrides
 *   - Verify buildCoctFailoverUrls orders primary -> fallback and leaves non-CoCT URLs intact
 *   - Verify zero runtime GIS URLs in server.ts and src/ hardcode https://esapqa.capetown.gov.za
 *   - Verify COCT_COMMERCIAL_CLEARANCE_APPROVED remains false
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ../gisHostConfig, ../cctOpenDataConfig, ../complianceFlags
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  COCT_PRIMARY_GIS_HOSTNAME,
  COCT_FALLBACK_GIS_HOSTNAME,
  DEFAULT_COCT_PRIMARY_GIS_HOST,
  DEFAULT_COCT_FALLBACK_GIS_HOST,
  getCoctGisHosts,
  resolveCoctGisUrl,
  isCoctGisUrl,
  buildCoctFailoverUrls,
} from '../gisHostConfig';
import { CCT_OPEN_DATA_CONFIG } from '../cctOpenDataConfig';
import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '../complianceFlags';

const ORIGINAL_PRIMARY = process.env.COCT_GIS_PRIMARY_HOST;
const ORIGINAL_FALLBACK = process.env.COCT_GIS_FALLBACK_HOST;
const ORIGINAL_VITE_PRIMARY = process.env.VITE_COCT_GIS_PRIMARY_HOST;
const ORIGINAL_VITE_FALLBACK = process.env.VITE_COCT_GIS_FALLBACK_HOST;

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (entry === '__tests__' || entry === 'node_modules') continue;
      walkFiles(full, out);
    } else if (/\.(ts|tsx|js|mjs)$/.test(entry) && !entry.includes('.test.')) {
      out.push(full);
    }
  }
  return out;
}

describe('gisHostConfig — centralized CoCT host selection and failover', () => {
  afterEach(() => {
    if (ORIGINAL_PRIMARY === undefined) delete process.env.COCT_GIS_PRIMARY_HOST;
    else process.env.COCT_GIS_PRIMARY_HOST = ORIGINAL_PRIMARY;

    if (ORIGINAL_FALLBACK === undefined) delete process.env.COCT_GIS_FALLBACK_HOST;
    else process.env.COCT_GIS_FALLBACK_HOST = ORIGINAL_FALLBACK;

    if (ORIGINAL_VITE_PRIMARY === undefined) delete process.env.VITE_COCT_GIS_PRIMARY_HOST;
    else process.env.VITE_COCT_GIS_PRIMARY_HOST = ORIGINAL_VITE_PRIMARY;

    if (ORIGINAL_VITE_FALLBACK === undefined) delete process.env.VITE_COCT_GIS_FALLBACK_HOST;
    else process.env.VITE_COCT_GIS_FALLBACK_HOST = ORIGINAL_VITE_FALLBACK;
  });

  it('defaults to citymaps.capetown.gov.za primary and esapqa.capetown.gov.za fallback', () => {
    delete process.env.COCT_GIS_PRIMARY_HOST;
    delete process.env.COCT_GIS_FALLBACK_HOST;
    delete process.env.VITE_COCT_GIS_PRIMARY_HOST;
    delete process.env.VITE_COCT_GIS_FALLBACK_HOST;

    assert.equal(COCT_PRIMARY_GIS_HOSTNAME, 'citymaps.capetown.gov.za');
    assert.equal(COCT_FALLBACK_GIS_HOSTNAME, 'esapqa.capetown.gov.za');
    assert.deepEqual(getCoctGisHosts(), [
      DEFAULT_COCT_PRIMARY_GIS_HOST,
      DEFAULT_COCT_FALLBACK_GIS_HOST,
    ]);
    assert.equal(
      resolveCoctGisUrl('/agsext/rest/services/Theme_Based/ODP_SPLIT_5/FeatureServer/6'),
      'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_5/FeatureServer/6'
    );
    assert.equal(
      CCT_OPEN_DATA_CONFIG.suburbWardsEndpoint,
      'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_5/FeatureServer/6'
    );
  });

  it('supports environment overrides and deduplicates identical hosts', () => {
    process.env.COCT_GIS_PRIMARY_HOST = 'https://gis-primary.capetown.gov.za/';
    process.env.COCT_GIS_FALLBACK_HOST = 'gis-fallback.capetown.gov.za';

    assert.deepEqual(getCoctGisHosts(), [
      'https://gis-primary.capetown.gov.za',
      'https://gis-fallback.capetown.gov.za',
    ]);
    assert.equal(
      resolveCoctGisUrl('agsext/rest/services/Theme_Based/ODP_SPLIT_3/FeatureServer/3'),
      'https://gis-primary.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_3/FeatureServer/3'
    );

    process.env.COCT_GIS_FALLBACK_HOST = 'https://gis-primary.capetown.gov.za';
    assert.deepEqual(getCoctGisHosts(), ['https://gis-primary.capetown.gov.za']);
  });

  it('builds ordered failover URLs for CoCT hosts and preserves non-CoCT URLs', () => {
    delete process.env.COCT_GIS_PRIMARY_HOST;
    delete process.env.COCT_GIS_FALLBACK_HOST;

    const coctUrls = buildCoctFailoverUrls(
      'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/1/query?f=geojson'
    );
    assert.deepEqual(coctUrls, [
      'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/1/query?f=geojson',
      'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/1/query?f=geojson',
    ]);

    assert.equal(isCoctGisUrl('https://citymaps.capetown.gov.za/agsext/rest/services'), true);
    assert.equal(isCoctGisUrl('https://esapqa.capetown.gov.za/agsext/rest/services'), true);
    assert.equal(isCoctGisUrl('https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services'), false);

    const arcgisOnlineUrl =
      'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0/query?f=geojson';
    assert.deepEqual(buildCoctFailoverUrls(arcgisOnlineUrl), [arcgisOnlineUrl]);
  });

  it('keeps gisHostConfig.ts and cctOpenDataConfig.ts free of turf/maplibre/react imports', () => {
    const repoRoot = resolve(process.cwd());
    for (const relPath of ['src/config/gisHostConfig.ts', 'src/config/cctOpenDataConfig.ts']) {
      const content = readFileSync(join(repoRoot, relPath), 'utf8');
      assert.doesNotMatch(content, /from\s+['"]@turf\//, `${relPath} must not import @turf/*`);
      assert.doesNotMatch(content, /from\s+['"]maplibre-gl['"]/, `${relPath} must not import maplibre-gl`);
      assert.doesNotMatch(content, /from\s+['"]react['"]/, `${relPath} must not import react`);
    }
  });

  it('enforces zero hardcoded https://esapqa.capetown.gov.za runtime endpoints in server.ts and src/', () => {
    const repoRoot = resolve(process.cwd());
    const runtimeFiles = [join(repoRoot, 'server.ts'), ...walkFiles(join(repoRoot, 'src'))];
    const violations: string[] = [];

    for (const filePath of runtimeFiles) {
      const content = readFileSync(filePath, 'utf8');
      const urlMatches = content.match(/https?:\/\/[^\s'"`<>)]+/g) ?? [];
      const hasHardcodedFallbackHost = urlMatches.some((rawUrl) => {
        try {
          return new URL(rawUrl).hostname === COCT_FALLBACK_GIS_HOSTNAME;
        } catch {
          return false;
        }
      });
      if (hasHardcodedFallbackHost) {
        violations.push(filePath.replace(`${repoRoot}/`, ''));
      }
    }

    assert.deepEqual(
      violations,
      [],
      `Found hardcoded https://esapqa.capetown.gov.za runtime URLs in: ${violations.join(', ')}`
    );
  });

  it('preserves COCT_COMMERCIAL_CLEARANCE_APPROVED = false compliance flag', () => {
    assert.equal(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);
  });
});
