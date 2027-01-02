/**
 * ============================================================
 * FILE: src/services/permitwise/CadastralAssemblyService.ts
 * PURPOSE:
 *   Pure, server-side cadastral union and contiguity engine for multi-parcel site
 *   assembly (PBI-030 / FEAT-PERM-003 / QDR-111..119). Decides whether erven are
 *   legally adjoining under Rook's contiguity, partitions non-contiguous
 *   assemblages into connected clusters, dissolves internal boundaries, and
 *   reports split-zoning and servitude advisories.
 *
 * RESPONSIBILITIES:
 *   - Validate a parcel payload (SG26, geometry, 20-parcel cap)
 *   - Pairwise Rook adjacency with a metric sliver tolerance (default 50 mm)
 *   - Connected-component partitioning (union-find) with per-cluster union
 *   - Internal common boundary metric + servitude / split-zoning advisories
 *   - Express route handler for POST /api/permitwise/assembly/evaluate
 *
 * ARCHITECTURE ROLE:
 *   Imported by `server.ts` (authenticated, rate-limited route). Deliberately
 *   free of Firestore, Express types and browser imports so it runs unchanged in
 *   `tsx --test`. The browser's `src/services/siteAssemblyService.ts` keeps its own
 *   cheaper contiguity heuristic; see CHANGE NOTES for why it does not delegate.
 *
 * KEY ELEMENTS:
 *   - evaluateAssembly(request) -> AssemblyEvaluationResult
 *   - checkRookContiguity(a, b, toleranceM) -> PairAdjacency
 *   - handleAssemblyEvaluationRequest(req, res)
 *
 * DEPENDENCIES:
 *   - @turf/buffer, @turf/intersect, @turf/union, @turf/area, @turf/length,
 *     @turf/bbox, @turf/centroid, @turf/point-to-polygon-distance
 *   - ./StatutoryHardBlockerService (only for the shared `isValidSg26`)
 *
 * DATA FLOW:
 *   Input:  AssemblyEvaluationRequest (EPSG:4326 [lng, lat] GeoJSON polygons)
 *   Output: AssemblyEvaluationResult (cluster geometries still EPSG:4326)
 *
 * CHANGE NOTES:
 *   - Adjacency is decided by the *buffered perimeter identity*, not by
 *     `@turf/intersect` returning a LineString. Measured on turf 7.4: two polygons
 *     sharing a full edge return `null` from `intersect`, so the plan's original
 *     "intersection must be a LineString" test cannot be implemented. Buffering A
 *     by the tolerance and taking (p_bufferA + p_B - p_union) / 2 gives 11.17 m for
 *     a real 11.12 m shared edge, 11.15 m across a 27 mm digitised gap, 0.09 m for a
 *     corner touch and 0 m beyond tolerance. The 0.09 m is the rounded-corner arc
 *     (pi*t/2); `ADJACENCY_MULTIPLE * tolerance` (0.2 m) separates it from real edges.
 *   - A metric snap *grid* is not used: quantising to 50 mm cannot deterministically
 *     heal a sub-cell gap and can widen it to 50 mm. Tolerance buffering is the
 *     mechanism that actually satisfies QDR-111's intent (heal <=50 mm slivers,
 *     reject corner touches); recorded as a deviation in the plan change notes.
 *   - A tolerance-healed cluster keeps the raw union, which is a MultiPolygon for a
 *     sliver gap, and is flagged `sliverGapHealed` + `CADASTRAL_SLIVER_GAP_HEALED`
 *     rather than silently inflating the geometry by buffering.
 *
 * AI AGENT NOTES:
 *   - Never replace the buffered perimeter identity with `booleanIntersects` or a
 *     bbox test: both call corner touches contiguous.
 *   - `internalCommonBoundaryLengthMeters` sums per-pair shared lengths; do not
 *     recompute it from cluster perimeters (that loses sliver-healed pairs).
 *   - Keep this module free of browser/Firestore imports; `tsx --test` depends on it.
 * ============================================================
 */

