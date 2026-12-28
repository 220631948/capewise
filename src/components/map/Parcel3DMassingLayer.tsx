/**
 * ============================================================
 * FILE: src/components/map/Parcel3DMassingLayer.tsx
 * PURPOSE:
 *   Dedicated leaf map-layer component that renders the live MapLibre 3D
 *   zoning massing extrusion, outline, and optional Southern Hemisphere
 *   ground shadow polygon for the selected parcel or assembled site.
 *   Subscribes to src/store/massingStore.ts so high-frequency slider drags
 *   and height-mode toggles update the MapLibre GeoJSON sources without
 *   triggering root MapPage re-renders.
 *
 * RESPONSIBILITIES:
 *   - Subscribe to useMassingStore (heightMode, applySetbacks, overrides,
 *     solarHour, solarMonth, solarShadowEnabled, isEnvelopeAutoActivated).
 *   - Build envelope and optional shadow GeoJSON via createZoningEnvelopeFeature
 *     for both single selected parcels and multi-parcel assembled sites.
 *   - Render the translucent ground shadow polygon layer beneath the 3D
 *     fill-extrusion layer when solar shadow simulation is active.
 *   - Invoke onAutoActivate3D once when a user interacts with massing sliders
 *     or height controls while 3D envelope mode is not yet active.
 *
 * ARCHITECTURE ROLE:
 *   Mounted inside MapPage's Map viewport tree alongside
 *   ParcelHoverHighlightLayer. Accepts SourceComponent and LayerComponent
 *   from MapPage's lazy mapViewportBundle so this module never eagerly
 *   imports react-map-gl/maplibre.
 *
 * KEY ELEMENTS:
 *   - Parcel3DMassingLayerProps
 *   - EXTRUSION_LAYER_PAINT, OUTLINE_LAYER_PAINT, SHADOW_LAYER_PAINT
 *   - Parcel3DMassingLayer (React.memo leaf component)
 *
 * DEPENDENCIES:
 *   - react (React.memo, useEffect, useMemo, useRef)
 *   - @/store/massingStore (useMassingStore)
 *   - @/services/ZoningEnvelopeMassingService (createZoningEnvelopeFeature)
 *   - @/services/siteAssemblyService (mergeParcelGeometries)
 *   - @/types/domain (ParcelRecord)
 *   - @/types/siteAssembly (AssembledParcel, BulkScenario)
 *
 * DATA FLOW:
 *   Input:
 *     SourceComponent / LayerComponent primitives, selectedErf,
 *     assembledParcels, envelopeScenario, isVisibleByMapState,
 *     legacyApplySetbacks, and reactive state from useMassingStore.
 *   Output:
 *     GeoJSON Sources & Layers ("capewise-zoning-shadow-src" /
 *     "capewise-zoning-shadow-fill", "capewise-zoning-envelope-src" /
 *     "capewise-zoning-envelope-extrusion" / "capewise-zoning-envelope-outline")
 *     or null.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted from inline MapPage.tsx 3D envelope Source/Layer
 *     to isolate high-frequency massing slider updates from MapPage root
 *     renders and add Southern Hemisphere solar shadow overlay support.
 *
 * AI AGENT NOTES:
 *   - Do not add a static import of react-map-gl/maplibre here; MapPage
 *     defers loading maplibre until idle for FCP/LCP code splitting.
 * ============================================================
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- SourceComponent/LayerComponent match MapPage's dynamic mapViewportBundle primitives */
import React, { useEffect, useMemo, useRef } from 'react';
import { useMassingStore } from '@/store/massingStore';
import {
  createZoningEnvelopeFeature,
  type SolarShadowFeature,
  type ZoningEnvelopeFeature,
} from '@/services/ZoningEnvelopeMassingService';
import { mergeParcelGeometries } from '@/services/siteAssemblyService';
import type { ParcelRecord } from '@/types/domain';
import type { AssembledParcel, BulkScenario } from '@/types/siteAssembly';

export const SHADOW_LAYER_PAINT = {
  'fill-color': '#0f172a',
  'fill-opacity': 0.28,
} as const;

export const EXTRUSION_LAYER_PAINT = {
  'fill-extrusion-color': ['get', 'color'],
  'fill-extrusion-height': ['get', 'height'],
  'fill-extrusion-base': ['get', 'baseHeight'],
  'fill-extrusion-opacity': 0.45,
} as const;

export const OUTLINE_LAYER_PAINT = {
  'line-color': '#0284c7',
  'line-width': 2.5,
  'line-opacity': 0.9,
} as const;

export interface Parcel3DMassingLayerProps {
  SourceComponent: React.ComponentType<any>;
  LayerComponent: React.ComponentType<any>;
  selectedErf: ParcelRecord | null;
  assembledParcels: AssembledParcel[];
  envelopeScenario: BulkScenario | null;
  isVisibleByMapState: boolean;
  legacyApplySetbacks?: boolean;
  onAutoActivate3D?: () => void;
}

