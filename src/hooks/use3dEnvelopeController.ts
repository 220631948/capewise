/**
 * ============================================================
 * FILE: src/hooks/use3dEnvelopeController.ts
 * PURPOSE:
 *   Centralized React controller hook and pure resolution helpers for
 *   the 3D zoning massing envelope on MapPage. Unifies visibility,
 *   active target source ('single' vs 'assembly'), height mode
 *   ('wallPlate' vs 'roof'), statutory setbacks toggle, and custom
 *   bulk scenario overrides (maxHeightMeters, far, maxCoveragePercent).
 *
 * RESPONSIBILITIES:
 *   - Own single source of truth for 3D envelope state:
 *     envelopeVisible, envelopeSource, heightMode, applySetbacks,
 *     envelopeScenario, and customOverrides
 *   - Respect explicit user toggle-off even when 3D map mode is active
 *     or the Planning drawer tab is open
 *   - Switch active envelope target to 'assembly' when SiteAssemblyStudio
 *     activates a consolidated scenario, preserving custom bulk overrides
 *   - Provide pure GeoJSON and camera-action helpers for deterministic testing
 *
 * ARCHITECTURE ROLE:
 *   Consumed by MapPage.tsx and wired down through RightDetailDrawer
 *   into PlanningTab (Parcel3DMassingCard + SiteAssemblyStudio) and DealsTab.
 *
 * KEY ELEMENTS:
 *   - use3dEnvelopeController()
 *   - resolveZoningEnvelopeFeatureCollection()
 *   - resolveDrawerCameraAction()
 *   - EnvelopeSource, EnvelopeHeightMode, EnvelopeScenarioOverrides
 *
 * DEPENDENCIES:
 *   - react (useState, useCallback, useRef)
 *   - @/types/domain (ParcelRecord)
 *   - @/types/siteAssembly (AssembledParcel, BulkScenario)
 *   - @/components/map/drawer/types (normalizeDrawerTab)
 *   - @/services/ZoningEnvelopeMassingService (createZoningEnvelopeFeature)
 *   - @/services/siteAssemblyService (mergeParcelGeometries)
 *
 * DATA FLOW:
 *   Input: User toggles from Parcel3DMassingCard / SiteAssemblyStudio,
 *          drawer tab transitions, and selected/assembled parcel state.
 *   Output: Unified controller state, stable action callbacks, and
 *           MapLibre-ready GeoJSON FeatureCollection for extrusion rendering.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to unify 3D envelope state, respect explicit
 *     toggle-off in 3D mode, route heightMode, and unblock multi-parcel
 *     assembly envelopes with custom bulk overrides.
 *
 * AI AGENT NOTES:
 *   - All GeoJSON coordinates remain strictly EPSG:4326 [lng, lat].
 *   - Explicit user toggle-off sets userDismissed=true so is3DMap or
 *     an open 'planning' tab never forces the extrusion layer back on.
 * ============================================================
 */

import { useCallback, useRef, useState } from 'react';
import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import type { ParcelRecord } from '@/types/domain';
import type { AssembledParcel, BulkScenario } from '@/types/siteAssembly';
import { normalizeDrawerTab } from '@/components/map/drawer/types';
import {
  createZoningEnvelopeFeature,
  type EnvelopeCustomOverrides,
  type ZoningEnvelopeFeatureProperties,
} from '@/services/ZoningEnvelopeMassingService';
import { mergeParcelGeometries } from '@/services/siteAssemblyService';

export type EnvelopeSource = 'single' | 'assembly';
export type EnvelopeHeightMode = 'wallPlate' | 'roof';
export type EnvelopeScenarioOverrides = EnvelopeCustomOverrides;

export interface ToggleEnvelopeOptions {
  source?: EnvelopeSource;
  scenario?: BulkScenario | null;
  overrides?: EnvelopeScenarioOverrides | null;
}

export interface SyncEnvelopeContextInput {
  drawerOpen: boolean;
  rightDrawerTab: string | null | undefined;
  is3DMap: boolean;
  selectedParcelKey: string | null;
  hasAssembledParcels: boolean;
}

export interface ResolveEnvelopeGeoJsonInput {
  envelopeVisible: boolean;
  envelopeSource: EnvelopeSource;
  heightMode: EnvelopeHeightMode;
  applySetbacks: boolean;
  selectedErf: ParcelRecord | null;
  assembledParcels: AssembledParcel[];
  envelopeScenario: BulkScenario | null;
  customOverrides: EnvelopeScenarioOverrides | null;
}

export type DrawerCameraAction = 'tilt-3d' | 'reset-2d' | 'none';