import buffer from '@turf/buffer';
import intersect from '@turf/intersect';
import union from '@turf/union';
import area from '@turf/area';
import length from '@turf/length';
import bbox from '@turf/bbox';
import centroid from '@turf/centroid';
import pointToPolygonDistance from '@turf/point-to-polygon-distance';
import type { Feature, Polygon, MultiPolygon } from 'geojson';
import { isValidSg26 } from './StatutoryHardBlockerService';
import type {
  AssemblyAdjoiningPair,
  AssemblyAdvisoryNotice,
  AssemblyCluster,
  AssemblyEvaluationRequest,
  AssemblyEvaluationResult,
  AssemblyLayerCoverageStatus,
  AssemblyParcelSummary,
  AssemblyServitudeSummary,
  AssemblyZoningSlice,
  CadastralParcelInput,
} from '../../types/siteAssembly';

export const MAX_ASSEMBLY_PARCELS = 20;
export const DEFAULT_SNAP_TOLERANCE_MM = 50;
export const ENGINE_VERSION = 'pbi030-1.0.0';
export const DMS_VERSION = 'DMS 2015';

/** Metres of real shared boundary below which an exact union is not contiguous. */
const MIN_EXACT_SHARED_BOUNDARY_M = 0.05;
/**
 * Adjacency threshold as a multiple of the tolerance. A corner touch can only ever
 * produce a quarter-disc of overlap (pi*t^2/4) plus its arc noise (~pi*t/2), both
 * well under 4t; any real shared edge longer than 4t clears it comfortably.
 */
const ADJACENCY_MULTIPLE = 4;
/** Degrees per metre at the equator, used only for the cheap bbox pre-filter. */
const METRES_PER_DEGREE = 111320;

type Ring = Feature<Polygon | MultiPolygon>;

export interface PairAdjacency {
  adjacent: boolean;
  /** Metres of boundary dissolved by the union, measured through the tolerance buffer. */
  sharedLengthMeters: number;
  /** True when the pair meets only at a vertex (rejected under Rook's contiguity). */
  cornerTouch: boolean;
  /** True when adjacency exists only because the tolerance bridged a digitised gap. */
  sliverHealed: boolean;
}

const perimeterMeters = (g: Ring): number =>
  length(g as never, { units: 'kilometers' }) * 1000;

const featureCollection = (features: Ring[]) =>
  ({ type: 'FeatureCollection', features }) as never;

function unionAll(geometries: Ring[]): Ring | null {
  let merged: Ring | null = geometries[0] ?? null;
  for (let i = 1; i < geometries.length; i += 1) {
    if (!merged) return null;
    const next = union(featureCollection([merged, geometries[i]])) as Ring | null;
    if (!next) return null;
    merged = next;
  }
  return merged;
}

/**
 * Rook's contiguity test for one pair. `toleranceM` is the maximum digitised gap
 * that still counts as a shared boundary (default 0.05 m = 50 mm).
 */
export function checkRookContiguity(
  a: Ring,
  b: Ring,
  toleranceM: number = DEFAULT_SNAP_TOLERANCE_MM / 1000,
): PairAdjacency {
  const exactUnion = union(featureCollection([a, b])) as Ring | null;
  const exactShared = exactUnion
    ? (perimeterMeters(a) + perimeterMeters(b) - perimeterMeters(exactUnion)) / 2
    : 0;

  const bufferedA = buffer(a, toleranceM / 1000, { units: 'kilometers' }) as Ring | undefined;
  if (!bufferedA) {
    return { adjacent: false, sharedLengthMeters: 0, cornerTouch: false, sliverHealed: false };
  }

  const bufferedUnion = union(featureCollection([bufferedA, b])) as Ring | null;
  const shared = bufferedUnion
    ? (perimeterMeters(bufferedA) + perimeterMeters(b) - perimeterMeters(bufferedUnion)) / 2
    : 0;

  const adjacent = shared >= toleranceM * ADJACENCY_MULTIPLE;
  const sliverHealed = adjacent && exactShared < MIN_EXACT_SHARED_BOUNDARY_M;

  // Only pay for the probe when the pair is in contact but was rejected: that is
  // exactly the corner-touch case (a rounded corner produces a tiny overlap area).
  let cornerTouch = false;
  if (!adjacent && shared > 0) {
    const probe = intersect(featureCollection([bufferedA, b])) as Ring | null;
    cornerTouch = probe != null && area(probe) > 0;
  }

  return { adjacent, sharedLengthMeters: adjacent ? shared : 0, cornerTouch, sliverHealed };
}

