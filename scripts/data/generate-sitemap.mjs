/**
 * ============================================================
 * FILE: scripts/data/generate-sitemap.mjs
 * PURPOSE:
 *   Generates public/sitemap.xml with all static public CapeWise routes
 *   (including /suburbs, /rates, /verify, /sources) plus indexable
 *   /suburbs/:suburbSlug profile URLs for Cape Town suburbs.
 *
 * RESPONSIBILITIES:
 *   - Read official Cape Town suburb names from public/data/suburb-choropleth.geojson
 *     (or live CoCT GV2025 valuation roll when invoked with --live)
 *   - Normalize suburb names into canonical /suburbs/:suburbSlug URLs matching toAreaSlug
 *   - Deduplicate, sort deterministically, XML-escape, and write public/sitemap.xml
 *
 * ARCHITECTURE ROLE:
 *   Build-time SEO data pipeline script invoked via `npm run data:sitemap`.
 *
 * KEY ELEMENTS:
 *   - toSuburbSlug(name)
 *   - buildSitemapXml(suburbNames, options)
 *   - loadSuburbsFromChoropleth(geojsonPath)
 *   - main()
 *
 * DEPENDENCIES:
 *   - node:fs/promises, node:path, node:url
 *
 * DATA FLOW:
 *   Input: public/data/suburb-choropleth.geojson (or --live CoCT GV2025 FeatureServer)
 *   Output: public/sitemap.xml
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation to publish /suburbs and generated
 *     /suburbs/:suburbSlug URLs in public/sitemap.xml.
 *
 * AI AGENT NOTES:
 *   - Keep slug formatting aligned with toAreaSlug() in src/utils/areaSlug.ts.
 *   - Default offline mode reads public/data/suburb-choropleth.geojson so CI and
 *     local builds remain deterministic without external network dependencies.
 * ============================================================
 */

import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '../..');
const DEFAULT_GEOJSON_PATH = resolve(REPO_ROOT, 'public/data/suburb-choropleth.geojson');
const DEFAULT_OUTPUT_PATH = resolve(REPO_ROOT, 'public/sitemap.xml');

export const CANONICAL_ORIGIN = 'https://capewise.co.za';

const LIVE_VALUATION_QUERY_URL =
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services' +
  '/Valuations_Suburbs_for_2022_and_2025/FeatureServer/0/query?where=1%3D1&outFields=OFFICIAL_SUBURB&returnGeometry=false&f=json';

export const STATIC_SITEMAP_ENTRIES = [
  { path: '/', lastmod: '2026-12-28', changefreq: 'daily', priority: '1.0' },
  { path: '/app/map', lastmod: '2026-12-28', changefreq: 'daily', priority: '0.9' },
  { path: '/suburbs', lastmod: '2026-12-28', changefreq: 'weekly', priority: '0.9' },
  { path: '/rates', lastmod: '2026-12-29', changefreq: 'weekly', priority: '0.9' },
  { path: '/sources', lastmod: '2026-10-07', changefreq: 'weekly', priority: '0.8' },
  { path: '/sources/cct_open_data_portal', lastmod: '2026-10-07', changefreq: 'weekly', priority: '0.7' },
  { path: '/sources/google_maps_platform', lastmod: '2026-10-07', changefreq: 'weekly', priority: '0.7' },
  { path: '/sources/google_street_view', lastmod: '2026-10-07', changefreq: 'weekly', priority: '0.7' },
  { path: '/sources/google_solar_api', lastmod: '2026-10-07', changefreq: 'weekly', priority: '0.7' },
  { path: '/verify', lastmod: '2026-12-29', changefreq: 'weekly', priority: '0.8' },
  { path: '/pilot', lastmod: '2026-12-29', changefreq: 'monthly', priority: '0.7' },
  { path: '/support', lastmod: '2026-12-29', changefreq: 'monthly', priority: '0.7' },
  { path: '/sign-in', lastmod: '2026-10-07', changefreq: 'monthly', priority: '0.5' },
  { path: '/sign-up', lastmod: '2026-10-07', changefreq: 'monthly', priority: '0.5' },
  { path: '/register-tenant', lastmod: '2026-10-07', changefreq: 'monthly', priority: '0.5' },
  { path: '/cadastral-mapping-cape-town', lastmod: '2026-12-29', changefreq: 'monthly', priority: '0.7' },
  { path: '/zoning-screening-cape-town', lastmod: '2026-11-10', changefreq: 'monthly', priority: '0.7' },
  { path: '/municipal-rates-modelling-cape-town', lastmod: '2026-12-29', changefreq: 'monthly', priority: '0.7' },
  { path: '/property-intelligence-cape-town', lastmod: '2026-12-29', changefreq: 'monthly', priority: '0.7' },
];

