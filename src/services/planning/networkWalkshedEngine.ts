/**
 * ============================================================
 * FILE: src/services/planning/networkWalkshedEngine.ts
 * PURPOSE:
 *   Honest, deterministic network-routed walkshed (isochrone) engine.
 *   Fetches the pedestrian network from Overpass within a bounded radius of
 *   an origin, builds a typed graph, accumulates Dijkstra travel times, and
 *   returns per-interval polygons with explicit computation-method and
 *   provenance fields. Optionally applies Tobler slope decay using REAL
 *   elevation samples; never fabricates slope or network data.
 *
 * RESPONSIBILITIES:
 *   - Fetch + parse a bounded OSM walk network (Overpass QL, node cap enforced)
 *   - Dijkstra travel times (default 4.8 km/h walking speed)
 *   - Optional Tobler slope adjustment on real elevation samples only
 *   - Per-interval polygons (concave hull, convex fallback, method labeled)
 *   - Amenity counting per reachable band via point-in-polygon
 *   - TTL cache; deterministic geometry for identical inputs + network
 *
 * ARCHITECTURE ROLE:
 *   Pure computation module with injected fetch/now. Consumers: Express
 *   POST /api/planning/walkshed, the agent-core accessibility_isochrones
 *   tool, and FifteenMinuteCityService's network method used by MapPage
 *   and PlanningPage. No Firebase/Express/React imports.
 *
 * KEY ELEMENTS:
 *   - computeNetworkWalkshed(params, deps)
 *   - clearWalkshedCache()
 *   - buildOverpassQuery, parseOverpassPayload, dijkstra (exported for tests)
 *   - NetworkWalkshedParams, WalkshedEngineDeps, WalkshedDestination
 *
 * DEPENDENCIES:
 *   - @turf/concave, @turf/convex, @turf/helpers, @turf/area,
 *     @turf/boolean-point-in-polygon (modular imports per AGENTS.md §20)
 *   - @/types/planning (NetworkWalkshedResult), @/types/spatial (Wgs84Coord)
 *
 * DATA FLOW:
 *   Input:
 *     origin [lng, lat] EPSG:4326 (Null-Island rejected), intervalsMinutes,
 *     speedKmH, slopeDecayEnabled, destinations[], maxNodes
 *   Output:
 *     NetworkWalkshedResult { origin, isochrones[], barrierCorridorsEncountered,
 *     computationMethod, calculatedAt, annotations }
 *
 * CHANGE NOTES:
 *   - 2026-10-01: Created for Feature 2. No bundled road-graph fixture:
 *     network data is fetched per request (bounded, cached) so results are
 *     never stale fixtures and no ODbL dataset is redistributed in-repo.
 *     Slope correction only runs on real elevation samples; otherwise the
 *     flat-speed network result is returned with 'slope-not-applied'
 *     annotations (verifiable, never faked).
 *
 * AI AGENT NOTES:
 *   - NEVER silently substitute the fallback model: computationMethod must
 *     flow through to UI/agent output verbatim ('topological_network_flat'
 *     | 'topological_network_tobler' | 'deterministic_network_fallback').
 *   - Null-Island [0,0] and out-of-range coordinates throw (AGENTS.md §2).
 *   - Overpass hosts must stay in sync with the /api/proxy allowlist
 *     (overpass-api.de, overpass.kumi.systems).
 * ============================================================
 */
import { concave } from '@turf/concave';
import { convex } from '@turf/convex';
import { featureCollection, point } from '@turf/helpers';
import { area } from '@turf/area';
import { booleanPointInPolygon } from '@turf/boolean-point-in-polygon';
import type { NetworkWalkshedResult } from '@/types/planning';
import type { Wgs84Coord } from '@/types/spatial';

export interface WalkshedEngineDeps {
  fetch: typeof fetch;
  now: () => Date;
  overpassEndpoint?: string;
  overpassMirror?: string;
  elevationEndpoint?: string;
}

export interface WalkshedDestination {
  lng: number;
  lat: number;
  category: string;
}

export interface NetworkWalkshedParams {
  origin: Wgs84Coord;
  intervalsMinutes?: number[];
  speedKmH?: number;
  slopeDecayEnabled?: boolean;
  destinations?: WalkshedDestination[];
  maxNodes?: number;
}

