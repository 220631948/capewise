/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ParcelDetailActionsAndSuburbs.unit.test.ts
 * PURPOSE:
 *   Unit and contract tests verifying end-to-end parcel detail actions,
 *   live proximity computation, suburb slug hydration, /app/projects/new
 *   routing safety, and vector PDF dossier generation.
 *
 * RESPONSIBILITIES:
 *   - Verify parcelProximity coordinate validation (Null Island rejection) & distance extraction
 *   - Verify AreaDetailPage suburb slug normalization and matching
 *   - Verify buildDossierPdfDocument produces valid vector PDF bytes
 *   - Verify zero hardcoded priority/proximity placeholders remain in ParcelDetailPage
 *   - Verify route/query contracts in App.tsx, SuburbIndexPage, ValuationAppealsPage, LinkToProjectDialog
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite protecting wired parcel due-diligence workflows.
 *
 * KEY ELEMENTS:
 *   - extractNearestProximity, isValidCoordinate, formatDistanceMeters tests
 *   - normalizeAreaSlug, matchSuburbForAreaId tests
 *   - buildDossierPdfDocument PDF header check
 *   - Static contract assertions on page & dialog sources
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @/utils/parcelProximity
 *   - @/pages/app/AreaDetailPage
 *   - @/services/dossierPdfService
 *
 * DATA FLOW:
 *   Input: synthetic coordinates, placesNearby payloads, suburb lists, source files
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Initial creation alongside parcel detail actions & suburb hydration work.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isValidCoordinate,
  haversineDistanceMeters,
  formatDistanceMeters,
  extractNearestProximity,
} from '@/utils/parcelProximity';
import { normalizeAreaSlug, matchSuburbForAreaId } from '@/pages/app/AreaDetailPage';
import { toAreaSlug, extractSuburbLabelFromHit } from '@/utils/areaSlug';
import { fetchSuburbForAreaId } from '@/utils/suburbLookup';
import { buildDossierPdfDocument } from '@/services/dossierPdfService';
import type { SuburbListItem } from '@/types/suburb';

const ROOT = process.cwd();

test('parcelProximity: rejects Null Island and invalid coordinates', () => {
  assert.equal(isValidCoordinate(0, 0), false);
  assert.equal(isValidCoordinate(Number.NaN, 18.42), false);
  assert.equal(isValidCoordinate(-91, 18.42), false);
  assert.equal(isValidCoordinate(-33.92, 181), false);
  assert.equal(isValidCoordinate(-33.9249, 18.4241), true);
});

test('parcelProximity: formats distances and extracts nearest transit and safety places', () => {
  assert.equal(formatDistanceMeters(420.4), '420m');
  assert.equal(formatDistanceMeters(1250), '1.3km');

  const origin = { lat: -33.9249, lng: 18.4241 };
  const places = [
    {
      id: 'p-far-bus',
      displayName: { text: 'Farther MyCiTi Station' },
      primaryType: 'bus_station',
      location: { latitude: -33.935, longitude: 18.4241 },
    },
    {
      id: 'p-near-bus',
      displayName: { text: 'Civic Centre MyCiTi' },
      primaryType: 'transit_station',
      location: { latitude: -33.9219, longitude: 18.4241 },
    },
    {
      id: 'p-police',
      displayName: { text: 'Cape Town Central SAPS' },
      primaryType: 'police',
      location: { latitude: -33.928, longitude: 18.428 },
    },
    {
      id: 'p-null-island',
      displayName: { text: 'Invalid Null Island Police' },
      primaryType: 'police',
      location: { latitude: 0, longitude: 0 },
    },
  ];

  const summary = extractNearestProximity(places, origin);
  assert.ok(summary.transit !== null);
  assert.equal(summary.transit.name, 'Civic Centre MyCiTi');
  assert.ok(summary.transit.distanceMeters < 400);

  assert.ok(summary.safety !== null);
  assert.equal(summary.safety.name, 'Cape Town Central SAPS');
  assert.ok(summary.safety.distanceMeters > 400 && summary.safety.distanceMeters < 600);

  // Empty places yields nulls (never fabricated distances)
  const emptySummary = extractNearestProximity([], origin);
  assert.equal(emptySummary.transit, null);
  assert.equal(emptySummary.safety, null);

  // Null Island origin yields nulls
  const nullOriginSummary = extractNearestProximity(places, { lat: 0, lng: 0 });
  assert.equal(nullOriginSummary.transit, null);
  assert.equal(nullOriginSummary.safety, null);

  // Haversine sanity check (~111m per 0.001 deg lat)
  const dist = haversineDistanceMeters({ lat: -33.92, lng: 18.42 }, { lat: -33.921, lng: 18.42 });
  assert.ok(dist > 100 && dist < 120);
});

