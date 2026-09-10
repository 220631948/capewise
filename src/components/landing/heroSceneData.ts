/**
 * ============================================================
 * FILE: src/components/landing/heroSceneData.ts
 * PURPOSE:
 *   Provides the static, deterministic hero Scene dataset consumed by
 *   the unified single-WebGL hero canvas (TerrainHeroMap). Produces
 *   an illustrative Cape Town CBD parcel grid, three pre-computed
 *   analysis rings, and three animated data-flow arcs in EPSG:4326
 *   [longitude, latitude] with zero network fetch and zero runtime
 *   geospatial dependencies.
 *
 * RESPONSIBILITIES:
 *   - Emit the HeroSceneDataBundle contract from heroCanvasTypes.ts
 *   - Generate ~80 illustrative CBD parcels (grid, center removed)
 *   - Generate 3 analysis ring polygons via planar trigonometry
 *   - Generate 3 data-flow LineStrings (quadratic Bezier arcs)
 *
 * ARCHITECTURE ROLE:
 *   Consumed by TerrainHeroMap.tsx as source data for vector layers.
 *   Deliberately maplibre-free and turf-free so the `building`,
 *   `parcels`, `analysis`, and `flows` layers do not burden the
 *   static landing chunk; live sandbox buffers stay in the overlay
 *   (SandboxPanel) and use @turf/turf at app level.
 *
 * KEY ELEMENTS:
 *   - heroSceneData: HeroSceneDataBundle (parcels, rings, flows, center)
 *   - helpers: parcelPolygon, circlePolygon, flowLine
 *
 * DEPENDENCIES:
 *   - type-only imports from 'geojson' and './heroCanvasTypes'
 *
 * DATA FLOW:
 *   Input:
 *     - SCENE_CENTER, street/zoning fixtures, arc targets (module consts)
 *   Output:
 *     - heroSceneData bundle used to seed MapLibre geoJSON sources
 *
 * CHANGE NOTES:
 *   - Parcel coordinates are illustrative, NOT the statutory valuation
 *     roll; the module carries NO valuation figures (AGENTS.md §5).
 *   - Rings are geometric circles, not conical Turf buffers; radii in
 *     km rendered as dashed line layers.
 *   - All coordinates are [longitude, latitude]; order must never swap.
 *
 * AI AGENT NOTES:
 *   - Keep this module dependency-free: no maplibre, turf, or React.
 *   - Do not add real-money or valuation fields to parcel properties.
 *   - Grid math must stay deterministic (no Math.random).
 * ============================================================
 */
import type {
  Feature,
  LineString,
  Polygon,
  Position,
} from "geojson";
import type {
  FlowProperties,
  HeroSceneDataBundle,
  ParcelAttributes,
  RingProperties,
} from "./heroCanvasTypes";

const SCENE_CENTER: [number, number] = [18.4241, -33.9243];

const GRID_EXTENT = 4;
const STEP_LAT = 0.0006;
const STEP_LON = 0.00045;
const PARCEL_FRACTION = 0.8;

const STREETS = [
  "St Georges Mall",
  "Adderley Street",
  "Long Street",
  "Bree Street",
  "Loop Street",
  "Strand Street",
  "Riebeeck Street",
  "Darling Street",
  "Hout Street",
  "Roeland Street",
] as const;

const ZONING = ["MU", "GB1", "GR1", "SR2", "GN1"] as const;

const RING_RADII_KM = [1.5, 2.75, 4.5] as const;

const FLOW_TARGETS: ReadonlyArray<{ to: Position; label: string }> = [
  { to: [18.6674, -34.0403], label: "Khayelitsha" },
  { to: [18.3775, -33.9055], label: "Sea Point / Atlantic Fringe" },
  { to: [18.445, -33.925], label: "Woodstock / Salt River" },
];

function parcelPolygon(
  x0: number,
  x1: number,
  y0: number,
  y1: number
): Polygon {
  return {
    type: "Polygon",
    coordinates: [
      [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
        [x0, y0],
      ],
    ],
  };
}