export const DEFAULT_WALK_SPEED_KMH = 4.8;
export const DEFAULT_INTERVALS_MIN: readonly number[] = [5, 10, 15];
export const DEFAULT_MAX_NODES = 2000;
export const MAX_INTERVAL_MINUTES = 30;
const MAX_QUERY_RADIUS_M = 2200;
const MAX_ELEVATION_SAMPLE_NODES = 400;
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_ENTRIES = 32;
const DEFAULT_OVERPASS_ENDPOINT = 'https://overpass-api.de/api/interpreter';
const DEFAULT_OVERPASS_MIRROR = 'https://overpass.kumi.systems/api/interpreter';
const DEFAULT_ELEVATION_ENDPOINT = 'https://api.open-meteo.com/v1/elevation';

interface GraphNode { id: number; lng: number; lat: number; }
interface GraphEdge { to: number; distM: number; }
interface WalkshedGraph {
  nodes: Map<number, GraphNode>;
  adjacency: Map<number, GraphEdge[]>;
  truncated: boolean;
}

interface CacheEntry { result: NetworkWalkshedResult; expiresAt: number; }
const walkshedCache = new Map<string, CacheEntry>();

/** Clears the in-memory walkshed cache (tests + memory-pressure recovery). */
export function clearWalkshedCache(): void {
  walkshedCache.clear();
}
// ---------------------------------------------------------------------------
// Geo math + input validation
// ---------------------------------------------------------------------------

/** Haversine distance in meters between two [lng, lat] points. */
export function haversineMeters(lng1: number, lat1: number, lng2: number, lat2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function minutesForDistance(distanceM: number, speedKmH: number): number {
  return (distanceM / 1000 / speedKmH) * 60;
}

/**
 * Validates the walkshed origin strictly: array [lng, lat], finite, EPSG:4326
 * range, and Null-Island [0,0] rejection per AGENTS.md §2.
 */
export function assertWalkshedOrigin(origin: Wgs84Coord): [number, number] {
  if (!Array.isArray(origin) || origin.length !== 2) {
    throw new Error('[walkshed] origin must be an EPSG:4326 [lng, lat] tuple');
  }
  const lng = Number(origin[0]);
  const lat = Number(origin[1]);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    throw new Error(`[walkshed] origin contains non-finite values: [${origin[0]}, ${origin[1]}]`);
  }
  if (Math.abs(lng) < 0.0001 && Math.abs(lat) < 0.0001) {
    throw new Error('[walkshed] Null-Island [0,0] rejected per AGENTS.md §2');
  }
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    throw new Error(`[walkshed] origin out of EPSG:4326 range: [${lng}, ${lat}]`);
  }
  return [lng, lat];
}

/** Sanitizes interval minutes: positive, ascending, deduplicated, capped at MAX_INTERVAL_MINUTES. */
export function sanitizeIntervals(intervals?: number[]): number[] {
  const list = (intervals && intervals.length > 0 ? intervals : [...DEFAULT_INTERVALS_MIN])
    .map((m) => Math.round(m))
    .filter((m) => Number.isFinite(m) && m > 0 && m <= MAX_INTERVAL_MINUTES);
  const unique = Array.from(new Set(list)).sort((a, b) => a - b);
  return unique.length > 0 ? unique : [...DEFAULT_INTERVALS_MIN];
}

function clampSpeed(speed?: number): number {
  if (!Number.isFinite(speed)) return DEFAULT_WALK_SPEED_KMH;
  return Math.min(6.5, Math.max(2, speed as number));
}
// ---------------------------------------------------------------------------
// Overpass fetch + parse
// ---------------------------------------------------------------------------

/** Builds the bounded Overpass QL query for walkable ways around a point. */
export function buildOverpassQuery(lat: number, lng: number, radiusM: number): string {
  const r = Math.round(radiusM);
  const around = `${lat.toFixed(5)},${lng.toFixed(5)}`;
  return [
    '[out:json][timeout:25];',
    '(',
    `  way(around:${r},${around})[highway~"^(footway|path|pedestrian|steps|living_street|residential|unclassified|service|track)$"][access!~"^(private|no)$"];`,
    ');',
    '(._;>;);',
    'out body qt;',
  ].join('\n');
}

