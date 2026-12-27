/**
 * ============================================================
 * FILE: src/components/map/rail/__tests__/savedWorkGeometry.unit.test.ts
 * PURPOSE:
 *   Unit tests for pure annotation focus target resolution and coordinate
 *   validation in `savedWorkGeometry.ts`.
 *
 * RESPONSIBILITIES:
 *   - Verify resolveAnnotationFocusTarget resolves inline GeoJSON geometry
 *     (Point, Polygon, serialized JSON) to EPSG:4326 [lng, lat]
 *   - Verify drawing-linked annotations resolve when loaded and return
 *     pending while drawings are still loading
 *   - Verify cached parcel fallback (by id and erfNumber) and Firestore
 *     parcel-lookup fallback when not cached
 *   - Verify Null Island [0, 0] and malformed geometries are rejected and
 *     fall through cleanly
 *   - Verify unanchored notes return status 'none'
 *
 * ARCHITECTURE ROLE:
 *   Pure Node unit test suite (tsx --test) with zero browser or Firebase
 *   dependencies, guarding cross-page and in-map focusAnnotation logic.
 *
 * KEY ELEMENTS:
 *   - resolveAnnotationFocusTarget tests across all 5 target statuses
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/components/map/rail/savedWorkGeometry
 *   - @/hooks/useAnnotations, @/hooks/useDrawings
 *
 * DATA FLOW:
 *   Input: Synthetic Cape Town WGS84 annotation, drawing, and parcel fixtures
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - Created alongside focusAnnotation router handoff wiring in MapPage.tsx
 *
 * AI AGENT NOTES:
 *   - All coordinates use EPSG:4326 [lng, lat] around Cape Town
 *   - Keep tests free of DOM and live Firestore dependencies
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveAnnotationFocusTarget,
  type AnnotationParcelCandidate,
} from '@/components/map/rail/savedWorkGeometry';
import type { Annotation } from '@/hooks/useAnnotations';
import type { Drawing } from '@/hooks/useDrawings';

function makeAnnotation(overrides: Partial<Annotation> = {}): Annotation {
  return {
    id: 'ann-1',
    ownerUid: 'user-1',
    projectId: null,
    parcelId: null,
    targetType: 'map',
    targetId: '',
    title: 'Site observation',
    body: 'Check setback along north boundary',
    geometry: null,
    sourceRefs: [],
    createdAt: null,
    updatedAt: null,
    ...overrides,
  };
}

function makeDrawing(overrides: Partial<Pick<Drawing, 'id' | 'geometry'>> = {}): Pick<Drawing, 'id' | 'geometry'> {
  return {
    id: 'draw-1',
    geometry: {
      type: 'Point',
      coordinates: [18.4241, -33.9249],
    },
    ...overrides,
  };
}

const CACHED_PARCELS: AnnotationParcelCandidate[] = [
  {
    id: 'wcgp-sea-point-101',
    erfNumber: '101',
    center: { lng: 18.3886, lat: -33.9165 },
  },
  {
    id: 'wcgp-null-island',
    erfNumber: '99999',
    center: { lng: 0, lat: 0 },
  },
];

describe('resolveAnnotationFocusTarget', () => {
  it('resolves inline GeoJSON Point geometry directly', () => {
    const annotation = makeAnnotation({
      geometry: { type: 'Point', coordinates: [18.4233, -33.9188] },
    });

    const result = resolveAnnotationFocusTarget(annotation, {
      drawings: [],
      isLoadingDrawings: false,
      parcels: CACHED_PARCELS,
    });

    assert.deepEqual(result, {
      status: 'coordinates',
      center: [18.4233, -33.9188],
      zoom: 16,
    });
  });

  it('resolves inline serialized GeoJSON Polygon geometry', () => {
    const polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [18.42, -33.92],
          [18.43, -33.92],
          [18.43, -33.93],
          [18.42, -33.93],
          [18.42, -33.92],
        ],
      ],
    };
    const annotation = makeAnnotation({
      geometry: JSON.stringify(polygon),
    });

    const result = resolveAnnotationFocusTarget(annotation);
    assert.equal(result.status, 'coordinates');
    if (result.status === 'coordinates') {
      assert.equal(result.zoom, 16);
      assert.ok(result.center[0] >= 18.42 && result.center[0] <= 18.43);
      assert.ok(result.center[1] <= -33.92 && result.center[1] >= -33.93);
    }
  });

  it('resolves linked drawing geometry when drawing is loaded', () => {
    const annotation = makeAnnotation({
      targetType: 'drawing',
      targetId: 'draw-1',
      geometry: null,
    });

    const result = resolveAnnotationFocusTarget(annotation, {
      drawings: [makeDrawing({ id: 'draw-1', geometry: { type: 'Point', coordinates: [18.41, -33.93] } })],
      isLoadingDrawings: false,
      parcels: CACHED_PARCELS,
    });

    assert.deepEqual(result, {
      status: 'coordinates',
      center: [18.41, -33.93],
      zoom: 16,
    });
  });

  it('returns pending when drawing-linked annotation has no inline geometry and drawings are loading', () => {
    const annotation = makeAnnotation({
      targetType: 'drawing',
      targetId: 'draw-pending',
      geometry: null,
    });

    const result = resolveAnnotationFocusTarget(annotation, {
      drawings: [],
      isLoadingDrawings: true,
      parcels: CACHED_PARCELS,
    });

    assert.deepEqual(result, { status: 'pending' });
  });

  it('returns none when drawing-linked annotation is missing after drawings finish loading', () => {
    const annotation = makeAnnotation({
      targetType: 'drawing',
      targetId: 'draw-missing',
      parcelId: null,
      geometry: null,
    });

    const result = resolveAnnotationFocusTarget(annotation, {
      drawings: [makeDrawing({ id: 'other-drawing' })],
      isLoadingDrawings: false,
      parcels: CACHED_PARCELS,
    });

    assert.deepEqual(result, { status: 'none' });
  });

  it('resolves cached parcel by parcelId', () => {
    const annotation = makeAnnotation({
      targetType: 'parcel',
      targetId: '',
      parcelId: 'wcgp-sea-point-101',
      geometry: null,
    });

    const result = resolveAnnotationFocusTarget(annotation, {
      drawings: [],
      isLoadingDrawings: false,
      parcels: CACHED_PARCELS,
    });

    assert.deepEqual(result, {
      status: 'parcel',
      parcel: CACHED_PARCELS[0],
      center: [18.3886, -33.9165],
      zoom: 17,
    });
  });

  it('resolves cached parcel by erfNumber in targetId', () => {
    const annotation = makeAnnotation({
      targetType: 'parcel',
      targetId: '101',
      parcelId: null,
      geometry: null,
    });

    const result = resolveAnnotationFocusTarget(annotation, {
      parcels: CACHED_PARCELS,
    });

    assert.deepEqual(result, {
      status: 'parcel',
      parcel: CACHED_PARCELS[0],
      center: [18.3886, -33.9165],
      zoom: 17,
    });
  });

  it('returns parcel-lookup when parcel is not in cached parcels', () => {
    const annotation = makeAnnotation({
      targetType: 'parcel',
      targetId: '45678',
      parcelId: null,
      geometry: null,
    });

    const result = resolveAnnotationFocusTarget(annotation, {
      parcels: CACHED_PARCELS,
    });

    assert.deepEqual(result, {
      status: 'parcel-lookup',
      parcelId: '45678',
    });
  });

  it('rejects Null Island [0, 0] inline geometry and falls through to linked drawing', () => {
    const annotation = makeAnnotation({
      targetType: 'drawing',
      targetId: 'draw-1',
      geometry: { type: 'Point', coordinates: [0, 0] },
    });

    const result = resolveAnnotationFocusTarget(annotation, {
      drawings: [makeDrawing({ id: 'draw-1', geometry: { type: 'Point', coordinates: [18.4241, -33.9249] } })],
      isLoadingDrawings: false,
    });

    assert.deepEqual(result, {
      status: 'coordinates',
      center: [18.4241, -33.9249],
      zoom: 16,
    });
  });

  it('rejects Null Island [0, 0] inline geometry and cached parcel with [0, 0] center', () => {
    const nullInline = makeAnnotation({
      targetType: 'map',
      targetId: '',
      geometry: { type: 'Point', coordinates: [0, 0] },
    });
    assert.deepEqual(resolveAnnotationFocusTarget(nullInline), { status: 'none' });

    const nullParcel = makeAnnotation({
      targetType: 'parcel',
      targetId: 'wcgp-null-island',
      geometry: null,
    });
    assert.deepEqual(
      resolveAnnotationFocusTarget(nullParcel, { parcels: CACHED_PARCELS }),
      { status: 'none' },
    );
  });

  it('rejects malformed inline geometry and returns none for unanchored notes', () => {
    const malformed = makeAnnotation({
      targetType: 'map',
      targetId: '',
      parcelId: null,
      geometry: '{not-valid-json',
    });
    assert.deepEqual(resolveAnnotationFocusTarget(malformed), { status: 'none' });

    const unanchored = makeAnnotation({
      targetType: 'saved-map',
      targetId: 'sm-1',
      parcelId: null,
      geometry: null,
    });
    assert.deepEqual(resolveAnnotationFocusTarget(unanchored, { parcels: CACHED_PARCELS }), {
      status: 'none',
    });
  });
});
