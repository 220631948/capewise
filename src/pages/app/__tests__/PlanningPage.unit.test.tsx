/**
 * ============================================================
 * FILE: src/pages/app/__tests__/PlanningPage.unit.test.tsx
 * PURPOSE:
 *   Unit and regression tests for PlanningPage.tsx and PlanningErfCombobox.tsx:
 *   - EPSG:4326 & Null Island coordinate validation helpers
 *   - Active centroid resolution & DEMO parcel detection
 *   - Wiring of reloadNonce Retry, ?erf= / ?suburb= URL sync,
 *     useSuburbDirectory dynamic suburbs, and removal of hardcoded
 *     Retreat CHC / [18.4720, -34.0580] leaks.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  hasValidParcelCoords,
  isDemoFixtureParcel,
  getParcelProvenanceLabel,
} from '@/components/planning/PlanningErfCombobox';
import type { ParcelRecord } from '@/types/domain';

const PLANNING_PAGE_PATH = path.resolve(process.cwd(), 'src/pages/app/PlanningPage.tsx');
const WORKSPACE_HOOK_PATH = path.resolve(process.cwd(), 'src/hooks/usePlanningWorkspace.ts');
const COMBOBOX_PATH = path.resolve(process.cwd(), 'src/components/planning/PlanningErfCombobox.tsx');

test('hasValidParcelCoords accepts valid Cape Town EPSG:4326 coordinates and rejects Null Island / invalid coords', () => {
  const validParcel = { id: 'erf-1', center: { lng: 18.4241, lat: -33.9249 } } as ParcelRecord;
  const nullIsland = { id: 'erf-0', center: { lng: 0, lat: 0 } } as ParcelRecord;
  const outOfRange = { id: 'erf-bad', center: { lng: 200, lat: -33.92 } } as ParcelRecord;
  const nanCoords = { id: 'erf-nan', center: { lng: NaN, lat: -33.92 } } as ParcelRecord;
  const missingCenter = { id: 'erf-none' } as ParcelRecord;

  assert.equal(hasValidParcelCoords(validParcel), true);
  assert.equal(hasValidParcelCoords(nullIsland), false);
  assert.equal(hasValidParcelCoords(outOfRange), false);
  assert.equal(hasValidParcelCoords(nanCoords), false);
  assert.equal(hasValidParcelCoords(missingCenter), false);
});

test('isDemoFixtureParcel and getParcelProvenanceLabel distinguish DEMO fixtures from live parcels', () => {
  assert.equal(isDemoFixtureParcel({ id: 'wcgp-retreat-123', status: 'live' }), true);
  assert.equal(isDemoFixtureParcel({ id: 'erf-456', status: 'demo' }), true);
  assert.equal(isDemoFixtureParcel({ id: 'erf-456', status: 'live' }), false);

  assert.deepEqual(getParcelProvenanceLabel({ id: 'wcgp-retreat-123' }), { label: 'DEMO', isDemo: true });
  assert.deepEqual(getParcelProvenanceLabel({ id: 'erf-456', status: 'live' }), {
    label: 'LIVE CADASTRE',
    isDemo: false,
  });
});

test('PlanningPage removes hardcoded Retreat CHC catchment and Retreat fallback coordinates', () => {
  const source = fs.readFileSync(PLANNING_PAGE_PATH, 'utf8');

  assert.equal(
    source.includes('Retreat CHC catchment'),
    false,
    'PlanningPage must not hardcode "Retreat CHC catchment"',
  );
  assert.equal(
    source.includes('[18.4720, -34.0580]'),
    false,
    'PlanningPage must not hardcode Retreat map coordinates [18.4720, -34.0580]',
  );
  assert.equal(
    source.includes('[18.472, -34.058]'),
    false,
    'PlanningPage must not hardcode Retreat map coordinates [18.472, -34.058]',
  );
});

test('PlanningPage wires live Erf search, DEMO badge, URL query sync, dynamic suburbs, and Retry reloadNonce', () => {
  const source = fs.readFileSync(PLANNING_PAGE_PATH, 'utf8');
  const hookSource = fs.readFileSync(WORKSPACE_HOOK_PATH, 'utf8');

  assert.ok(source.includes('PlanningErfCombobox'), 'PlanningPage must render PlanningErfCombobox');
  assert.ok(source.includes('useSuburbDirectory'), 'PlanningPage must load live suburbs via useSuburbDirectory');
  assert.ok(source.includes('usePlanningWorkspace'), 'PlanningPage must use unified usePlanningWorkspace hook');
  assert.ok(source.includes('onClick={retry}'), 'Retry button must invoke retry from usePlanningWorkspace');
  assert.ok(hookSource.includes('reloadNonce'), 'usePlanningWorkspace must track reloadNonce for Retry');
  assert.ok(
    hookSource.includes('setReloadNonce((n) => n + 1)'),
    'Retry trigger must increment reloadNonce to re-run workspace loader effect',
  );
  assert.ok(hookSource.includes("searchParams.get('erf')"), 'usePlanningWorkspace must read ?erf= query param');
  assert.ok(hookSource.includes("searchParams.get('suburb')"), 'usePlanningWorkspace must read ?suburb= query param');
  assert.ok(source.includes('isDemoFixtureParcel'), 'PlanningPage must detect fallback DEMO parcels');
  assert.ok(source.includes('parcelProvenance'), 'PlanningPage must render provenance / DEMO badge for active parcel');
});

test('PlanningErfCombobox uses useErfSearch with WCAG 2.2 AA combobox semantics and 44px touch targets', () => {
  const source = fs.readFileSync(COMBOBOX_PATH, 'utf8');

  assert.ok(source.includes('useErfSearch'), 'PlanningErfCombobox must use useErfSearch');
  assert.ok(source.includes('role="combobox"'), 'Input must expose role="combobox"');
  assert.ok(source.includes('role="listbox"'), 'Dropdown must expose role="listbox"');
  assert.ok(source.includes('aria-live="polite"'), 'Status updates must use polite live region');
  assert.ok(source.includes('min-h-[44px]'), 'Interactive controls must meet 44px WCAG 2.2 AA touch target');
});