async function postOverpass(query: string, deps: WalkshedEngineDeps): Promise<unknown> {
  const endpoints = [
    deps.overpassEndpoint || DEFAULT_OVERPASS_ENDPOINT,
    deps.overpassMirror || DEFAULT_OVERPASS_MIRROR,
  ];
  let lastError: unknown = null;
  for (const endpoint of endpoints) {
    try {
      const res = await deps.fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
      });
      if (!res.ok) {
        lastError = new Error(`[walkshed] Overpass HTTP ${res.status} from ${endpoint}`);
        continue;
      }
      const payload = await res.json();
      const remark = (payload as { remark?: string } | null)?.remark;
      if (typeof remark === 'string' && remark.toLowerCase().includes('timed out')) {
        lastError = new Error(`[walkshed] Overpass remark: ${remark}`);
        continue;
      }
      return payload;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('[walkshed] Overpass fetch failed');
}

/**
 * Parses an Overpass JSON payload into a walkable graph.
 * Deterministic node cap: used node ids sorted ascending, truncated to maxNodes.
 */
export function parseOverpassPayload(payload: unknown, maxNodes = DEFAULT_MAX_NODES): WalkshedGraph {
  const elements = (payload as { elements?: unknown[] } | null)?.elements;
  if (!Array.isArray(elements)) {
    throw new Error('[walkshed] malformed Overpass payload: missing elements[]');
  }
  const rawNodes = new Map<number, { lng: number; lat: number }>();
  const rawWays: Array<{ nodes: number[] }> = [];
  for (const el of elements) {
    const e = el as { type?: string; id?: number; lat?: number; lon?: number; nodes?: number[] };
    if (e.type === 'node' && typeof e.id === 'number' && Number.isFinite(e.lat) && Number.isFinite(e.lon)) {
      rawNodes.set(e.id, { lng: e.lon as number, lat: e.lat as number });
    } else if (e.type === 'way' && typeof e.id === 'number' && Array.isArray(e.nodes)) {
      rawWays.push({ nodes: e.nodes });
    }
  }
  const usedIds = new Set<number>();
  for (const way of rawWays) {
    for (const id of way.nodes) {
      if (rawNodes.has(id)) usedIds.add(id);
    }
  }
  const ordered = Array.from(usedIds).sort((a, b) => a - b);
  const truncated = ordered.length > maxNodes;
  const keep = new Set(ordered.slice(0, maxNodes));

  const nodes = new Map<number, GraphNode>();
  for (const id of keep) {
    const n = rawNodes.get(id)!;
    nodes.set(id, { id, lng: n.lng, lat: n.lat });
  }
  const adjacency = new Map<number, GraphEdge[]>();
  for (const id of keep) adjacency.set(id, []);
  for (const way of rawWays) {
    for (let i = 0; i < way.nodes.length - 1; i++) {
      const a = way.nodes[i];
      const b = way.nodes[i + 1];
      if (!keep.has(a) || !keep.has(b)) continue;
      const na = nodes.get(a)!;
      const nb = nodes.get(b)!;
      const distM = haversineMeters(na.lng, na.lat, nb.lng, nb.lat);
      if (distM <= 0) continue;
      adjacency.get(a)!.push({ to: b, distM });
      adjacency.get(b)!.push({ to: a, distM });
    }
  }
  return { nodes, adjacency, truncated };
}

// ---------------------------------------------------------------------------
// Dijkstra travel-time accumulation
// ---------------------------------------------------------------------------

/** Minimal binary min-heap keyed by travel minutes. */
class MinHeap {
  private readonly data: Array<[number, number]> = [];
  get size(): number { return this.data.length; }
  push(minutes: number, nodeId: number): void {
    this.data.push([minutes, nodeId]);
    let i = this.data.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.data[parent][0] <= this.data[i][0]) break;
      [this.data[parent], this.data[i]] = [this.data[i], this.data[parent]];
      i = parent;
    }
  }
  pop(): [number, number] | undefined {
    if (this.data.length === 0) return undefined;
    const top = this.data[0];
    const last = this.data.pop()!;
    if (this.data.length > 0) {
      this.data[0] = last;
      let i = 0;
      for (;;) {
        const left = 2 * i + 1;
        const right = left + 1;
        let smallest = i;
        if (left < this.data.length && this.data[left][0] < this.data[smallest][0]) smallest = left;
        if (right < this.data.length && this.data[right][0] < this.data[smallest][0]) smallest = right;
        if (smallest === i) break;
        [this.data[smallest], this.data[i]] = [this.data[i], this.data[smallest]];
        i = smallest;
      }
    }
    return top;
  }
}