/** Mirrors toAreaSlug() in src/utils/areaSlug.ts. */
export function toSuburbSlug(name) {
  const trimmed = String(name ?? '').trim().toLowerCase();
  if (!trimmed) return '';
  return encodeURIComponent(trimmed.replace(/\s+/g, '-'));
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildSitemapXml(suburbNames, options = {}) {
  const origin = options.origin ?? CANONICAL_ORIGIN;
  const suburbLastmod = options.suburbLastmod ?? '2026-12-28';

  const slugSet = new Set();
  for (const name of suburbNames) {
    const slug = toSuburbSlug(name);
    if (slug) {
      slugSet.add(slug);
    }
  }
  const sortedSlugs = [...slugSet].sort((a, b) => a.localeCompare(b));

  const entries = [
    ...STATIC_SITEMAP_ENTRIES,
    ...sortedSlugs.map((slug) => ({
      path: `/suburbs/${slug}`,
      lastmod: suburbLastmod,
      changefreq: 'weekly',
      priority: '0.7',
    })),
  ];

  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ];

  for (const entry of entries) {
    lines.push('  <url>');
    lines.push(`    <loc>${escapeXml(`${origin}${entry.path}`)}</loc>`);
    lines.push(`    <lastmod>${escapeXml(entry.lastmod)}</lastmod>`);
    lines.push(`    <changefreq>${escapeXml(entry.changefreq)}</changefreq>`);
    lines.push(`    <priority>${escapeXml(entry.priority)}</priority>`);
    lines.push('  </url>');
  }

  lines.push('</urlset>');
  lines.push('');
  return lines.join('\n');
}

export async function loadSuburbsFromChoropleth(geojsonPath = DEFAULT_GEOJSON_PATH) {
  const raw = await readFile(geojsonPath, 'utf8');
  const parsed = JSON.parse(raw);
  const features = Array.isArray(parsed?.features) ? parsed.features : [];
  const names = [];
  for (const feature of features) {
    const suburb = feature?.properties?.suburb;
    if (typeof suburb === 'string' && suburb.trim().length > 0) {
      names.push(suburb.trim());
    }
  }
  return names;
}

async function loadSuburbsFromLiveValuationRoll() {
  const response = await fetch(LIVE_VALUATION_QUERY_URL, {
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    throw new Error(`CoCT valuation roll returned HTTP ${response.status}`);
  }
  const data = await response.json();
  const features = Array.isArray(data?.features) ? data.features : [];
  return features
    .map((f) => f?.attributes?.OFFICIAL_SUBURB)
    .filter((name) => typeof name === 'string' && name.trim().length > 0)
    .map((name) => name.trim());
}

async function main() {
  const useLive = process.argv.includes('--live');
  let suburbNames;

  if (useLive) {
    try {
      suburbNames = await loadSuburbsFromLiveValuationRoll();
    } catch (err) {
      console.warn(
        `[generate-sitemap] Live valuation roll unavailable (${err instanceof Error ? err.message : String(err)}); falling back to choropleth dataset.`,
      );
      suburbNames = await loadSuburbsFromChoropleth();
    }
  } else {
    suburbNames = await loadSuburbsFromChoropleth();
  }

  const xml = buildSitemapXml(suburbNames);
  await writeFile(DEFAULT_OUTPUT_PATH, xml, 'utf8');

  const uniqueCount = new Set(suburbNames.map(toSuburbSlug).filter(Boolean)).size;
  console.log(
    `[generate-sitemap] Wrote ${DEFAULT_OUTPUT_PATH} (${STATIC_SITEMAP_ENTRIES.length} static + ${uniqueCount} suburb URLs).`,
  );
}

const isEntrypoint =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  main().catch((err) => {
    console.error('[generate-sitemap] Failed:', err);
    process.exit(1);
  });
}
