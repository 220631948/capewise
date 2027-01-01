/**
 * ============================================================
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ============================================================
 * FILE: src/services/solar/roofAreaGeometry.ts
 * PURPOSE:
 *   Pure, browser-safe UTM Zone 34S (EPSG:32734) projection and
 *   metric roof-area calculation helpers shared by SolarSiteService
 *   and the client-side EPC compliance screener.
 *
 * RESPONSIBILITIES:
 *   - Forward-project WGS84 [lon, lat] coordinates to UTM Zone 34S meters
 *   - Calculate planar polygon area in m² via the Shoelace formula
 *   - Calculate metric roof area in m² with ellipsoidal @turf/area fallback
 *
 * ARCHITECTURE ROLE:
 *   Zero-server-dependency geometry helper safe to import in both
 *   browser bundles (EnergyComplianceWorkbenchTab) and Node services
 *   (SolarSiteService). Must never import node:*, express, or server/*.
 *
 * DEPENDENCIES:
 *   - @turf/area, @turf/helpers (modular Turf imports per PERF-005)
 *   - ../../types/solar.ts (Position2D type only)
 * ============================================================
 */

import turfArea from '@turf/area';
import { polygon as turfHelpersPolygon } from '@turf/helpers';
import type { Position2D } from '../../types/solar.ts';

/**
 * Forward projects WGS84 [lon, lat] (degrees) to UTM Zone 34S (EPSG:32734) [easting, northing] (meters).
 * Central meridian 21°E, scale factor 0.9996, false easting 500,000m, false northing 10,000,000m.
 */
export function projectWgs84ToUtm34S([lon, lat]: Position2D): [number, number] {
  const a = 6378137.0;
  const f = 1 / 298.257223563;
  const k0 = 0.9996;
  const lambda0 = 21 * (Math.PI / 180);
  const falseEasting = 500000.0;
  const falseNorthing = 10000000.0;

  const phi = lat * (Math.PI / 180);
  const lambda = lon * (Math.PI / 180);
  const e2 = 2 * f - f * f;
  const ePrime2 = e2 / (1 - e2);

  const N = a / Math.sqrt(1 - e2 * Math.sin(phi) * Math.sin(phi));
  const T = Math.tan(phi) * Math.tan(phi);
  const C = ePrime2 * Math.cos(phi) * Math.cos(phi);
  const A = (lambda - lambda0) * Math.cos(phi);

  const M =
    a *
    ((1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 * e2 * e2) / 256) * phi -
      ((3 * e2) / 8 + (3 * e2 * e2) / 32 + (45 * e2 * e2 * e2) / 1024) * Math.sin(2 * phi) +
      ((15 * e2 * e2) / 256 + (45 * e2 * e2 * e2) / 1024) * Math.sin(4 * phi) -
      ((35 * e2 * e2 * e2) / 3072) * Math.sin(6 * phi));

  const x =
    falseEasting +
    k0 *
      N *
      (A +
        ((1 - T + C) * Math.pow(A, 3)) / 6 +
        ((5 - 18 * T + T * T + 72 * C - 58 * ePrime2) * Math.pow(A, 5)) / 120);

  const y =
    falseNorthing +
    k0 *
      (M +
        N *
          Math.tan(phi) *
          ((A * A) / 2 +
            ((5 - T + 9 * C + 4 * C * C) * Math.pow(A, 4)) / 24 +
            ((61 - 58 * T + T * T + 600 * C - 330 * ePrime2) * Math.pow(A, 6)) / 720));

  return [Math.round(x * 100) / 100, Math.round(y * 100) / 100];
}

/**
 * Calculates planar polygon area in square meters using Shoelace formula on UTM 34S coordinates.
 */
export function calculateUtm34SPlanarArea(ring: Position2D[]): number {
  if (ring.length < 4) return 0;
  const projected = ring.map(projectWgs84ToUtm34S);
  let area = 0;
  for (let i = 0; i < projected.length - 1; i++) {
    const [x1, y1] = projected[i];
    const [x2, y2] = projected[i + 1];
    area += x1 * y2 - x2 * y1;
  }
  return Math.abs(area) / 2;
}

/**
 * Calculates metric roof area in square meters using UTM Zone 34S or turfArea.
 */
export function calculateRoofAreaM2(coordinates: Position2D[][]): number {
  if (!coordinates || coordinates.length === 0 || !coordinates[0] || coordinates[0].length < 4) {
    return 0;
  }
  // Exterior ring planar area in UTM 34S
  const utmArea = calculateUtm34SPlanarArea(coordinates[0]);
  if (utmArea > 0) {
    return Math.round(utmArea * 100) / 100;
  }
  // Ellipsoidal geodesic fallback
  const poly = turfHelpersPolygon(coordinates);
  return Math.round(turfArea(poly) * 100) / 100;
}