function bboxDistanceDegrees(a: Ring, b: Ring): number {
  const [aMinX, aMinY, aMaxX, aMaxY] = bbox(a);
  const [bMinX, bMinY, bMaxX, bMaxY] = bbox(b);
  const dx = Math.max(0, Math.max(aMinX - bMaxX, bMinX - aMaxX));
  const dy = Math.max(0, Math.max(aMinY - bMaxY, bMinY - aMaxY));
  return Math.hypot(dx, dy);
}

export interface ParcelValidationFailure {
  ok: false;
  code: 'INVALID_PARCEL_PAYLOAD' | 'EXCEEDS_ASSEMBLY_CAP';
  message: string;
}

export type ParcelValidation = { ok: true } | ParcelValidationFailure;

export function validateParcelInputs(parcels: unknown): ParcelValidation {
  if (!Array.isArray(parcels) || parcels.length === 0) {
    return {
      ok: false,
      code: 'INVALID_PARCEL_PAYLOAD',
      message: 'At least one parcel is required.',
    };
  }
  if (parcels.length > MAX_ASSEMBLY_PARCELS) {
    return {
      ok: false,
      code: 'EXCEEDS_ASSEMBLY_CAP',
      message: `A maximum of ${MAX_ASSEMBLY_PARCELS} parcels may be evaluated per request.`,
    };
  }

  for (const [index, raw] of parcels.entries()) {
    const parcel = raw as Partial<CadastralParcelInput> | null;
    if (!parcel || typeof parcel !== 'object') {
      return {
        ok: false,
        code: 'INVALID_PARCEL_PAYLOAD',
        message: `Parcel at index ${index} is not an object.`,
      };
    }
    if (typeof parcel.sg26 !== 'string' || !isValidSg26(parcel.sg26)) {
      return {
        ok: false,
        code: 'INVALID_PARCEL_PAYLOAD',
        message: `Parcel at index ${index} has an invalid SG26 cadastral key.`,
      };
    }
    const geometry = parcel.geometry as Feature | undefined;
    const geometryType = geometry?.geometry?.type;
    if (geometry?.type !== 'Feature' || (geometryType !== 'Polygon' && geometryType !== 'MultiPolygon')) {
      return {
        ok: false,
        code: 'INVALID_PARCEL_PAYLOAD',
        message: `Parcel ${parcel.sg26} must carry a Polygon or MultiPolygon GeoJSON Feature.`,
      };
    }
    const rings = geometryType === 'Polygon'
      ? (geometry.geometry as Polygon).coordinates
      : (geometry.geometry as MultiPolygon).coordinates.flat();
    const closedAndSized = rings.every((ring) => ring.length >= 4);
    if (!closedAndSized) {
      return {
        ok: false,
        code: 'INVALID_PARCEL_PAYLOAD',
        message: `Parcel ${parcel.sg26} has a degenerate polygon ring.`,
      };
    }
  }

  return { ok: true };
}

function zoningBreakdown(parcels: CadastralParcelInput[]): AssemblyZoningSlice[] {
  const totals = new Map<string, number>();
  for (const parcel of parcels) {
    const parcelArea = parcel.areaSqm > 0 ? parcel.areaSqm : area(parcel.geometry);
    const key = parcel.zoningCode?.trim().toUpperCase() || 'UNKNOWN';
    totals.set(key, (totals.get(key) ?? 0) + parcelArea);
  }
  const sum = [...totals.values()].reduce((acc, value) => acc + value, 0) || 1;
  return [...totals.entries()]
    .map(([zoningCode, sliceArea]) => ({
      zoningCode,
      areaSqm: Math.round(sliceArea * 100) / 100,
      percentage: Math.round((sliceArea / sum) * 10000) / 100,
    }))
    .sort((a, b) => b.areaSqm - a.areaSqm);
}

