/**
 * ============================================================
 * FILE: src/components/3d/isometricMassingMath.ts
 * PURPOSE:
 *   Pure geometric and solar-shadow projection helpers for the embedded
 *   isometric SVG 3D massing preview inside MassingSimulator.
 *   Computes schematic parcel footprints, setback-inset buildable envelopes,
 *   extruded 3D building faces, storey bands, statutory height cap wireframes,
 *   and Southern Hemisphere ground shadow polygons for Cape Town (-33.92°S).
 *
 * RESPONSIBILITIES:
 *   - Calculate Cape Town Southern Hemisphere solar altitude, azimuth, and shadow vector
 *   - Project 3D world coordinates (East, North, Up in metres) to 2D isometric SVG points
 *   - Compute buildable area constrained by street and common boundary setbacks
 *   - Build convex-hull ground shadow polygons from building roof corners
 *
 * ARCHITECTURE ROLE:
 *   Framework-free geometry module consumed by src/components/3d/MassingSimulator.tsx
 *   and verified directly by unit tests.
 *
 * KEY ELEMENTS:
 *   - calculateCapeTownSolarPosition()
 *   - projectIsometricPoint()
 *   - computeIsometricMassingScene()
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript math)
 *
 * DATA FLOW:
 *   Input: Parcel area, simulated height, coverage, setbacks, statutory cap, solar hour & month
 *   Output: 2D SVG polygon/line coordinates, buildable metrics, and solar shadow summary
 * ============================================================
 */

export interface Point2D {
  x: number;
  y: number;
}

export interface SolarPositionResult {
  solarAltitudeDeg: number;
  solarAzimuthDeg: number;
  shadowLengthMultiplier: number;
  shadowDirection: 'South-West' | 'South' | 'South-East';
  /** Ground-plane shadow offset per 1m of building height (+x = East, +y = North). */
  shadowUnitVector: Point2D;
}

export interface IsometricMassingInput {
  parcelAreaM2: number;
  simHeightM: number;
  statutoryHeightCapM: number;
  simCoveragePct: number;
  streetSetbackM: number;
  commonSetbackM: number;
  solarHour: number;
  solarMonth: number;
  viewWidth?: number;
  viewHeight?: number;
}

export interface IsometricMassingScene {
  viewWidth: number;
  viewHeight: number;
  parcelWidthM: number;
  parcelDepthM: number;
  buildableWidthM: number;
  buildableDepthM: number;
  buildableAreaM2: number;
  effectiveFootprintM2: number;
  effectiveCoveragePct: number;
  isSetbackConstrained: boolean;
  exceedsStatutoryHeight: boolean;
  solar: SolarPositionResult;
  shadowLengthM: number;
  parcelPolygon: Point2D[];
  setbackPolygon: Point2D[];
  shadowPolygon: Point2D[];
  buildingBasePolygon: Point2D[];
  buildingTopFace: Point2D[];
  buildingLeftFace: Point2D[];
  buildingRightFace: Point2D[];
  storeyBands: Array<{ left: [Point2D, Point2D]; right: [Point2D, Point2D] }>;
  statutoryCapTopPolygon: Point2D[];
  statutoryCapVerticals: Array<[Point2D, Point2D]>;
  streetEdgeMidpoint: Point2D;
  northArrowOrigin: Point2D;
  northArrowTip: Point2D;
}

const CAPE_TOWN_LAT_DEG = -33.92;
const ISO_COS = Math.cos(Math.PI / 6); // cos(30°) ≈ 0.8660
const ISO_SIN = 0.5; // sin(30°) = 0.5

/**
 * Computes Southern Hemisphere solar position and ground shadow vector
 * for Cape Town (-33.92°S).
 *
 * World coordinate convention:
 *   +x = East, +y = North, +z = Up.
 * At solar noon (12:00) in Cape Town, the sun sits due North (+y),
 * so shadows fall due South (-y). Morning sun in the North-East casts
 * shadows South-West (-x, -y); afternoon sun in the North-West casts
 * shadows South-East (+x, -y).
 */
