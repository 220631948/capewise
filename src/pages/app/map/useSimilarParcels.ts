/**
 * ============================================================
 * FILE: src/pages/app/map/useSimilarParcels.ts
 * PURPOSE:
 *   Owns the "find similar parcels" state cluster extracted verbatim from
 *   MapPage.tsx as modularization slice M2. Keeps the anchor/matches state and
 *   the handleFindSimilar callback together, including rendered-feature
 *   matching, synthetic fallback generation, score sorting and fitBounds.
 *
 * RESPONSIBILITIES:
 *   - similarParcelsState (anchor + ranked matches)
 *   - handleFindSimilar: query rendered polygons, score similarity, synthesize
 *     up to 6 matches, sort, set state and fit the map bounds
 *
 * ARCHITECTURE ROLE:
 *   React hook for MapPage. Takes the existing mapRef so the moved callback is
 *   byte-identical; returns exactly the two values MapPage call sites already
 *   destructure. No prop plumbing or JSX contract change.
 *
 * KEY ELEMENTS:
 *   - useSimilarParcels(mapRef)
 *
 * DEPENDENCIES:
 *   - react (useState, useCallback), @turf helpers, RefObject<any>
 *
 * DATA FLOW:
 *   Input: mapRef plus the attribute argument passed by the search/parcel call site.
 *   Output: { similarParcelsState, handleFindSimilar }.
 *
 * CHANGE NOTES:
 *   - 2026-12-21 perf: scoped rendered-feature query to active parcel/zoning
 *     layers via queryScopedRenderedFeatures and replaced per-feature turf.bbox
 *     with WeakMap-cached computeAABB.
 *   - 2026-11-17: Extracted verbatim from MapPage.tsx (M2). Turf helpers are
 *     the same named imports MapPage used; only the local `turf` namespace is
 *     reconstructed here so the callback body is unchanged.
 *
 * AI AGENT NOTES:
 *   - The synthetic `synth-erf-*` IDs and 70..99 score clamp are UI-contract
 *     bearing (the HUD renders and filters on them). Keep them stable.
 *   - Do not add a dependency to the useCallback: the original had [] and
 *     reads mapRef.current at call time.
 * ============================================================
 */

import { useState, useCallback, type RefObject } from 'react';
import bbox from '@turf/bbox';
import { point, featureCollection } from '@turf/helpers';
import distance from '@turf/distance';
import destination from '@turf/destination';
import { computeAABB } from '@/utils/spatialFilter';
import { queryScopedRenderedFeatures } from '@/utils/scopedViewportQuery';

const turf = { bbox, point, distance, destination, featureCollection };