/** Union-find over the adjacency graph, returning arrays of parcel indices. */
function connectedComponents(count: number, edges: Array<[number, number]>): number[][] {
  const parent = Array.from({ length: count }, (_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  for (const [a, b] of edges) {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent[rootB] = rootA;
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < count; i += 1) {
    const root = find(i);
    const bucket = groups.get(root);
    if (bucket) bucket.push(i);
    else groups.set(root, [i]);
  }
  return [...groups.values()];
}

function clusterDistanceMeters(a: AssemblyCluster, b: AssemblyCluster): number {
  const aToB = pointToPolygonDistance(centroid(a.geometry), b.geometry, { units: 'meters' });
  const bToA = pointToPolygonDistance(centroid(b.geometry), a.geometry, { units: 'meters' });
  const distances = [aToB, bToA].filter((value): value is number => typeof value === 'number');
  return distances.length > 0 ? Math.min(...distances) : 0;
}

/**
 * Evaluates a multi-parcel assemblage. Pure: no I/O, no clock beyond `evaluatedAt`.
 */
export function evaluateAssembly(request: AssemblyEvaluationRequest): AssemblyEvaluationResult {
  const parcels = request.parcels;
  const toleranceMm = request.options?.snapToleranceMm ?? DEFAULT_SNAP_TOLERANCE_MM;
  const toleranceM = Math.max(toleranceMm, 0) / 1000;
  const allowSplitZoning = request.options?.allowSplitZoning ?? true;

  const edges: Array<[number, number]> = [];
  const adjoiningPairs: AssemblyAdjoiningPair[] = [];
  const cornerTouchPairs: Array<[number, number]> = [];
  const healedPairs: Array<[number, number]> = [];
  let internalCommonBoundaryLengthMeters = 0;

  const prefilterDegrees = (toleranceM * ADJACENCY_MULTIPLE) / METRES_PER_DEGREE;

  for (let i = 0; i < parcels.length; i += 1) {
    for (let j = i + 1; j < parcels.length; j += 1) {
      const a = parcels[i].geometry;
      const b = parcels[j].geometry;
      // Cheap rejection first: QDR-117 O(N^2) bounding-box pre-filter.
      if (bboxDistanceDegrees(a, b) > prefilterDegrees) continue;

      const pair = checkRookContiguity(a, b, toleranceM);
      if (pair.adjacent) {
        edges.push([i, j]);
        internalCommonBoundaryLengthMeters += pair.sharedLengthMeters;
        adjoiningPairs.push({
          sg26A: parcels[i].sg26.trim().toUpperCase(),
          sg26B: parcels[j].sg26.trim().toUpperCase(),
          zoningCodeA: parcels[i].zoningCode?.trim().toUpperCase() || 'UNKNOWN',
          zoningCodeB: parcels[j].zoningCode?.trim().toUpperCase() || 'UNKNOWN',
          sharedLengthMeters: Math.round(pair.sharedLengthMeters * 100) / 100,
        });
        if (pair.sliverHealed) healedPairs.push([i, j]);
      } else if (pair.cornerTouch) {
        cornerTouchPairs.push([i, j]);
      }
    }
  }

  const groups = connectedComponents(parcels.length, edges);
  const clusters: AssemblyCluster[] = groups.map((indices, clusterIndex) => {
    const clusterParcels = indices.map((index) => parcels[index]);
    const geometries = clusterParcels.map((parcel) => parcel.geometry);
    const merged = unionAll(geometries) ?? geometries[0];
    const breakdown = zoningBreakdown(clusterParcels);
    return {
      clusterId: `cluster-${clusterIndex + 1}`,
      isPrimary: false,
      parcelSg26s: clusterParcels.map((parcel) => parcel.sg26.trim().toUpperCase()),
      totalAreaSqm: Math.round(area(merged) * 100) / 100,
      perimeterMeters: Math.round(perimeterMeters(merged) * 100) / 100,
      geometry: merged,
      hasSplitZoning: breakdown.length > 1,
      sliverGapHealed: healedPairs.some(([i, j]) => indices.includes(i) && indices.includes(j)),
      zoningBreakdown: breakdown,
    };
  });

  // Largest cluster is the primary one; ties resolve to the earliest submitted parcel.
  let primaryIndex = 0;
  clusters.forEach((cluster, index) => {
    if (cluster.totalAreaSqm > clusters[primaryIndex].totalAreaSqm) primaryIndex = index;
  });
  if (clusters[primaryIndex]) clusters[primaryIndex].isPrimary = true;
  const primaryCluster = clusters[primaryIndex] ?? null;

  const advisories: AssemblyAdvisoryNotice[] = [];

  if (cornerTouchPairs.length > 0) {
    advisories.push({
      code: 'DIAGONAL_CORNER_TOUCH_REJECTED',
      severity: 'WARNING',
      title: 'Corner contact does not create a shared boundary',
      message:
        'These erven meet at a single point. A point touch cannot carry a shared building envelope or be consolidated under the Municipal Planning By-Law without a pinched land parcel.',
      affectedSg26s: cornerTouchPairs.map(([i, j]) => parcels[i].sg26).concat(
        cornerTouchPairs.map(([, j]) => parcels[j].sg26),
      ),
    });
  }

  if (healedPairs.length > 0) {
    advisories.push({
      code: 'CADASTRAL_SLIVER_GAP_HEALED',
      severity: 'INFO',
      title: 'Digitised survey sliver treated as a shared boundary',
      message: `One or more boundaries are separated by less than ${toleranceMm} mm, consistent with a datum-conversion artefact in the municipal cadastre. The union geometry therefore remains a multipart shape; confirm the shared boundary against the Surveyor-General diagram before relying on it.`,
    });
  }

  if (clusters.length > 1) {
    advisories.push({
      code: 'NON_CONTIGUOUS_ASSEMBLY',
      severity: 'WARNING',
      title: 'The assemblage is not fully contiguous',
      message: `The submitted erven form ${clusters.length} separate clusters. Only the primary cluster can be consolidated; the remaining erven need a connector erf or a road closure.`,
      affectedSg26s: clusters.filter((cluster) => !cluster.isPrimary).flatMap((cluster) => cluster.parcelSg26s),
    });
  }

  const splitZoningClusters = clusters.filter((cluster) => cluster.hasSplitZoning);
  if (splitZoningClusters.length > 0) {
    advisories.push({
      code: 'SPLIT_ZONING_APPLICATION_REQUIRED',
      severity: allowSplitZoning ? 'WARNING' : 'BLOCKER',
      title: 'Split zoning across the assemblage',
      message:
        'The erven carry different base zonings. They can be unioned geometrically, but the combined envelope cannot exercise unified development rights until a rezoning or consolidation application is approved.',
      affectedSg26s: splitZoningClusters.flatMap((cluster) => cluster.parcelSg26s),
    });
  }

  const totalAssembledAreaSqm =
    Math.round(clusters.reduce((sum, cluster) => sum + cluster.totalAreaSqm, 0) * 100) / 100;

  const validServitudeOverlaps = (request.options?.servitudeOverlaps ?? []).filter(
    (item) => typeof item.encumberedAreaSqm === 'number' && Number.isFinite(item.encumberedAreaSqm) && item.encumberedAreaSqm > 0,
  );
  const servitudeCoverageStatus: AssemblyLayerCoverageStatus =
    request.options?.servitudeLayerCoverage ??
    (validServitudeOverlaps.length > 0
      ? (validServitudeOverlaps.find((item) => item.coverageStatus)?.coverageStatus ?? 'USER_SUPPLIED_UNVERIFIED')
      : 'UNKNOWN_COVERAGE');

  let servitudeSummary: AssemblyServitudeSummary | undefined;
  if (validServitudeOverlaps.length > 0) {
    const totalEncumberedAreaSqm =
      Math.round(validServitudeOverlaps.reduce((sum, item) => sum + item.encumberedAreaSqm, 0) * 100) / 100;
    const encumberedPercent =
      totalAssembledAreaSqm > 0
        ? Math.min(100, Math.round((totalEncumberedAreaSqm / totalAssembledAreaSqm) * 10000) / 100)
        : 0;
    servitudeSummary = {
      totalEncumberedAreaSqm,
      encumberedPercent,
      overlapCount: validServitudeOverlaps.length,
      coverageStatus: servitudeCoverageStatus,
    };

    const affectedSg26s = Array.from(
      new Set(validServitudeOverlaps.flatMap((item) => item.affectedSg26s ?? [])),
    );
    const boundaryNote =
      internalCommonBoundaryLengthMeters > 0
        ? ` Additionally, ${internalCommonBoundaryLengthMeters.toFixed(1)} m of dissolved internal boundary requires title-deed verification.`
        : '';

    advisories.push({
      code: 'SERVITUDE_INVESTIGATION_ADVISORY',
      severity: 'WARNING',
      title: 'Servitude corridor overlap reduces buildable assemblage footprint',
      message: `${validServitudeOverlaps.length} servitude corridor(s) encumber approximately ${totalEncumberedAreaSqm.toFixed(1)} m² (${encumberedPercent.toFixed(1)}% of assembled area) [coverage: ${servitudeCoverageStatus}]. Registered servitudes do not lapse on consolidation and require formal title-deed and valuation review.${boundaryNote}`,
      ...(affectedSg26s.length > 0 ? { affectedSg26s } : {}),
    });
  } else if (internalCommonBoundaryLengthMeters > 0) {
    advisories.push({
      code: 'SERVITUDE_INVESTIGATION_ADVISORY',
      severity: 'INFO',
      title: 'Internal boundaries dissolved — check registered servitudes',
      message: `About ${internalCommonBoundaryLengthMeters.toFixed(1)} m of internal boundary falls away for building setback purposes. Authoritative municipal servitude GIS coverage is ${servitudeCoverageStatus}; registered servitudes (stormwater, sewer, electricity) along that line do not lapse on consolidation and must be checked against the title deeds.`,
    });
  }

  let minimumClusterDistanceMeters: number | undefined;
  if (clusters.length > 1 && primaryCluster) {
    const others = clusters.filter((cluster) => cluster !== primaryCluster);
    minimumClusterDistanceMeters = Math.round(
      Math.min(...others.map((cluster) => clusterDistanceMeters(primaryCluster, cluster))) * 100,
    ) / 100;
  }

  const disconnectedParcels = primaryCluster
    ? parcels
        .map((parcel) => parcel.sg26.trim().toUpperCase())
        .filter((sg26) => !primaryCluster.parcelSg26s.includes(sg26))
    : [];

  const normalizedParcels: AssemblyParcelSummary[] = parcels.map((parcel) => ({
    sg26: parcel.sg26.trim().toUpperCase(),
    erfNumber: parcel.erfNumber,
    allotmentArea: parcel.allotmentArea ?? '',
    zoningCode: parcel.zoningCode?.trim().toUpperCase() || 'UNKNOWN',
    areaSqm:
      parcel.areaSqm > 0
        ? Math.round(parcel.areaSqm * 100) / 100
        : Math.round(area(parcel.geometry) * 100) / 100,
  }));

  return {
    isContiguous: clusters.length === 1,
    totalParcelsSubmitted: parcels.length,
    clusterCount: clusters.length,
    clusters,
    primaryCluster,
    disconnectedParcels,
    totalAssembledAreaSqm,
    internalCommonBoundaryLengthMeters: Math.round(internalCommonBoundaryLengthMeters * 100) / 100,
    ...(minimumClusterDistanceMeters !== undefined ? { minimumClusterDistanceMeters } : {}),
    parcels: normalizedParcels,
    adjoiningPairs,
    advisories,
    servitudeCoverageStatus,
    ...(servitudeSummary ? { servitudeSummary } : {}),
    evaluatedAt: new Date().toISOString(),
    versionPinned: { engineVersion: ENGINE_VERSION, dmsVersion: DMS_VERSION },
  };
}

/**
 * Express route handler for POST /api/permitwise/assembly/evaluate.
 * The real chain also runs `planningLimiter` and `requireAuth`, so this guard is
 * the fail-closed second line used by the contract tests.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface AssemblyRouteDeps {}

export async function handleAssemblyEvaluationRequest(
  req: {
    body?: Partial<AssemblyEvaluationRequest> | null;
    auth?: { decodedToken?: { uid?: unknown } };
  },
  res: {
    status: (code: number) => { json: (body: unknown) => unknown };
    json: (body: unknown) => unknown;
  },
  _deps?: AssemblyRouteDeps,
): Promise<void> {
  const uid = req.auth?.decodedToken?.uid;
  if (typeof uid !== 'string' || uid.trim() === '') {
    res.status(401).json({
      success: false,
      code: 'UNAUTHENTICATED',
      error: 'Authentication is required to evaluate a site assembly.',
    });
    return;
  }

  const parcels = req.body?.parcels;
  const validation = validateParcelInputs(parcels);
  if (validation.ok === false) {
    res.status(400).json({ success: false, code: validation.code, error: validation.message });
    return;
  }

  try {
    const result = evaluateAssembly({
      parcels: parcels as CadastralParcelInput[],
      options: req.body?.options,
    });
    res.status(200).json({ success: true, data: result });
  } catch (error) {
    res.status(422).json({
      success: false,
      code: 'ASSEMBLY_EVALUATION_FAILED',
      error: 'The supplied geometries could not be evaluated as a cadastral assemblage.',
      detail: error instanceof Error ? error.message : String(error),
    });
  }
}