function circlePolygon(radiusKm: number, segments = 64): Polygon {
  const [centerLng, centerLat] = SCENE_CENTER;
  const kmToDeg = 1 / 111.32;
  const lngScale = 1 / Math.cos((centerLat * Math.PI) / 180);
  const coords: Position[] = [];
  for (let i = 0; i <= segments; i += 1) {
    const angle = (i / segments) * Math.PI * 2;
    coords.push([
      centerLng + Math.sin(angle) * radiusKm * kmToDeg * lngScale,
      centerLat + Math.cos(angle) * radiusKm * kmToDeg,
    ]);
  }
  return { type: "Polygon", coordinates: [coords] };
}

function flowLine(from: Position, to: Position, bend = 0.06, points = 40): LineString {
  const [x0, y0] = from;
  const [x1, y1] = to;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const px = -dy / len;
  const py = dx / len;
  const cx = (x0 + x1) / 2 + px * len * bend;
  const cy = (y0 + y1) / 2 + py * len * bend;
  const coords: Position[] = [];
  for (let i = 0; i <= points; i += 1) {
    const t = i / points;
    const mt = 1 - t;
    coords.push([
      mt * mt * x0 + 2 * mt * t * cx + t * t * x1,
      mt * mt * y0 + 2 * mt * t * cy + t * t * y1,
    ]);
  }
  return { type: "LineString", coordinates: coords };
}

const parcelFeatures: Feature<Polygon, ParcelAttributes>[] = [];
let parcelIndex = 0;
for (let row = -GRID_EXTENT; row <= GRID_EXTENT; row += 1) {
  for (let col = -GRID_EXTENT; col <= GRID_EXTENT; col += 1) {
    if (row === 0 && col === 0) {
      continue;
    }
    const inset = (1 - PARCEL_FRACTION) / 2;
    const x0 = SCENE_CENTER[0] + (col - inset) * STEP_LON;
    const x1 = SCENE_CENTER[0] + (col + inset) * STEP_LON;
    const y0 = SCENE_CENTER[1] + (row - inset) * STEP_LAT;
    const y1 = SCENE_CENTER[1] + (row + inset) * STEP_LAT;
    const erfNo = String(1000 + parcelIndex);
    const street = STREETS[(row + col + STREETS.length) % STREETS.length];
    const zoning = ZONING[(Math.abs(row) + Math.abs(col)) % ZONING.length];
    parcelFeatures.push({
      type: "Feature",
      id: `parcel-${row}-${col}`,
      properties: {
        erfNo,
        address: `${30 + Math.abs(col) * 7 + Math.abs(row) * 3} ${street}`,
        zoning,
        ward: "115",
      },
      geometry: parcelPolygon(x0, x1, y0, y1),
    });
    parcelIndex += 1;
  }
}

const ringFeatures: Feature<Polygon, RingProperties>[] = RING_RADII_KM.map(
  (radiusKm) => ({
    type: "Feature",
    id: `ring-${radiusKm}`,
    properties: { radiusKm },
    geometry: circlePolygon(radiusKm),
  })
);

const flowFeatures: Feature<LineString, FlowProperties>[] = FLOW_TARGETS.map(
  (target, index) => ({
    type: "Feature",
    id: `flow-${index}`,
    properties: {
      flowId: `flow-${index}`,
      label: target.label,
    },
    geometry: flowLine(SCENE_CENTER, target.to),
  })
);

const MACRO_TARGETS: ReadonlyArray<{ to: Position; label: string }> = [
  { to: [28.0473, -26.2041], label: "Johannesburg Metro Nexus" },
  { to: [31.0218, -29.8587], label: "Durban Coastal Gateway" },
  { to: [36.8219, -1.2921], label: "Nairobi Intelligence Hub" },
  { to: [-0.1276, 51.5074], label: "London Capital & Valuation Exchange" },
];

const macroFlowFeatures: Feature<LineString, FlowProperties>[] = MACRO_TARGETS.map(
  (target, index) => ({
    type: "Feature",
    id: `macro-flow-${index}`,
    properties: {
      flowId: `macro-flow-${index}`,
      label: target.label,
    },
    geometry: flowLine(SCENE_CENTER, target.to, 0.18, 60),
  })
);

export const heroSceneData: HeroSceneDataBundle = {
  sceneCenter: SCENE_CENTER,
  parcels: { type: "FeatureCollection", features: parcelFeatures },
  rings: { type: "FeatureCollection", features: ringFeatures },
  flows: { type: "FeatureCollection", features: flowFeatures },
  macroFlows: { type: "FeatureCollection", features: macroFlowFeatures },
};