export function calculateCapeTownSolarPosition(
  solarHour: number,
  solarMonth: number
): SolarPositionResult {
  const clampedMonth = Math.max(1, Math.min(12, solarMonth));
  const dayOfYear = (clampedMonth - 1) * 30 + 15;
  const declinationDeg = -23.45 * Math.cos(((2 * Math.PI) / 365) * (dayOfYear + 10));

  const hourAngleDeg = (solarHour - 12) * 15;
  const latRad = (CAPE_TOWN_LAT_DEG * Math.PI) / 180;
  const decRad = (declinationDeg * Math.PI) / 180;
  const haRad = (hourAngleDeg * Math.PI) / 180;

  const sinAlt =
    Math.sin(latRad) * Math.sin(decRad) +
    Math.cos(latRad) * Math.cos(decRad) * Math.cos(haRad);
  const altRad = Math.asin(Math.max(-1, Math.min(1, sinAlt)));
  const altDeg = Math.round((altRad * 180) / Math.PI);

  // Solar azimuth clockwise from North (0 = North, +90 = East, -90 = West)
  const cosAlt = Math.max(1e-6, Math.cos(altRad));
  const sinAz = (-Math.cos(decRad) * Math.sin(haRad)) / cosAlt;
  const cosAz =
    (Math.sin(decRad) - Math.sin(latRad) * Math.sin(altRad)) /
    (Math.cos(latRad) * cosAlt);
  const sunAzRad = Math.atan2(sinAz, cosAz);
  const solarAzimuthDeg = Math.round(((sunAzRad * 180) / Math.PI + 360) % 360);

  let shadowLengthMultiplier = 0;
  if (altDeg > 5) {
    shadowLengthMultiplier = Math.round((1.0 / Math.tan(altRad)) * 100) / 100;
  }

  let shadowDirection: 'South-West' | 'South' | 'South-East' = 'South';
  if (solarHour < 12) shadowDirection = 'South-West';
  else if (solarHour > 12) shadowDirection = 'South-East';

  // Shadow casts directly opposite the sun direction on the ground plane
  const shadowUnitVector: Point2D =
    shadowLengthMultiplier > 0
      ? {
          x: -Math.sin(sunAzRad) * shadowLengthMultiplier,
          y: -Math.cos(sunAzRad) * shadowLengthMultiplier,
        }
      : { x: 0, y: 0 };

  return {
    solarAltitudeDeg: Math.max(0, altDeg),
    solarAzimuthDeg,
    shadowLengthMultiplier,
    shadowDirection,
    shadowUnitVector,
  };
}

/**
 * Projects a 3D world point (x = East, y = North, z = Up) into 2D isometric SVG space.
 * In SVG coordinates, +x points right and +y points down.
 * Looking from South-East toward North-West:
 *   +x (East) goes down-right, +y (North) goes up-right, +z (Up) goes straight up.
 */
export function projectIsometricPoint(
  x: number,
  y: number,
  z: number,
  originX: number,
  originY: number,
  scale: number
): Point2D {
  return {
    x: Number((originX + (x + y) * ISO_COS * scale).toFixed(2)),
    y: Number((originY + (x - y) * ISO_SIN * scale - z * scale).toFixed(2)),
  };
}