test('AreaDetailPage: normalizes slugs and matches live suburbs case-insensitively', () => {
  assert.equal(normalizeAreaSlug('sea-point'), 'sea point');
  assert.equal(normalizeAreaSlug('Sea%20Point'), 'Sea Point');
  assert.equal(normalizeAreaSlug('camps-bay'), 'camps bay');

  const sampleSuburbs: SuburbListItem[] = [
    {
      suburb: 'SEA POINT',
      medianValueZar: 6200000,
      zarPerSqm: 42000,
      propertyCount: 3420,
      valueChangePct: 14.2,
      provenanceBadge: 'GV2025',
    },
    {
      suburb: 'SEA POINT EAST',
      medianValueZar: 5100000,
      zarPerSqm: 38000,
      propertyCount: 410,
      valueChangePct: 11.5,
      provenanceBadge: 'GV2025',
    },
  ];

  const exact = matchSuburbForAreaId('sea-point', sampleSuburbs);
  assert.equal(exact?.suburb, 'SEA POINT');

  const encoded = matchSuburbForAreaId('Sea%20Point', sampleSuburbs);
  assert.equal(encoded?.suburb, 'SEA POINT');

  const missing = matchSuburbForAreaId('nonexistent-suburb', sampleSuburbs);
  assert.equal(missing, null);

  // Round-trip via toAreaSlug including hyphenated suburbs
  assert.equal(toAreaSlug('SEA POINT'), 'sea-point');
  assert.equal(toAreaSlug('BO-KAAP'), 'bo-kaap');
  const hyphenSuburbs: SuburbListItem[] = [
    {
      suburb: 'BO-KAAP',
      medianValueZar: 4500000,
      zarPerSqm: 39000,
      propertyCount: 520,
      valueChangePct: 9.8,
      provenanceBadge: 'GV2025',
    },
  ];
  assert.equal(matchSuburbForAreaId(toAreaSlug('BO-KAAP'), hyphenSuburbs)?.suburb, 'BO-KAAP');
  assert.equal(
    extractSuburbLabelFromHit({ allotmentArea: 'Sea Point & Camps Bay (Atlantic Seaboard)' }),
    'Sea Point & Camps Bay'
  );
  assert.equal(extractSuburbLabelFromHit({ suburb: 'Cape Town' }), null);
});

test('dossierPdfService: buildDossierPdfDocument generates valid PDF bytes', async () => {
  const bytes = await buildDossierPdfDocument({
    erfNumber: '1029',
    suburb: 'Retreat',
    coordinates: [18.4725, -34.0542],
    zoningCode: 'SR1',
    extentM2: 380,
    municipalValuationZar: 1850000,
  });

  assert.ok(bytes instanceof Uint8Array);
  assert.ok(bytes.length > 500, 'Expected non-trivial PDF output');
  const header = Buffer.from(bytes.slice(0, 5)).toString('ascii');
  assert.equal(header, '%PDF-');
});