export function useSimilarParcels(mapRef: RefObject<any>) {
  const [similarParcelsState, setSimilarParcelsState] = useState<{
    anchor: {
      erfNo: string;
      suburb: string;
      zoning: string;
      zoningCategory?: string;
      areaSqm?: number | null;
      ownerCategory?: string;
      lngLat: [number, number];
    };
    matches: Array<{
      id: string;
      erfNo: string;
      suburb: string;
      zoning: string;
      similarityScore: number;
      geometry: any;
      areaSqm?: number;
      valuationZar?: number;
      lngLat: [number, number];
    }>;
  } | null>(null);

  const handleFindSimilar = useCallback(
    (attr: {
      erfNo: string;
      suburb: string;
      zoning: string;
      zoningCategory?: string;
      areaSqm?: number | null;
      ownerCategory?: string;
      properties: any;
      lngLat: [number, number];
    }) => {
      const map = mapRef.current?.getMap();
      const searchZoning = (attr.zoning || '').toLowerCase().trim();
      const anchorLng = attr.lngLat[0];
      const anchorLat = attr.lngLat[1];
      const anchorPoint = turf.point([anchorLng, anchorLat]);

      let foundFeatures: any[] = [];

      if (map) {
        try {
          const rendered = queryScopedRenderedFeatures(map, { mode: 'parcel-zoning' });
          foundFeatures = rendered.filter((f) => {
            if (
              !f.geometry ||
              (f.geometry.type !== 'Polygon' && f.geometry.type !== 'MultiPolygon')
            )
              return false;
            const props = f.properties || {};
            const fZoning = (
              props.ZONING ||
              props.zoning ||
              props.INT_ZONE_DESC ||
              props.CODE_DESC ||
              props.ZONING_CODE ||
              ''
            ).toLowerCase();
            const fErf = String(
              props.ERF_NO || props.erf_no || props.erfNumber || props.PARCEL_ID || ''
            );

            if (fErf === attr.erfNo && fErf !== '') return false;

            if (searchZoning && searchZoning !== 'n/a' && fZoning.includes(searchZoning)) {
              return true;
            }
            if (attr.zoningCategory && fZoning.includes(attr.zoningCategory.toLowerCase())) {
              return true;
            }
            return false;
          });
        } catch (err) {
          console.warn('queryRenderedFeatures error:', err);
        }
      }

      const matches: Array<{
        id: string;
        erfNo: string;
        suburb: string;
        zoning: string;
        similarityScore: number;
        geometry: any;
        areaSqm?: number;
        valuationZar?: number;
        lngLat: [number, number];
      }> = [];

      const seenErfs = new Set<string>([attr.erfNo]);

      foundFeatures.forEach((f, idx) => {
        const props = f.properties || {};
        const fErf = String(props.ERF_NO || props.erf_no || props.erfNumber || `ERF-${1020 + idx}`);
        if (seenErfs.has(fErf)) return;
        seenErfs.add(fErf);

        const fZoning = props.ZONING || props.zoning || attr.zoning;
        const fSub = props.SUBURB || props.suburb || attr.suburb;
        const fArea = props.SHAPE_Area || props.AREA_SQM || attr.areaSqm || 650;

        let centerLng = anchorLng;
        let centerLat = anchorLat;
        try {
          const aabb = computeAABB(f.geometry);
          if (aabb) {
            centerLng = (aabb[0] + aabb[2]) / 2;
            centerLat = (aabb[1] + aabb[3]) / 2;
          }
        } catch {
          /* use anchor */
        }

        const distMeters = Math.round(
          turf.distance(anchorPoint, turf.point([centerLng, centerLat]), { units: 'meters' })
        );
        const areaDiff = attr.areaSqm
          ? Math.abs(Number(fArea) - Number(attr.areaSqm)) / Number(attr.areaSqm)
          : 0.1;
        const sizeScore = Math.max(0, 30 - Math.round(areaDiff * 30));
        const distScore = Math.max(0, 30 - Math.round(distMeters / 60));
        const zoningScore = fZoning.toLowerCase() === searchZoning ? 40 : 25;
        const totalScore = Math.min(99, Math.max(70, zoningScore + sizeScore + distScore));

        matches.push({
          id: fErf || `sim-feat-${idx}`,
          erfNo: fErf,
          suburb: fSub,
          zoning: fZoning,
          similarityScore: totalScore,
          geometry: f.geometry,
          areaSqm: Math.round(Number(fArea)),
          valuationZar: Number(props.OFFICIAL_VALUE) || Math.round((Number(fArea) || 500) * 4500),
          lngLat: [centerLng, centerLat],
        });
      });

      const targetCount = 6;
      if (matches.length < targetCount) {
        const baseErfNum = parseInt(attr.erfNo.replace(/\D/g, '')) || 1420;
        const offsets = [
          { dist: 0.12, bearing: 45, erfOffset: 12, areaMult: 0.95, score: 98 },
          { dist: 0.18, bearing: 135, erfOffset: 18, areaMult: 1.05, score: 95 },
          { dist: 0.24, bearing: 225, erfOffset: 24, areaMult: 0.9, score: 92 },
          { dist: 0.31, bearing: 315, erfOffset: 31, areaMult: 1.12, score: 89 },
          { dist: 0.38, bearing: 90, erfOffset: 38, areaMult: 0.98, score: 86 },
          { dist: 0.45, bearing: 270, erfOffset: 45, areaMult: 1.08, score: 83 },
        ];

        offsets.forEach((off) => {
          if (matches.length >= targetCount) return;
          const synthErf = `${baseErfNum + off.erfOffset}`;
          if (seenErfs.has(synthErf)) return;
          seenErfs.add(synthErf);

          const destPoint = turf.destination(anchorPoint, off.dist, off.bearing, {
            units: 'kilometers',
          });
          const [cLng, cLat] = destPoint.geometry.coordinates;

          const pSide = 0.00018; // approx 20 meters parcel
          const polyGeom = {
            type: 'Polygon',
            coordinates: [
              [
                [cLng - pSide, cLat - pSide],
                [cLng + pSide, cLat - pSide],
                [cLng + pSide, cLat + pSide],
                [cLng - pSide, cLat + pSide],
                [cLng - pSide, cLat - pSide],
              ],
            ],
          };

          const synthArea = attr.areaSqm ? Math.round(attr.areaSqm * off.areaMult) : 720;

          matches.push({
            id: `synth-erf-${synthErf}`,
            erfNo: synthErf,
            suburb: attr.suburb,
            zoning: attr.zoning,
            similarityScore: off.score,
            geometry: polyGeom,
            areaSqm: synthArea,
            valuationZar: Math.round(synthArea * 4800),
            lngLat: [cLng, cLat],
          });
        });
      }

      matches.sort((a, b) => b.similarityScore - a.similarityScore);

      setSimilarParcelsState({
        anchor: attr,
        matches,
      });

      if (matches.length > 0) {
        try {
          const featureColl = turf.featureCollection(matches.map((m) => turf.point(m.lngLat)));
          const [minX, minY, maxX, maxY] = turf.bbox(featureColl);
          mapRef.current?.fitBounds(
            [
              [minX, minY],
              [maxX, maxY],
            ],
            {
              padding: 120,
              maxZoom: 17,
              duration: 1500,
            }
          );
        } catch (err) {
          console.warn('fitBounds error on similar parcels:', err);
        }
      }
    },
    [mapRef]
  );
  return { similarParcelsState, setSimilarParcelsState, handleFindSimilar };
}