export const Parcel3DMassingLayer: React.FC<Parcel3DMassingLayerProps> = React.memo(
  ({
    SourceComponent,
    LayerComponent,
    selectedErf,
    assembledParcels,
    envelopeScenario,
    isVisibleByMapState,
    legacyApplySetbacks = false,
    onAutoActivate3D,
  }) => {
    const heightMode = useMassingStore((s) => s.heightMode);
    const storeApplySetbacks = useMassingStore((s) => s.applySetbacks);
    const isEnvelopeAutoActivated = useMassingStore((s) => s.isEnvelopeAutoActivated);
    const heightOverrideMeters = useMassingStore((s) => s.heightOverrideMeters);
    const coverageOverridePercent = useMassingStore((s) => s.coverageOverridePercent);
    const streetSetbackOverrideMeters = useMassingStore((s) => s.streetSetbackOverrideMeters);
    const commonSetbackOverrideMeters = useMassingStore((s) => s.commonSetbackOverrideMeters);
    const solarHour = useMassingStore((s) => s.solarHour);
    const solarMonth = useMassingStore((s) => s.solarMonth);
    const solarShadowEnabled = useMassingStore((s) => s.solarShadowEnabled);

    const prevAutoActivatedRef = useRef(false);
    useEffect(() => {
      if (isEnvelopeAutoActivated && !prevAutoActivatedRef.current && !isVisibleByMapState) {
        onAutoActivate3D?.();
      }
      prevAutoActivatedRef.current = isEnvelopeAutoActivated;
    }, [isEnvelopeAutoActivated, isVisibleByMapState, onAutoActivate3D]);

    const effectiveVisible = isVisibleByMapState || isEnvelopeAutoActivated;
    const effectiveApplySetbacks = Boolean(legacyApplySetbacks || storeApplySetbacks);

    const { envelopeCollection, shadowCollection } = useMemo<{
      envelopeCollection: GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon> | null;
      shadowCollection: GeoJSON.FeatureCollection<GeoJSON.Polygon> | null;
    }>(() => {
      if (!effectiveVisible) {
        return { envelopeCollection: null, shadowCollection: null };
      }

      let envelopeFeat: ZoningEnvelopeFeature | null = null;

      // 1. Primary path: Single selected parcel
      if (selectedErf?.geometry) {
        try {
          const featAny = selectedErf as Record<string, any>;
          const rawArea =
            selectedErf.areaSqm || featAny?.['SHAPE.STArea()'] || featAny?.extentSqm || 500;
          envelopeFeat = createZoningEnvelopeFeature({
            id: selectedErf.id,
            erfNumber: selectedErf.erfNumber,
            areaSqm: Number(rawArea) > 0 ? Number(rawArea) : 500,
            zoning: selectedErf.zoning || 'SR1',
            geometry: selectedErf.geometry,
            heightOption: heightMode,
            applySetbacks: effectiveApplySetbacks,
            heightOverrideMeters,
            coverageOverridePercent,
            streetSetbackOverrideMeters,
            commonSetbackOverrideMeters,
            solarHour,
            solarMonth,
            includeSolarShadow: solarShadowEnabled,
          });
        } catch (err) {
          console.warn(
            '[Parcel3DMassingLayer] Error generating 3D massing envelope for selected parcel:',
            err
          );
        }
      }

      // 2. Multi-parcel assembly path
      if (!envelopeFeat && assembledParcels.length > 0) {
        const { mergedGeometry, combinedAreaSqm } = mergeParcelGeometries(assembledParcels);
        if (mergedGeometry) {
          try {
            envelopeFeat = createZoningEnvelopeFeature({
              id: 'assembled-site',
              areaSqm: combinedAreaSqm,
              zoning: envelopeScenario?.zoningCode || assembledParcels[0]?.currentZoning || 'SR1',
              geometry: mergedGeometry.geometry,
              heightOption: heightMode,
              applySetbacks: effectiveApplySetbacks,
              heightOverrideMeters,
              coverageOverridePercent,
              streetSetbackOverrideMeters,
              commonSetbackOverrideMeters,
              solarHour,
              solarMonth,
              includeSolarShadow: solarShadowEnabled,
            });
          } catch (err) {
            console.warn(
              '[Parcel3DMassingLayer] Error generating 3D massing envelope for assembled parcels:',
              err
            );
          }
        }
      }

      if (!envelopeFeat) {
        return { envelopeCollection: null, shadowCollection: null };
      }

      const shadowFeat: SolarShadowFeature | null =
        solarShadowEnabled && envelopeFeat.solarShadowFeature
          ? envelopeFeat.solarShadowFeature
          : null;

      return {
        envelopeCollection: {
          type: 'FeatureCollection',
          features: [envelopeFeat],
        },
        shadowCollection: shadowFeat
          ? {
              type: 'FeatureCollection',
              features: [shadowFeat],
            }
          : null,
      };
    }, [
      effectiveVisible,
      selectedErf,
      assembledParcels,
      envelopeScenario,
      heightMode,
      effectiveApplySetbacks,
      heightOverrideMeters,
      coverageOverridePercent,
      streetSetbackOverrideMeters,
      commonSetbackOverrideMeters,
      solarHour,
      solarMonth,
      solarShadowEnabled,
    ]);

    if (!envelopeCollection) return null;

    return (
      <>
        {shadowCollection && (
          <SourceComponent
            id="capewise-zoning-shadow-src"
            type="geojson"
            data={shadowCollection}
          >
            <LayerComponent
              id="capewise-zoning-shadow-fill"
              type="fill"
              paint={SHADOW_LAYER_PAINT}
            />
          </SourceComponent>
        )}
        <SourceComponent
          id="capewise-zoning-envelope-src"
          type="geojson"
          data={envelopeCollection}
        >
          <LayerComponent
            id="capewise-zoning-envelope-extrusion"
            type="fill-extrusion"
            paint={EXTRUSION_LAYER_PAINT}
          />
          <LayerComponent
            id="capewise-zoning-envelope-outline"
            type="line"
            paint={OUTLINE_LAYER_PAINT}
          />
        </SourceComponent>
      </>
    );
  }
);

Parcel3DMassingLayer.displayName = 'Parcel3DMassingLayer';