/** Computes the 2D convex hull of a set of points (Andrew's monotone chain). */
function convexHull2D(points: Point2D[]): Point2D[] {
  if (points.length <= 3) return points;
  const sorted = [...points].sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y));
  const cross = (o: Point2D, a: Point2D, b: Point2D) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower: Point2D[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper: Point2D[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  upper.pop();
  lower.pop();
  return [...lower, ...upper];
}

/** Converts an array of 2D points to an SVG `points` attribute string. */
export function toSvgPoints(points: Point2D[]): string {
  return points.map((p) => `${p.x},${p.y}`).join(' ');
}

/**
 * Computes the complete isometric SVG scene geometry for a schematic rectangular parcel,
 * its setback-inset buildable footprint, extruded building volume, storey lines,
 * statutory height cap wireframe, and Southern Hemisphere ground shadow polygon.
 */
export function computeIsometricMassingScene(
  input: IsometricMassingInput
): IsometricMassingScene {
  const viewWidth = input.viewWidth ?? 360;
  const viewHeight = input.viewHeight ?? 230;
  const safeArea = Math.max(50, input.parcelAreaM2);
  const safeHeight = Math.max(1, input.simHeightM);
  const safeCap = Math.max(1, input.statutoryHeightCapM);
  const safeCoverage = Math.max(5, Math.min(100, input.simCoveragePct));
  const safeStreetSetback = Math.max(0, input.streetSetbackM);
  const safeCommonSetback = Math.max(0, input.commonSetbackM);

  // Schematic rectangular erf with 1.35:1 depth-to-width ratio
  const aspectRatio = 1.35;
  const parcelWidthM = Math.sqrt(safeArea / aspectRatio);
  const parcelDepthM = safeArea / parcelWidthM;

  // Street edge is at y = -parcelDepthM / 2 (front/South); rear/side edges are common boundaries
  const halfW = parcelWidthM / 2;
  const halfD = parcelDepthM / 2;

  const clampedCommonX = Math.min(safeCommonSetback, Math.max(0, halfW - 1));
  const clampedStreet = Math.min(safeStreetSetback, Math.max(0, parcelDepthM - 2));
  const clampedRear = Math.min(
    safeCommonSetback,
    Math.max(0, parcelDepthM - clampedStreet - 2)
  );

  const setbackMinX = -halfW + clampedCommonX;
  const setbackMaxX = halfW - clampedCommonX;
  const setbackMinY = -halfD + clampedStreet;
  const setbackMaxY = halfD - clampedRear;

  const buildableWidthM = Math.max(1, setbackMaxX - setbackMinX);
  const buildableDepthM = Math.max(1, setbackMaxY - setbackMinY);
  const buildableAreaM2 = Math.round(Math.min(safeArea, buildableWidthM * buildableDepthM));

  const targetFootprintM2 = (safeArea * safeCoverage) / 100;
  const effectiveFootprintM2 = Math.round(Math.min(targetFootprintM2, buildableAreaM2));
  const effectiveCoveragePct = Math.round((effectiveFootprintM2 / safeArea) * 100);
  const isSetbackConstrained = targetFootprintM2 > buildableAreaM2 + 0.5;

  // Scale building footprint proportionally inside the buildable setback box
  const fillRatio = Math.sqrt(Math.max(0.05, Math.min(1, effectiveFootprintM2 / Math.max(1, buildableAreaM2))));
  const bldgW = buildableWidthM * fillRatio;
  const bldgD = buildableDepthM * fillRatio;
  const bldgCenterX = (setbackMinX + setbackMaxX) / 2;
  const bldgCenterY = (setbackMinY + setbackMaxY) / 2;

  const bx0 = bldgCenterX - bldgW / 2;
  const bx1 = bldgCenterX + bldgW / 2;
  const by0 = bldgCenterY - bldgD / 2;
  const by1 = bldgCenterY + bldgD / 2;

  // Compute isometric scale so the parcel + max height fit comfortably in the SVG viewBox
  const maxVisualHeightM = Math.max(safeHeight, safeCap);
  const spanX = (parcelWidthM + parcelDepthM) * ISO_COS;
  const spanY = (parcelWidthM + parcelDepthM) * ISO_SIN + maxVisualHeightM;
  const scaleX = (viewWidth * 0.68) / Math.max(1, spanX);
  const scaleY = (viewHeight * 0.68) / Math.max(1, spanY);
  const scale = Math.min(scaleX, scaleY);

  const originX = viewWidth * 0.5;
  const originY = viewHeight * 0.64 + (maxVisualHeightM * scale) * 0.14;

  const proj = (x: number, y: number, z = 0) =>
    projectIsometricPoint(x, y, z, originX, originY, scale);

  const parcelPolygon = [
    proj(-halfW, -halfD, 0),
    proj(halfW, -halfD, 0),
    proj(halfW, halfD, 0),
    proj(-halfW, halfD, 0),
  ];

  const setbackPolygon = [
    proj(setbackMinX, setbackMinY, 0),
    proj(setbackMaxX, setbackMinY, 0),
    proj(setbackMaxX, setbackMaxY, 0),
    proj(setbackMinX, setbackMaxY, 0),
  ];

  // Building base corners:
  // SW = (bx0, by0), SE = (bx1, by0), NE = (bx1, by1), NW = (bx0, by1)
  const bSW = proj(bx0, by0, 0);
  const bSE = proj(bx1, by0, 0);
  const bNE = proj(bx1, by1, 0);
  const bNW = proj(bx0, by1, 0);

  const tSW = proj(bx0, by0, safeHeight);
  const tSE = proj(bx1, by0, safeHeight);
  const tNE = proj(bx1, by1, safeHeight);
  const tNW = proj(bx0, by1, safeHeight);

  const buildingBasePolygon = [bSW, bSE, bNE, bNW];
  const buildingTopFace = [tSW, tSE, tNE, tNW];
  // Viewer looks from South-East: South-West to South-East is the left-facing facade,
  // and South-East to North-East is the right-facing facade.
  const buildingLeftFace = [bSW, bSE, tSE, tSW];
  const buildingRightFace = [bSE, bNE, tNE, tSE];

  // Storey horizontal bands every 3.0m
  const storeyBands: Array<{ left: [Point2D, Point2D]; right: [Point2D, Point2D] }> = [];
  for (let z = 3; z < safeHeight - 0.4; z += 3) {
    const sSW = proj(bx0, by0, z);
    const sSE = proj(bx1, by0, z);
    const sNE = proj(bx1, by1, z);
    storeyBands.push({
      left: [sSW, sSE],
      right: [sSE, sNE],
    });
  }

  // Statutory height cap wireframe
  const cSW = proj(bx0, by0, safeCap);
  const cSE = proj(bx1, by0, safeCap);
  const cNE = proj(bx1, by1, safeCap);
  const cNW = proj(bx0, by1, safeCap);
  const statutoryCapTopPolygon = [cSW, cSE, cNE, cNW];
  const statutoryCapVerticals: Array<[Point2D, Point2D]> = [
    [bSW, cSW],
    [bSE, cSE],
    [bNE, cNE],
    [bNW, cNW],
  ];

  // Southern Hemisphere solar shadow polygon
  const solar = calculateCapeTownSolarPosition(input.solarHour, input.solarMonth);
  const shadowLengthM = Number((safeHeight * solar.shadowLengthMultiplier).toFixed(1));

  // Clamp visual shadow reach so extreme low-angle rays stay cleanly inside the schematic viewport
  const maxVisualShadowM = Math.max(parcelWidthM, parcelDepthM) * 1.15;
  const rawDx = solar.shadowUnitVector.x * safeHeight;
  const rawDy = solar.shadowUnitVector.y * safeHeight;
  const rawLen = Math.hypot(rawDx, rawDy);
  const visualFactor = rawLen > maxVisualShadowM && rawLen > 0 ? maxVisualShadowM / rawLen : 1;
  const sdx = rawDx * visualFactor;
  const sdy = rawDy * visualFactor;

  const baseWorldCorners: Point2D[] = [
    { x: bx0, y: by0 },
    { x: bx1, y: by0 },
    { x: bx1, y: by1 },
    { x: bx0, y: by1 },
  ];
  const shadowWorldPoints: Point2D[] =
    rawLen > 0.05
      ? [
          ...baseWorldCorners,
          ...baseWorldCorners.map((pt) => ({ x: pt.x + sdx, y: pt.y + sdy })),
        ]
      : baseWorldCorners;
  const shadowHullWorld = convexHull2D(shadowWorldPoints);
  const shadowPolygon = shadowHullWorld.map((pt) => proj(pt.x, pt.y, 0));

  const streetEdgeMidpoint = proj(halfW * 0.45, -halfD - Math.max(2.8, parcelDepthM * 0.15), 0);

  // North compass arrow in upper-right corner of SVG
  const northArrowOrigin = { x: viewWidth - 36, y: 34 };
  const northArrowTip = {
    x: Number((northArrowOrigin.x + ISO_COS * 16).toFixed(2)),
    y: Number((northArrowOrigin.y - ISO_SIN * 16).toFixed(2)),
  };

  return {
    viewWidth,
    viewHeight,
    parcelWidthM: Number(parcelWidthM.toFixed(1)),
    parcelDepthM: Number(parcelDepthM.toFixed(1)),
    buildableWidthM: Number(buildableWidthM.toFixed(1)),
    buildableDepthM: Number(buildableDepthM.toFixed(1)),
    buildableAreaM2,
    effectiveFootprintM2,
    effectiveCoveragePct,
    isSetbackConstrained,
    exceedsStatutoryHeight: safeHeight > safeCap + 0.05,
    solar,
    shadowLengthM,
    parcelPolygon,
    setbackPolygon,
    shadowPolygon,
    buildingBasePolygon,
    buildingTopFace,
    buildingLeftFace,
    buildingRightFace,
    storeyBands,
    statutoryCapTopPolygon,
    statutoryCapVerticals,
    streetEdgeMidpoint,
    northArrowOrigin,
    northArrowTip,
  };
}