/**
 * Extracts custom bulk overrides from a SiteAssemblyStudio BulkScenario.
 */
export function extractScenarioOverrides(
  scenario: BulkScenario | null | undefined,
): EnvelopeScenarioOverrides | null {
  if (!scenario) return null;
  const overrides: EnvelopeScenarioOverrides = {};
  if (typeof scenario.maxHeightMeters === 'number' && Number.isFinite(scenario.maxHeightMeters) && scenario.maxHeightMeters > 0) {
    overrides.maxHeightMeters = scenario.maxHeightMeters;
  }
  if (typeof scenario.far === 'number' && Number.isFinite(scenario.far) && scenario.far > 0) {
    overrides.far = scenario.far;
  }
  if (typeof scenario.maxCoveragePercent === 'number' && Number.isFinite(scenario.maxCoveragePercent) && scenario.maxCoveragePercent > 0) {
    overrides.maxCoveragePercent = scenario.maxCoveragePercent;
  }
  return Object.keys(overrides).length > 0 ? overrides : null;
}

/**
 * Determines the camera pitch transition for the current drawer tab and map mode.
 * Uses canonical drawer tab IDs ('planning', 'environment', 'overview') via normalizeDrawerTab.
 */
export function resolveDrawerCameraAction(params: {
  drawerOpen: boolean;
  rightDrawerTab: string | null | undefined;
  is3DMap: boolean;
  hasSelectedErf: boolean;
}): DrawerCameraAction {
  const normalizedTab = normalizeDrawerTab(params.rightDrawerTab);
  if (params.drawerOpen && normalizedTab === 'planning' && params.hasSelectedErf) {
    return 'tilt-3d';
  }
  if (
    !params.is3DMap &&
    (!params.drawerOpen || normalizedTab === 'overview' || normalizedTab === 'environment')
  ) {
    return 'reset-2d';
  }
  return 'none';
}

/**
 * Pure GeoJSON envelope resolver shared between MapPage and unit tests.
 * - Returns null whenever envelopeVisible is false (even in 3D map mode).
 * - Prioritizes the consolidated assembly polygon when envelopeSource === 'assembly'
 *   and assembledParcels is non-empty, even while a single parcel is selected.
 * - Forwards heightMode ('wallPlate' | 'roof') and customOverrides to ZoningEnvelopeMassingService.
 */
export function resolveZoningEnvelopeFeatureCollection(
  input: ResolveEnvelopeGeoJsonInput,
): FeatureCollection<Polygon | MultiPolygon, ZoningEnvelopeFeatureProperties> | null {
  if (!input.envelopeVisible) {
    return null;
  }

  // 1. Multi-parcel site assembly path takes precedence when actively selected
  if (input.envelopeSource === 'assembly' && input.assembledParcels.length > 0) {
    const { mergedGeometry, combinedAreaSqm } = mergeParcelGeometries(input.assembledParcels);
    if (mergedGeometry) {
      const overrides =
        input.customOverrides ?? extractScenarioOverrides(input.envelopeScenario) ?? undefined;
      const envelopeFeat = createZoningEnvelopeFeature({
        id: 'assembled-site',
        areaSqm: combinedAreaSqm,
        zoning:
          input.envelopeScenario?.zoningCode ||
          input.assembledParcels[0]?.currentZoning ||
          'SR1',
        geometry: mergedGeometry.geometry,
        heightOption: input.heightMode,
        applySetbacks: input.applySetbacks,
        customOverrides: overrides,
      });
      return {
        type: 'FeatureCollection',
        features: [envelopeFeat],
      };
    }
  }

  // 2. Single selected parcel path
  if (input.selectedErf?.geometry) {
    const featAny = input.selectedErf as unknown as Record<string, unknown>;
    const rawArea =
      input.selectedErf.areaSqm ||
      featAny['SHAPE.STArea()'] ||
      featAny.extentSqm ||
      500;
    const areaNum = Number(rawArea);
    const envelopeFeat = createZoningEnvelopeFeature({
      id: input.selectedErf.id,
      erfNumber: input.selectedErf.erfNumber,
      areaSqm: Number.isFinite(areaNum) && areaNum > 0 ? areaNum : 500,
      zoning: input.selectedErf.zoning || 'SR1',
      geometry: input.selectedErf.geometry,
      heightOption: input.heightMode,
      applySetbacks: input.applySetbacks,
      customOverrides:
        input.envelopeSource === 'single' ? (input.customOverrides ?? undefined) : undefined,
    });
    return {
      type: 'FeatureCollection',
      features: [envelopeFeat],
    };
  }

  // 3. Fallback to assembly if no single parcel is selected
  if (input.assembledParcels.length > 0) {
    const { mergedGeometry, combinedAreaSqm } = mergeParcelGeometries(input.assembledParcels);
    if (mergedGeometry) {
      const overrides =
        input.customOverrides ?? extractScenarioOverrides(input.envelopeScenario) ?? undefined;
      const envelopeFeat = createZoningEnvelopeFeature({
        id: 'assembled-site',
        areaSqm: combinedAreaSqm,
        zoning:
          input.envelopeScenario?.zoningCode ||
          input.assembledParcels[0]?.currentZoning ||
          'SR1',
        geometry: mergedGeometry.geometry,
        heightOption: input.heightMode,
        applySetbacks: input.applySetbacks,
        customOverrides: overrides,
      });
      return {
        type: 'FeatureCollection',
        features: [envelopeFeat],
      };
    }
  }

  return null;
}

