/**
 * ============================================================
 * FILE: src/pages/app/__tests__/MapPageFocusErfGuard.unit.test.ts
 * PURPOSE:
 *   Unit tests for defensive map handoff state guards in MapPage.tsx and
 *   regression contract assertions for BookmarksPage, DealDossierDrawer,
 *   DealsPage, and WatchlistAlertsPopover.
 *
 * RESPONSIBILITIES:
 *   - Verify empty focusErf IDs and missing IDs never resolve to demo fixture wcgp-1029
 *   - Verify bare string focusErf payloads route to queryErfNumber (and blank strings are ignored)
 *   - Verify short numeric IDs and non-wcgp IDs never match CADASTRE_PARCELS_STORE by suffix
 *   - Verify explicit wcgp- demo fixtures hydrate missing fields while preserving caller metadata
 *   - Verify static handoff contracts across MapPage, BookmarksPage, DealDossierDrawer, DealsPage
 *
 * ARCHITECTURE ROLE:
 *   Focused regression suite for /app/map router state handoff guards.
 *   Runs via: npx tsx --test src/pages/app/__tests__/MapPageFocusErfGuard.unit.test.ts
 *
 * KEY ELEMENTS:
 *   - resolveFocusErfHandoff unit assertions
 *   - Static source contract assertions for broken caller regressions
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @/pages/app/MapPage (resolveFocusErfHandoff)
 *
 * DATA FLOW:
 *   Input: synthetic router state focusErf payloads and source files
 *   Output: pass/fail assertions on handoff resolution
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created alongside defensive focusErf handoff guards.
 *
 * AI AGENT NOTES:
 *   - Never relax the negative assertions for wcgp-1029 or Cafda Village fallback.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { resolveFocusErfHandoff } from '@/pages/app/MapPage';
import { buildCameraHandoff, resolveMapHandoff } from '@/lib/mapNavigationState';

test('bare string focusErf routes to queryErfNumber and ignores blank strings', () => {
  assert.deepEqual(resolveFocusErfHandoff('12345'), {
    kind: 'queryErfNumber',
    erfNumber: '12345',
  });
  assert.deepEqual(resolveFocusErfHandoff('  ERF-9981  '), {
    kind: 'queryErfNumber',
    erfNumber: 'ERF-9981',
  });
  assert.deepEqual(resolveFocusErfHandoff(''), { kind: 'ignore' });
  assert.deepEqual(resolveFocusErfHandoff('   '), { kind: 'ignore' });
});

test('non-object focusErf payloads are safely ignored', () => {
  assert.deepEqual(resolveFocusErfHandoff(null), { kind: 'ignore' });
  assert.deepEqual(resolveFocusErfHandoff(undefined), { kind: 'ignore' });
  assert.deepEqual(resolveFocusErfHandoff(1029), { kind: 'ignore' });
  assert.deepEqual(resolveFocusErfHandoff(['wcgp-1029']), { kind: 'ignore' });
});

test('empty or missing focusErf IDs never match demo fixture wcgp-1029', () => {
  const bookmarkLike = { center: { lng: 18.4241, lat: -33.9249 } };
  const res1 = resolveFocusErfHandoff(bookmarkLike);
  assert.equal(res1.kind, 'focusErf');
  if (res1.kind === 'focusErf') {
    assert.notEqual(res1.parcel.id, 'wcgp-1029');
    assert.equal(res1.parcel.suburb, undefined);
    assert.deepEqual(res1.parcel.center, { lng: 18.4241, lat: -33.9249 });
  }

  const emptyIdPayload = { id: '', erfNumber: '', address: 'Custom Pin' };
  const res2 = resolveFocusErfHandoff(emptyIdPayload);
  assert.equal(res2.kind, 'focusErf');
  if (res2.kind === 'focusErf') {
    assert.equal(res2.parcel.id, '');
    assert.notEqual(res2.parcel.id, 'wcgp-1029');
    assert.equal(res2.parcel.address, 'Custom Pin');
    assert.equal(res2.parcel.suburb, undefined);
  }
});

test('short numeric and non-wcgp IDs never match CADASTRE_PARCELS_STORE by suffix', () => {
  for (const candidateId of ['9', '29', '1029', 'cct-1029', 'erf-29', '2045']) {
    const res = resolveFocusErfHandoff({
      id: candidateId,
      erfNumber: candidateId,
      suburb: 'Sea Point',
    });
    assert.equal(res.kind, 'focusErf');
    if (res.kind === 'focusErf') {
      assert.equal(res.parcel.id, candidateId, `Expected ${candidateId} not to be hijacked`);
      assert.notEqual(res.parcel.id, 'wcgp-1029');
      assert.equal(res.parcel.suburb, 'Sea Point');
    }
  }
});

test('explicit wcgp- demo fixture hydrates missing fields while preserving caller-supplied metadata', () => {
  const res = resolveFocusErfHandoff({
    id: 'wcgp-1029',
    suburb: 'Caller Suburb',
    zoning: 'GR4',
    areaSqm: 810,
    properties: {
      SUBURB: 'Caller Suburb',
      customTag: 'preserved',
    },
  });

  assert.equal(res.kind, 'focusErf');
  if (res.kind === 'focusErf') {
    assert.equal(res.parcel.id, 'wcgp-1029');
    // Preserved caller-supplied fields
    assert.equal(res.parcel.suburb, 'Caller Suburb');
    assert.equal(res.parcel.zoning, 'GR4');
    assert.equal(res.parcel.areaSqm, 810);
    assert.equal((res.parcel.properties as Record<string, unknown>)?.SUBURB, 'Caller Suburb');
    assert.equal((res.parcel.properties as Record<string, unknown>)?.customTag, 'preserved');
    // Hydrated missing fields from wcgp-1029 fixture
    assert.equal(res.parcel.erfNumber, '1029');
    assert.equal(res.parcel.municipality, 'City of Cape Town');
    assert.ok(res.parcel.center);
    assert.ok(res.parcel.geometry);
  }
});

test('buildCameraHandoff constructs typed camera handoff state without focusErf or demo fallback', () => {
  const handoff = buildCameraHandoff({
    center: [18.4241, -33.9249],
    zoom: 16,
    activateLayers: ['cadastre', 'zoning'],
  });

  assert.deepEqual(handoff, {
    mapHandoff: {
      mode: 'camera',
      center: [18.4241, -33.9249],
      zoom: 16,
    },
    activateLayers: ['cadastre', 'zoning'],
  });
  assert.equal('focusErf' in handoff, false);

  const resolved = resolveMapHandoff(handoff);
  assert.deepEqual(resolved.intent, {
    mode: 'camera',
    center: [18.4241, -33.9249],
    zoom: 16,
  });
  assert.deepEqual(resolved.activateLayers, ['cadastre', 'zoning']);

  // Invalid zoom values are omitted rather than forwarded
  const withoutInvalidZoom = buildCameraHandoff({
    center: [18.4241, -33.9249],
    zoom: 99,
  });
  assert.deepEqual(withoutInvalidZoom, {
    mapHandoff: {
      mode: 'camera',
      center: [18.4241, -33.9249],
    },
  });
});

test('map handoff callers and MapPage guards satisfy regression contracts', () => {
  const mapPageSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/app/MapPage.tsx'), 'utf8');
  assert.equal(mapPageSrc.includes('p.id.endsWith(cleanId)'), false);
  assert.ok(mapPageSrc.includes('resolveFocusErfHandoff('));
  assert.ok(mapPageSrc.includes("title: 'Parcel not found'"));

  const bookmarksSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/app/BookmarksPage.tsx'), 'utf8');
  assert.equal(bookmarksSrc.includes('focusErf'), false);
  assert.ok(bookmarksSrc.includes('buildCameraHandoff'));
  assert.ok(bookmarksSrc.includes('buildMapShareUrl'));

  const dossierSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/deals/dossier/DealDossierDrawer.tsx'),
    'utf8',
  );
  assert.equal(dossierSrc.includes('focusErf: deal.parcelId'), false);
  assert.ok(dossierSrc.includes('queryErfNumber: deal.parcelId'));
  assert.ok(dossierSrc.includes('targetCoordinates'));

  const dealsSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/app/DealsPage.tsx'), 'utf8');
  assert.equal(dealsSrc.includes('p.id.endsWith(cleanId)'), false);
  assert.equal(dealsSrc.includes("allotmentArea: 'Cafda Village, Retreat'"), false);
  assert.equal(dealsSrc.includes('18.4720'), false);
  assert.ok(dealsSrc.includes('queryErfNumber: cleanId || deal.parcelId'));
});