test('suburbLookup: fetchSuburbForAreaId queries /api/suburbs and matches live suburb', async () => {
  const requestedUrls: string[] = [];
  const mockFetch = (async (input: RequestInfo | URL) => {
    requestedUrls.push(String(input));
    return new Response(
      JSON.stringify({
        source: 'CoCT GV2025',
        suburbs: [
          {
            suburb: 'SEA POINT',
            medianValueZar: 6200000,
            zarPerSqm: 42000,
            propertyCount: 3420,
            valueChangePct: 14.2,
            provenanceBadge: 'GV2025',
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  const result = await fetchSuburbForAreaId('sea-point', { fetchFn: mockFetch });
  assert.equal(requestedUrls.length, 1);
  assert.ok(requestedUrls[0].startsWith('/api/suburbs?'));
  assert.ok(requestedUrls[0].includes('search=sea+point'));
  assert.equal(result.suburb?.suburb, 'SEA POINT');
  assert.equal(result.source, 'CoCT GV2025');
});

test('ParcelDetailPage, AreaDetailPage, App, SuburbIndexPage, ValuationAppealsPage & LinkToProjectDialog contracts', () => {
  const parcelSrc = fs.readFileSync(path.join(ROOT, 'src/pages/app/ParcelDetailPage.tsx'), 'utf8');
  const areaSrc = fs.readFileSync(path.join(ROOT, 'src/pages/app/AreaDetailPage.tsx'), 'utf8');
  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  const suburbSrc = fs.readFileSync(path.join(ROOT, 'src/pages/app/SuburbIndexPage.tsx'), 'utf8');
  const appealsSrc = fs.readFileSync(path.join(ROOT, 'src/pages/app/ValuationAppealsPage.tsx'), 'utf8');
  const dialogSrc = fs.readFileSync(path.join(ROOT, 'src/components/workspace/LinkToProjectDialog.tsx'), 'utf8');

  // Zero hardcoded priority or proximity placeholders
  assert.equal(parcelSrc.includes('Enterprise Asset'), false);
  assert.equal(parcelSrc.includes('Priority: High'), false);
  assert.equal(parcelSrc.includes('MyCiTi Stop (450m)'), false);
  assert.equal(parcelSrc.includes('SAPS Station (1.2km)'), false);
  assert.equal(parcelSrc.includes('Download OSINT Report'), false);

  // Wired actions and breadcrumb in ParcelDetailPage
  assert.ok(parcelSrc.includes('LinkToProjectDialog'));
  assert.ok(parcelSrc.includes('Download Feasibility Dossier'));
  assert.ok(parcelSrc.includes('buildDossierPdfDocument'));
  assert.ok(parcelSrc.includes('/app/appeals?erf='));
  assert.ok(parcelSrc.includes('/app/suburbs?search='));
  assert.ok(parcelSrc.includes('/api/maps/placesNearby'));

  // AreaDetailPage hydrates via shared fetchSuburbForAreaId, points breadcrumb to /app/suburbs,
  // links to /app/map?allotmentArea=, and wires useBookmarks + useProjects + LinkToProjectDialog
  assert.ok(areaSrc.includes('fetchSuburbForAreaId'));
  assert.ok(areaSrc.includes('LinkToProjectDialog'));
  assert.ok(areaSrc.includes('to="/app/suburbs"'));
  assert.ok(areaSrc.includes('/app/map?allotmentArea='));
  assert.ok(areaSrc.includes('useBookmarks'));
  assert.ok(areaSrc.includes('useProjects'));
  assert.ok(areaSrc.includes('/app/projects/'));

  // OmniSearchPalette offers direct /app/areas/:slug navigation alongside map focus
  const omniSrc = fs.readFileSync(path.join(ROOT, 'src/components/search/OmniSearchPalette.tsx'), 'utf8');
  assert.ok(omniSrc.includes('/app/areas/${toAreaSlug('));
  assert.ok(omniSrc.includes('/app/map?allotmentArea='));

  // /app/projects/new registered before projects/:projectId
  const newRouteIdx = appSrc.indexOf('path="projects/new"');
  const detailRouteIdx = appSrc.indexOf('path="projects/:projectId"');
  assert.ok(newRouteIdx !== -1, 'Expected projects/new route in App.tsx');
  assert.ok(detailRouteIdx !== -1, 'Expected projects/:projectId route in App.tsx');
  assert.ok(newRouteIdx < detailRouteIdx, 'projects/new must be registered before projects/:projectId');

  // Query param wiring in SuburbIndexPage and ValuationAppealsPage
  assert.ok(suburbSrc.includes("searchParams.get('search')"));
  assert.ok(appealsSrc.includes("searchParams.get('erf')"));

  // WCAG 2.2 AA dialog invariants in LinkToProjectDialog (delegated to shared Dialog primitives)
  assert.ok(dialogSrc.includes("from '@/components/ui/Dialog'"));
  assert.ok(dialogSrc.includes('<Dialog '));
  assert.ok(dialogSrc.includes('<DialogContent'));
  assert.ok(dialogSrc.includes('min-h-[44px]'));
});