/**
 * Shared 3D envelope controller hook owning envelope visibility, source target,
 * height mode, setback toggle, and optional custom scenario overrides.
 */
export function use3dEnvelopeController() {
  const [envelopeVisible, setEnvelopeVisible] = useState<boolean>(false);
  const [envelopeSource, setEnvelopeSource] = useState<EnvelopeSource>('single');
  const [heightMode, setHeightMode] = useState<EnvelopeHeightMode>('wallPlate');
  const [applySetbacks, setApplySetbacks] = useState<boolean>(false);
  const [envelopeScenario, setEnvelopeScenario] = useState<BulkScenario | null>(null);
  const [customOverrides, setCustomOverrides] = useState<EnvelopeScenarioOverrides | null>(null);

  const userDismissedRef = useRef<boolean>(false);
  const prevPlanningOpenRef = useRef<boolean>(false);
  const prevParcelKeyRef = useRef<string | null>(null);

  const toggleEnvelope = useCallback(
    (active: boolean, options?: ToggleEnvelopeOptions) => {
      userDismissedRef.current = !active;
      setEnvelopeVisible(active);

      if (options?.source) {
        setEnvelopeSource(options.source);
      }

      if (options && 'scenario' in options) {
        setEnvelopeScenario(options.scenario ?? null);
      }

      if (options && 'overrides' in options) {
        setCustomOverrides(options.overrides ?? null);
      } else if (options?.source === 'assembly' && options.scenario) {
        setCustomOverrides(extractScenarioOverrides(options.scenario));
      } else if (options?.source === 'single') {
        setCustomOverrides(null);
      }
    },
    [],
  );

  /**
   * Synchronizes automatic activation when entering the canonical 'planning' tab
   * or switching parcels, while strictly honoring explicit user toggle-off
   * (even when is3DMap is true).
   */
  const syncEnvelopeContext = useCallback((ctx: SyncEnvelopeContextInput) => {
    const normalizedTab = normalizeDrawerTab(ctx.rightDrawerTab);
    const isPlanningOpen = Boolean(ctx.drawerOpen && normalizedTab === 'planning');
    const enteredPlanning = isPlanningOpen && !prevPlanningOpenRef.current;
    const parcelChanged =
      ctx.selectedParcelKey !== null && ctx.selectedParcelKey !== prevParcelKeyRef.current;

    if (!ctx.hasAssembledParcels) {
      setEnvelopeSource((prev) => (prev === 'assembly' ? 'single' : prev));
    }

    if (enteredPlanning) {
      userDismissedRef.current = false;
      setEnvelopeVisible(true);
    } else if (parcelChanged && isPlanningOpen && !userDismissedRef.current) {
      setEnvelopeVisible(true);
    }

    prevPlanningOpenRef.current = isPlanningOpen;
    prevParcelKeyRef.current = ctx.selectedParcelKey;
  }, []);

  const resetEnvelope = useCallback(() => {
    userDismissedRef.current = false;
    setEnvelopeVisible(false);
    setEnvelopeSource('single');
    setHeightMode('wallPlate');
    setApplySetbacks(false);
    setEnvelopeScenario(null);
    setCustomOverrides(null);
  }, []);

  return {
    envelopeVisible,
    setEnvelopeVisible,
    envelopeSource,
    setEnvelopeSource,
    heightMode,
    setHeightMode,
    applySetbacks,
    setApplySetbacks,
    envelopeScenario,
    setEnvelopeScenario,
    customOverrides,
    setCustomOverrides,
    toggleEnvelope,
    syncEnvelopeContext,
    resetEnvelope,
  };
}