/** Dijkstra travel times (minutes) from a start node; edge weights injected. */
export function dijkstra(
  graph: WalkshedGraph,
  startId: number,
  edgeMinutes: (edge: GraphEdge, fromId: number) => number,
): Map<number, number> {
  const best = new Map<number, number>();
  if (!graph.nodes.has(startId)) return best;
  const heap = new MinHeap();
  best.set(startId, 0);
  heap.push(0, startId);
  while (heap.size > 0) {
    const [minutes, nodeId] = heap.pop()!;
    if (minutes > (best.get(nodeId) ?? Infinity)) continue;
    for (const edge of graph.adjacency.get(nodeId) || []) {
      const candidate = minutes + edgeMinutes(edge, nodeId);
      if (candidate < (best.get(edge.to) ?? Infinity)) {
        best.set(edge.to, candidate);
        heap.push(candidate, edge.to);
      }
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Elevation (Tobler slope) + polygon helpers
// ---------------------------------------------------------------------------

function findNearestNode(graph: WalkshedGraph, lng: number, lat: number): number | null {
  let bestId: number | null = null;
  let bestDist = Infinity;
  for (const node of graph.nodes.values()) {
    const d = haversineMeters(lng, lat, node.lng, node.lat);
    if (d < bestDist) { bestDist = d; bestId = node.id; }
  }
  return bestId;
}

/**
 * Samples node elevations from the Open-Meteo Elevation API (real DEM data).
 * Returns null (never partial/fabricated data) when sampling is impossible:
 * node count above MAX_ELEVATION_SAMPLE_NODES or any request/parse failure.
 */
async function fetchNodeElevations(nodes: GraphNode[], deps: WalkshedEngineDeps): Promise<Map<number, number> | null> {
  if (nodes.length === 0 || nodes.length > MAX_ELEVATION_SAMPLE_NODES) return null;
  const endpoint = deps.elevationEndpoint || DEFAULT_ELEVATION_ENDPOINT;
  const elevations = new Map<number, number>();
  for (let i = 0; i < nodes.length; i += 100) {
    const chunk = nodes.slice(i, i + 100);
    const lats = chunk.map((n) => n.lat.toFixed(5)).join(',');
    const lngs = chunk.map((n) => n.lng.toFixed(5)).join(',');
    try {
      const res = await deps.fetch(`${endpoint}?latitude=${lats}&longitude=${lngs}`);
      if (!res.ok) return null;
      const body = (await res.json()) as { elevation?: number[] };
      if (!Array.isArray(body.elevation) || body.elevation.length !== chunk.length) return null;
      chunk.forEach((n, idx) => elevations.set(n.id, body.elevation![idx]));
    } catch {
      return null;
    }
  }
  return elevations;
}

/** Tobler's hiking function (km/h) for a rise/run slope; clamped to sane bounds. */
export function toblerSpeedKmH(slope: number): number {
  const speed = 6 * Math.exp(-3.5 * Math.abs(slope + 0.05));
  return Math.min(6, Math.max(0.5, speed));
}

function polygonAreaHectares(polygon: GeoJSON.Polygon | GeoJSON.MultiPolygon): number {
  try {
    const feature: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> = {
      type: 'Feature',
      properties: {},
      geometry: polygon,
    };
    return Math.round((area(feature) / 10000) * 100) / 100;
  } catch {
    return 0;
  }
}

/**
 * Builds the band polygon from reachable network vertices.
 * Concave hull first (respects network shape), convex hull fallback.
 */
function buildBandPolygon(points: Array<[number, number]>, radiusM: number): GeoJSON.Polygon | GeoJSON.MultiPolygon | null {
  if (points.length < 3) return null;
  const features = featureCollection(points.map(([lng, lat]) => point([lng, lat])));
  try {
    const hull = concave(features, { units: 'kilometers', maxEdge: Math.max(0.05, (radiusM / 1000) * 0.6) });
    if (hull) return hull.geometry as GeoJSON.Polygon;
  } catch {
    // fall through to convex
  }
  try {
    const hull = convex(features);
    if (hull) return hull.geometry as GeoJSON.Polygon;
  } catch {
    // no polygon derivable
  }
  return null;
}

function countAmenitiesInPolygon(polygon: GeoJSON.Polygon | GeoJSON.MultiPolygon, destinations: WalkshedDestination[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const d of destinations) {
    try {
      if (booleanPointInPolygon(point([d.lng, d.lat]), polygon)) {
        counts[d.category] = (counts[d.category] || 0) + 1;
      }
    } catch {
      // skip malformed destination
    }
  }
  return counts;
}

/**
 * Deterministic straight-line fallback model (constant-speed octagon).
 * NEVER substituted silently: every caller-visible result carries
 * computationMethod 'deterministic_network_fallback' + fallbackReason.
 */
function buildDeterministicFallback(
  origin: [number, number],
  intervals: number[],
  speedKmH: number,
  reason: string,
  destinations: WalkshedDestination[],
  nowIso: string,
): NetworkWalkshedResult {
  const [lng, lat] = origin;
  const latConv = 111320;
  const lngConv = 111320 * Math.cos((lat * Math.PI) / 180);
  const isochrones = intervals.map((intervalMinutes) => {
    const radiusM = (intervalMinutes / 60) * speedKmH * 1000;
    const steps = 32;
    const ring: Array<[number, number]> = [];
    for (let i = 0; i <= steps; i++) {
      const angle = (i * 2 * Math.PI) / steps;
      ring.push([
        Number((lng + (radiusM * Math.cos(angle)) / lngConv).toFixed(6)),
        Number((lat + (radiusM * Math.sin(angle)) / latConv).toFixed(6)),
      ]);
    }
    const polygon: GeoJSON.Polygon = { type: 'Polygon', coordinates: [ring] };
    return {
      intervalMinutes,
      polygonGeoJson: polygon,
      areaHectares: polygonAreaHectares(polygon),
      amenityCounts: countAmenitiesInPolygon(polygon, destinations),
    };
  });
  return {
    origin: [lng, lat],
    isochrones,
    barrierCorridorsEncountered: [],
    computationMethod: 'deterministic_network_fallback',
    calculatedAt: nowIso,
    annotations: {
      fallbackReason: reason,
      model: 'straight-line constant-speed octagon (no network routing)',
      speedKmH,
    },
  };
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

/**
 * Computes network-routed walksheds (isochrones) for an origin.
 * Never throws for network/data problems: falls back to the explicitly
 * labeled deterministic straight-line model and records why in annotations.
 * Throws only for invalid inputs (Null-Island, non-finite, out-of-range).
 */
export async function computeNetworkWalkshed(
  params: NetworkWalkshedParams,
  deps: WalkshedEngineDeps,
): Promise<NetworkWalkshedResult> {
  const [lng, lat] = assertWalkshedOrigin(params.origin);
  const intervals = sanitizeIntervals(params.intervalsMinutes);
  const speedKmH = clampSpeed(params.speedKmH);
  const slopeRequested = params.slopeDecayEnabled === true;
  const maxNodes = Number.isFinite(params.maxNodes) && (params.maxNodes as number) > 0
    ? Math.min(DEFAULT_MAX_NODES * 2, Math.floor(params.maxNodes as number))
    : DEFAULT_MAX_NODES;
  const destinations = Array.isArray(params.destinations)
    ? params.destinations.filter((d) => Number.isFinite(d.lng) && Number.isFinite(d.lat))
    : [];
  const nowMs = deps.now().getTime();
  const nowIso = new Date(nowMs).toISOString();

  const cacheKey = [
    lat.toFixed(4), lng.toFixed(4),
    intervals.join('-'),
    speedKmH.toFixed(2),
    slopeRequested ? 'slope' : 'flat',
    String(maxNodes),
    String(destinations.length),
  ].join('|');
  const cached = walkshedCache.get(cacheKey);
  if (cached && cached.expiresAt > nowMs) return cached.result;

  const store = (result: NetworkWalkshedResult): NetworkWalkshedResult => {
    if (walkshedCache.size >= CACHE_MAX_ENTRIES) {
      const oldest = walkshedCache.keys().next().value;
      if (oldest !== undefined) walkshedCache.delete(oldest);
    }
    walkshedCache.set(cacheKey, { result, expiresAt: nowMs + CACHE_TTL_MS });
    return result;
  };

  try {
    const maxInterval = intervals[intervals.length - 1];
    const radiusM = Math.min(MAX_QUERY_RADIUS_M, Math.ceil((maxInterval / 60) * speedKmH * 1000 * 1.35));
    const payload = await postOverpass(buildOverpassQuery(lat, lng, radiusM), deps);
    const graph = parseOverpassPayload(payload, maxNodes);
    if (graph.nodes.size === 0) {
      return store(buildDeterministicFallback([lng, lat], intervals, speedKmH, 'empty-network', destinations, nowIso));
    }
    const startId = findNearestNode(graph, lng, lat);
    if (startId === null) {
      return store(buildDeterministicFallback([lng, lat], intervals, speedKmH, 'no-start-node', destinations, nowIso));
    }

    let elevations: Map<number, number> | null = null;
    let slopeStatus = 'not-requested';
    if (slopeRequested) {
      const startNode = graph.nodes.get(startId)!;
      const sortedNodes = Array.from(graph.nodes.values()).sort(
        (a, b) =>
          haversineMeters(startNode.lng, startNode.lat, a.lng, a.lat) -
          haversineMeters(startNode.lng, startNode.lat, b.lng, b.lat),
      );
      elevations = await fetchNodeElevations(sortedNodes, deps);
      slopeStatus = elevations ? 'applied-tobler' : 'not-applied-elevation-unavailable';
    }
    const useSlope = elevations !== null;
    const edgeMinutes = (edge: GraphEdge, fromId: number): number => {
      if (!useSlope) return minutesForDistance(edge.distM, speedKmH);
      const eFrom = elevations!.get(fromId);
      const eTo = elevations!.get(edge.to);
      if (eFrom === undefined || eTo === undefined || edge.distM <= 0) {
        return minutesForDistance(edge.distM, speedKmH);
      }
      const slope = (eTo - eFrom) / edge.distM;
      return minutesForDistance(edge.distM, toblerSpeedKmH(slope));
    };

    const times = dijkstra(graph, startId, edgeMinutes);
    const startNode = graph.nodes.get(startId)!;

    const isochrones = intervals.map((intervalMinutes) => {
      const reachable: Array<[number, number]> = [];
      for (const [nodeId, minutes] of times) {
        if (minutes <= intervalMinutes) {
          const node = graph.nodes.get(nodeId)!;
          reachable.push([node.lng, node.lat]);
        }
      }
      const radiusForBand = (intervalMinutes / 60) * speedKmH * 1000;
      const polygon = buildBandPolygon(reachable, radiusForBand);
      return {
        intervalMinutes,
        polygonGeoJson: polygon ?? ({ type: 'Polygon', coordinates: [] } as unknown as GeoJSON.Polygon),
        areaHectares: polygon ? polygonAreaHectares(polygon) : 0,
        amenityCounts: polygon ? countAmenitiesInPolygon(polygon, destinations) : {},
      };
    });

    const result: NetworkWalkshedResult = {
      origin: [lng, lat],
      isochrones,
      barrierCorridorsEncountered: [],
      computationMethod: useSlope ? 'topological_network_tobler' : 'topological_network_flat',
      calculatedAt: nowIso,
      annotations: {
        network: 'osm-overpass',
        networkNodes: graph.nodes.size,
        reachableNodes: times.size,
        nodeCapApplied: graph.truncated,
        slope: slopeStatus,
        barrierModel: 'motorway/trunk/rail excluded by the walkable highway filter (impassable in this graph)',
        queryRadiusM: radiusM,
        speedKmH,
        originToStartNodeM: Math.round(haversineMeters(lng, lat, startNode.lng, startNode.lat)),
      },
    };
    return store(result);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return store(buildDeterministicFallback([lng, lat], intervals, speedKmH, reason, destinations, nowIso));
  }
}
