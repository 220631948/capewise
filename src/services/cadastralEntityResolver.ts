/**
 * ============================================================
 * FILE: src/services/cadastralEntityResolver.ts
 * PURPOSE:
 *   Pure-TypeScript Cape Town cadastral identifier parser and
 *   entity resolver against the City of Cape Town (CoCT) Property
 *   FeatureServer. Normalizes four cadastral identifier types
 *   (Erf + Suburb, SG21/SG26 keys, Sectional Title schemes/units,
 *   and Cape Farm numbers with portions/remainders), validates
 *   EPSG:4326 [lng, lat] centroids with Null Island rejection,
 *   normalizes suburb names against the official CoCT suburb list,
 *   and returns structured disambiguation candidates for ambiguous
 *   erf queries.
 *
 * RESPONSIBILITIES:
 *   - Parse and validate natural-language and structured Cape Town
 *     cadastral identifiers while rejecting malformed or SQL-injected
 *     tokens before any ArcGIS REST query is constructed.
 *   - Escape single quotes and enforce strict identifier character
 *     allowlists on every ArcGIS REST WHERE clause.
 *   - Query CoCT Property FeatureServer using current schema fields
 *     (SG26_CODE, PRTY_NMBR, OFC_SBRB_NAME, SL_LAND_PRCL_KEY, ALT_NAME).
 *   - Compute and validate EPSG:4326 [lng, lat] centroids using
 *     coordinateGuards (rejecting [0, 0] and out-of-range pairs).
 *   - Never silently pick the first parcel when an erf number matches
 *     multiple suburbs without a suburb filter; emit structured
 *     disambiguation candidates free of owner PII.
 *   - Provide createCadastralParcelLookup for wiring AgentEngineDeps.parcelLookup.
 *
 * ARCHITECTURE ROLE:
 *   Shared framework-free domain service consumed by:
 *   - src/agent-core/tools/cadastralResolve.ts
 *   - src/agent-core/planner/deterministicPlanner.ts
 *   - src/server/routes/geocodeRoutes.ts
 *   - src/server/routes/agentStreamRoutes.ts
 *   - server.ts
 *   Uses injected fetch and optional getSuburbNames so agent-core
 *   remains free of Express, Firebase, and ambient global fetch.
 *
 * KEY ELEMENTS:
 *   - parseCadastralEntity, escapeArcGisSqlString, buildCadastralWhereClause
 *   - CadastralEntityResolver
 *   - createCadastralParcelLookup
 *   - ParsedCadastralEntity, CadastralCandidate, CadastralResolutionResult
 *
 * DEPENDENCIES:
 *   - @turf/centroid (individual Turf subpackage)
 *   - geojson (Feature, FeatureCollection, Point, Polygon, MultiPolygon)
 *   - ../utils/coordinateGuards (isValidLngLat, assertValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *
 * DATA FLOW:
 *   Input: Natural-language query or structured cadastral lookup fields.
 *   Output: CadastralResolutionResult with validated [lng, lat] center,
 *     parcel metadata, GeoJSON geometry, and disambiguation candidates.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial unified Cape Town cadastral parser and resolver.
 *   - 2026-12-29: Replace backtracking trailing noise/punctuation regexes with
 *     linear-time token/character helpers to satisfy CodeQL js/polynomial-redos.
 *
 * AI AGENT NOTES:
 *   - Keep free of Express, Firebase, and global fetch imports.
 *   - Never include owner PII in candidates or evidence payloads (POPIA).
 *   - Coordinates are strictly EPSG:4326 [lng, lat].
 * ============================================================
 */

import centroid from '@turf/centroid';
import type {
  Feature,
  FeatureCollection,
  MultiPolygon,
  Point,
  Polygon,
} from 'geojson';
import {
  NULL_ISLAND_EPSILON_1E4,
  assertValidLngLat,
  isValidLngLat,
} from '../utils/coordinateGuards';

export const COCT_PROPERTY_FEATURE_SERVER =
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0';

export const CADASTRAL_OUT_FIELDS = [
  'OBJECTID',
  'SG26_CODE',
  'SL_LAND_PRCL_KEY',
  'PRTY_NMBR',
  'OFC_SBRB_NAME',
  'ALT_NAME',
  'ADR_NO',
  'ADR_NO_SFX',
  'STR_NAME',
  'LU_STR_NAME_TYPE',
  'WARD_NAME',
  'ZONING',
  'Shape__Area',
] as const;

export type CadastralLngLat = [number, number];

export type CadastralEntityType =
  | 'erf'
  | 'sg21'
  | 'sg26'
  | 'sectional_title'
  | 'farm_portion';

export interface ParsedCadastralEntity {
  type: CadastralEntityType;
  raw: string;
  erfNo?: string;
  suburb?: string;
  sg21Code?: string;
  sg26Code?: string;
  schemeName?: string;
  unitNumber?: string;
  farmNumber?: string;
  farmPortion?: string;
}

export interface CadastralStructuredInput {
  query?: string;
  erfNo?: string;
  suburb?: string;
  sg26Code?: string;
  sg21Code?: string;
  schemeName?: string;
  unitNumber?: string;
  farmNumber?: string;
  farmPortion?: string;
}

export interface CadastralCandidate {
  erfNo: string | null;
  suburb: string | null;
  sg26Code: string | null;
  slLandPrclKey: string | null;
  altName: string | null;
  address: string | null;
  zoning: string | null;
  ward: string | null;
  extentM2: number | null;
  center: CadastralLngLat;
  geometry: Polygon | MultiPolygon | Point | null;
}

export interface CadastralResolutionResult {
  found: boolean;
  entityType: CadastralEntityType | null;
  parsed: ParsedCadastralEntity | null;
  center: CadastralLngLat | null;
  erfNo: string | null;
  suburb: string | null;
  sg26Code: string | null;
  geometry: Polygon | MultiPolygon | Point | null;
  candidates: CadastralCandidate[];
  disambiguationRequired: boolean;
  sourceUrl: string;
}

export interface CadastralEntityResolverOptions {
  fetch: typeof fetch;
  getSuburbNames?: () => Promise<string[]>;
  endpoint?: string;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 8000;
const MAX_CANDIDATES = 25;

// Strict character allowlists for ArcGIS REST WHERE clause safety.
const SAFE_ERF_PATTERN = /^\d{1,10}(?:-(?:RE|\d{1,5}))?$/;
const SAFE_SG21_PATTERN = /^[A-Z]\d{20}$/;
const SAFE_SG26_PATTERN = /^[A-Z]\d{25}$/;
const SAFE_SUBURB_PATTERN = /^[A-Z0-9][A-Z0-9\s'-]{0,62}[A-Z0-9]$/;
const SAFE_SCHEME_PATTERN = /^[A-Z0-9][A-Z0-9\s&'/-]{1,78}[A-Z0-9]$/;
const SAFE_FARM_NUMBER_PATTERN = /^\d{1,6}$/;
const SAFE_PORTION_PATTERN = /^(?:RE|\d{1,5})$/;
const SAFE_UNIT_PATTERN = /^[A-Z0-9-]{1,16}$/;

const SQL_INJECTION_PATTERN =
  /(?:--|\/\*|\*\/|;|['"`]|\b(?:union|select|drop|delete|insert|update|exec|where|or\s+1\s*=\s*1)\b)/i;

const TRAILING_SINGLE_NOISE_WORDS = new Set([
  'built',
  'constructed',
  'year',
  'for',
  'with',
  'and',
  'on',
  'within',
  'near',
  'zoning',
  'valuation',
  'heritage',
  'flood',
  'precedent',
  'feasibility',
  'comparable',
  'comparables',
]);

const TRAILING_PUNCTUATION_CHARS = new Set(['.', ',', ';', '?', '!']);

function leadingWordToken(token: string): string {
  const match = /^[a-z0-9_]+/.exec(token.toLowerCase());
  return match ? match[0] : '';
}

function stripTrailingNoiseWords(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  const hasLeadingSpace = value.length > 0 && /\s/.test(value[0]);
  const tokens = trimmed.split(/\s+/);
  const startIndex = hasLeadingSpace ? 0 : 1;
  for (let i = startIndex; i < tokens.length; i += 1) {
    const word = leadingWordToken(tokens[i]);
    if (TRAILING_SINGLE_NOISE_WORDS.has(word)) {
      return tokens.slice(0, i).join(' ');
    }
    if (word === 'due' && i + 1 < tokens.length && leadingWordToken(tokens[i + 1]) === 'diligence') {
      return tokens.slice(0, i).join(' ');
    }
    if (word === 'cape' && i + 1 < tokens.length && leadingWordToken(tokens[i + 1]) === 'town') {
      return tokens.slice(0, i).join(' ');
    }
  }
  return tokens.join(' ');
}

function stripTrailingPunctuation(value: string): string {
  let end = value.length;
  while (end > 0 && TRAILING_PUNCTUATION_CHARS.has(value[end - 1])) {
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}

/**
 * Escapes single quotes for ArcGIS REST SQL string literals.
 */
export function escapeArcGisSqlString(value: string): string {
  return value.replace(/'/g, "''");
}

function hasSqlInjectionTokens(value: string): boolean {
  return SQL_INJECTION_PATTERN.test(value);
}

function assertSafeToken(value: string, pattern: RegExp, label: string): string {
  const normalized = value.trim().toUpperCase();
  if (hasSqlInjectionTokens(normalized) || !pattern.test(normalized)) {
    throw new Error(`Invalid ${label} identifier: rejected by cadastral input guard`);
  }
  return normalized;
}

function cleanSuburbCandidate(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const cleaned = stripTrailingPunctuation(stripTrailingNoiseWords(raw)).trim();
  if (cleaned.length < 2) return undefined;
  if (/^cape town(?:\s+cbd)?$/i.test(cleaned)) return undefined;
  if (hasSqlInjectionTokens(cleaned)) return undefined;
  const upper = cleaned.toUpperCase();
  if (!SAFE_SUBURB_PATTERN.test(upper)) return undefined;
  return upper;
}

function extractTrailingSuburb(text: string): string | undefined {
  const match = text.match(
    /\b(?:in|at)\s+([A-Za-z][A-Za-z\s'-]{1,48}?)(?:\s*$|[.,;?!]|\s+(?:built|constructed|year|for|with|and|on|within|near|zoning|valuation|heritage|flood|precedent|due|feasibility|comparable|comparables)\b)/i
  );
  if (!match) return undefined;
  return cleanSuburbCandidate(match[1]);
}

function normalizeSgToken(raw: string): { sg26Code?: string; sg21Code?: string } | null {
  const compact = raw.replace(/[\s-]+/g, '').toUpperCase();
  if (SAFE_SG26_PATTERN.test(compact)) {
    return { sg26Code: compact };
  }
  if (SAFE_SG21_PATTERN.test(compact)) {
    return { sg21Code: compact };
  }
  return null;
}

/**
 * Pure-TypeScript parser detecting and normalizing Cape Town cadastral entities
 * from natural-language text:
 *   1. SG26 / SG21 Surveyor-General parcel keys
 *   2. Cape Farm numbers with portions or remainders
 *   3. Sectional Title schemes and unit numbers
 *   4. Erf numbers with optional suburb
 *
 * Returns null for non-cadastral text (e.g. regular street addresses) or
 * malformed/SQL-injected inputs.
 */
export function parseCadastralEntity(rawQuery: string): ParsedCadastralEntity | null {
  if (typeof rawQuery !== 'string') return null;
  const query = rawQuery.trim();
  if (!query || query.length > 500) return null;
  if (hasSqlInjectionTokens(query)) return null;

  // 1. SG26 / SG21 keys (with optional "SG26"/"SG21"/"SG code" label or hyphen grouping)
  const sgExplicit = query.match(
    /(?:\bsg(?:21|26)?(?:\s*code|\s*key)?\s*[:#-]?\s*)?(\b[A-Za-z]\d{3}[\s-]?\d{4}[\s-]?\d{8}[\s-]?\d{5}(?:[\s-]?\d{5})?\b)/i
  );
  if (sgExplicit) {
    const sg = normalizeSgToken(sgExplicit[1]);
    if (sg?.sg26Code) {
      return {
        type: 'sg26',
        raw: query,
        sg26Code: sg.sg26Code,
        suburb: extractTrailingSuburb(query),
      };
    }
    if (sg?.sg21Code) {
      return {
        type: 'sg21',
        raw: query,
        sg21Code: sg.sg21Code,
        suburb: extractTrailingSuburb(query),
      };
    }
  }

  // 2. Cape Farm numbers with portions or remainders
  // Examples:
  //   "Portion 4 of Cape Farm 712"
  //   "Remainder of Cape Farm 712"
  //   "Ptn 4 of Farm 712"
  //   "Cape Farm 712 Portion 4"
  //   "Cape Farm 712-RE" / "Farm 712/4" / "Cape Farm 712"
  const farmPortionFirst = query.match(
    /\b(?:(remainder|rem)\b|(?:portion|ptn)\s+(\d{1,5})\b)\s+(?:of\s+)?(?:cape\s+)?farm\s+(?:no\.?\s*)?(\d{1,6})\b/i
  );
  if (farmPortionFirst) {
    const isRem = Boolean(farmPortionFirst[1]);
    const portion = isRem ? 'RE' : farmPortionFirst[2];
    const farmNumber = farmPortionFirst[3];
    if (
      SAFE_FARM_NUMBER_PATTERN.test(farmNumber) &&
      SAFE_PORTION_PATTERN.test(portion)
    ) {
      return {
        type: 'farm_portion',
        raw: query,
        farmNumber,
        farmPortion: portion,
        suburb: extractTrailingSuburb(query),
      };
    }
  }

  const farmFirst = query.match(
    /\b(?:cape\s+)?farm\s+(?:no\.?\s*)?(\d{1,6})(?:(?:\s*[-/]\s*(re|\d{1,5}))|(?:\s+(?:portion|ptn)\s+(\d{1,5}))|(?:\s+(remainder|rem)))?\b/i
  );
  if (farmFirst) {
    const farmNumber = farmFirst[1];
    const rawPortion = farmFirst[2] ?? farmFirst[3] ?? (farmFirst[4] ? 'RE' : undefined);
    const farmPortion = rawPortion ? rawPortion.toUpperCase() : undefined;
    if (
      SAFE_FARM_NUMBER_PATTERN.test(farmNumber) &&
      (!farmPortion || SAFE_PORTION_PATTERN.test(farmPortion))
    ) {
      return {
        type: 'farm_portion',
        raw: query,
        farmNumber,
        ...(farmPortion ? { farmPortion } : {}),
        suburb: extractTrailingSuburb(query),
      };
    }
  }

  // 3. Sectional Title schemes & unit numbers
  // Guard against statutory references ("NHRA Section 34", "SARS Section 13quad").
  const isStatutorySectionOnly =
    /\bsection\s+(?:34|13quad)\b/i.test(query) &&
    !/\b(?:sectional\s+title|scheme|\bss\s+)/i.test(query);

  if (!isStatutorySectionOnly) {
    const unitSchemeMatch = query.match(
      /\b(?:unit|section|sect\.?|door)\s+([A-Za-z0-9-]{1,16})\s*(?:,|of|in|at)?\s*(?:(?:ss|sectional\s+title(?:\s+scheme)?|scheme)\s+)([A-Za-z0-9][A-Za-z0-9\s&'/-]{1,64}?)(?:\s*$|[.,;?!]|\s+(?:in|at)\s+[A-Za-z])/i
    );
    if (unitSchemeMatch) {
      const unitNumber = unitSchemeMatch[1].trim().toUpperCase();
      const rawScheme = stripTrailingNoiseWords(unitSchemeMatch[2])
        .trim()
        .toUpperCase();
      if (SAFE_UNIT_PATTERN.test(unitNumber) && SAFE_SCHEME_PATTERN.test(rawScheme)) {
        return {
          type: 'sectional_title',
          raw: query,
          schemeName: rawScheme,
          unitNumber,
          suburb: extractTrailingSuburb(query),
        };
      }
    }

    const schemeOnlyMatch = query.match(
      /\b(?:sectional\s+title(?:\s+scheme)?|ss)\s+([A-Za-z0-9][A-Za-z0-9\s&'/-]{1,64}?)(?:\s*$|[.,;?!]|\s+(?:in|at)\s+[A-Za-z]|\s+(?:unit|section)\s+[A-Za-z0-9-]+)/i
    );
    if (schemeOnlyMatch) {
      const rawScheme = stripTrailingNoiseWords(schemeOnlyMatch[1])
        .trim()
        .toUpperCase();
      const trailingUnit = query.match(/\b(?:unit|section)\s+([A-Za-z0-9-]{1,16})\b/i);
      const unitNumber = trailingUnit ? trailingUnit[1].trim().toUpperCase() : undefined;
      if (
        SAFE_SCHEME_PATTERN.test(rawScheme) &&
        (!unitNumber || SAFE_UNIT_PATTERN.test(unitNumber))
      ) {
        return {
          type: 'sectional_title',
          raw: query,
          schemeName: rawScheme,
          ...(unitNumber ? { unitNumber } : {}),
          suburb: extractTrailingSuburb(query),
        };
      }
    }
  }

  // 4. Erf + optional Suburb
  // Examples:
  //   "Erf 1234 in Sea Point"
  //   "Remainder of Erf 20488 in Hunters Creek"
  //   "Erf 20488-RE, Hunters Creek"
  //   "Erf 450"
  const remErfMatch = query.match(
    /\b(?:remainder|rem)\s+(?:of\s+)?erf\s+(\d{1,10})\b/i
  );
  const erfMatch =
    remErfMatch ?? query.match(/\berf\s+(?:no\.?\s*)?(\d{1,10}(?:-(?:re|\d{1,5}))?)\b/i);

  if (erfMatch) {
    const erfNo = remErfMatch
      ? `${erfMatch[1]}-RE`
      : erfMatch[1].toUpperCase();
    if (!SAFE_ERF_PATTERN.test(erfNo)) return null;

    let suburb = extractTrailingSuburb(query);
    if (!suburb) {
      // Also support comma-separated "Erf 1234, Sea Point" or "Erf 1234-RE, Camps Bay"
      const commaMatch = query.match(
        /\berf\s+(?:no\.?\s*)?\d{1,10}(?:-(?:re|\d{1,5}))?\s*,\s*([A-Za-z][A-Za-z\s'-]{1,48}?)(?:\s*$|[.,;?!])/i
      );
      if (commaMatch) {
        suburb = cleanSuburbCandidate(commaMatch[1]);
      }
    }

    return {
      type: 'erf',
      raw: query,
      erfNo,
      ...(suburb ? { suburb } : {}),
    };
  }

  return null;
}

/**
 * Normalizes a suburb name against the official CoCT suburb list.
 * Matches exact (case- and whitespace/hyphen-insensitive) first, then
 * unambiguous prefix match. Falls back to the validated uppercased token.
 */
export function normalizeSuburbName(
  rawSuburb: string | undefined,
  officialSuburbs: readonly string[]
): string | undefined {
  const cleaned = cleanSuburbCandidate(rawSuburb);
  if (!cleaned) return undefined;
  if (officialSuburbs.length === 0) return cleaned;

  const canonicalKey = (s: string) =>
    s.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
  const target = canonicalKey(cleaned);

  // Exact canonical match
  for (const official of officialSuburbs) {
    if (canonicalKey(official) === target) {
      return official.trim().toUpperCase();
    }
  }

  // Unambiguous prefix match
  const prefixMatches = officialSuburbs.filter((official) =>
    canonicalKey(official).startsWith(target)
  );
  if (prefixMatches.length === 1) {
    return prefixMatches[0].trim().toUpperCase();
  }

  return cleaned;
}

/**
 * Builds a validated, single-quote-escaped ArcGIS REST WHERE clause for a
 * parsed cadastral entity using current CoCT Property FeatureServer fields.
 */
export function buildCadastralWhereClause(
  entity: ParsedCadastralEntity,
  normalizedSuburb?: string
): string {
  const suburb = normalizedSuburb ?? entity.suburb;

  if (entity.type === 'sg26' && entity.sg26Code) {
    const sg26 = assertSafeToken(entity.sg26Code, SAFE_SG26_PATTERN, 'SG26');
    return `SG26_CODE = '${escapeArcGisSqlString(sg26)}'`;
  }

  if (entity.type === 'sg21' && entity.sg21Code) {
    const sg21 = assertSafeToken(entity.sg21Code, SAFE_SG21_PATTERN, 'SG21');
    return `SG26_CODE LIKE '${escapeArcGisSqlString(sg21)}%'`;
  }

  if (entity.type === 'erf' && entity.erfNo) {
    const erf = assertSafeToken(entity.erfNo, SAFE_ERF_PATTERN, 'erf');
    const escapedErf = escapeArcGisSqlString(erf);
    const erfClause = erf.endsWith('-RE')
      ? `(PRTY_NMBR = '${escapedErf}' OR PRTY_NMBR = '${escapeArcGisSqlString(erf.slice(0, -3))}')`
      : `PRTY_NMBR = '${escapedErf}'`;

    if (suburb) {
      const safeSuburb = assertSafeToken(suburb, SAFE_SUBURB_PATTERN, 'suburb');
      return `${erfClause} AND UPPER(OFC_SBRB_NAME) = '${escapeArcGisSqlString(safeSuburb)}'`;
    }
    return erfClause;
  }

  if (entity.type === 'farm_portion' && entity.farmNumber) {
    const farmNo = assertSafeToken(entity.farmNumber, SAFE_FARM_NUMBER_PATTERN, 'farmNumber');
    const escapedFarm = escapeArcGisSqlString(farmNo);
    const farmFilter = `(UPPER(OFC_SBRB_NAME) LIKE '%FARM%' OR UPPER(ALT_NAME) LIKE '%FARM%')`;

    let numberClause = `PRTY_NMBR = '${escapedFarm}'`;
    if (entity.farmPortion) {
      const portion = assertSafeToken(entity.farmPortion, SAFE_PORTION_PATTERN, 'farmPortion');
      const escapedPortion = escapeArcGisSqlString(portion);
      if (portion === 'RE') {
        numberClause = `(PRTY_NMBR = '${escapedFarm}-RE' OR PRTY_NMBR = '${escapedFarm}')`;
      } else {
        numberClause = `(PRTY_NMBR = '${escapedFarm}-${escapedPortion}' OR PRTY_NMBR = '${escapedFarm}/${escapedPortion}' OR PRTY_NMBR = '${escapedFarm}')`;
      }
    }

    if (suburb) {
      const safeSuburb = assertSafeToken(suburb, SAFE_SUBURB_PATTERN, 'suburb');
      return `${numberClause} AND UPPER(OFC_SBRB_NAME) = '${escapeArcGisSqlString(safeSuburb)}'`;
    }
    return `${numberClause} AND ${farmFilter}`;
  }

  if (entity.type === 'sectional_title' && entity.schemeName) {
    const scheme = assertSafeToken(entity.schemeName, SAFE_SCHEME_PATTERN, 'schemeName');
    const escapedScheme = escapeArcGisSqlString(scheme);
    const schemeClause = `UPPER(ALT_NAME) LIKE '%${escapedScheme}%'`;
    if (suburb) {
      const safeSuburb = assertSafeToken(suburb, SAFE_SUBURB_PATTERN, 'suburb');
      return `${schemeClause} AND UPPER(OFC_SBRB_NAME) = '${escapeArcGisSqlString(safeSuburb)}'`;
    }
    return schemeClause;
  }

  throw new Error('Cannot build WHERE clause: unrecognized cadastral entity');
}

function computeValidatedCentroid(
  geometry: Polygon | MultiPolygon | Point | null | undefined
): CadastralLngLat | null {
  if (!geometry) return null;

  let coords: [number, number] | null = null;
  if (geometry.type === 'Point' && Array.isArray(geometry.coordinates) && geometry.coordinates.length >= 2) {
    coords = [Number(geometry.coordinates[0]), Number(geometry.coordinates[1])];
  } else if (geometry.type === 'Polygon' || geometry.type === 'MultiPolygon') {
    try {
      const pt = centroid({ type: 'Feature', geometry, properties: {} });
      const raw = pt.geometry.coordinates;
      if (Array.isArray(raw) && raw.length >= 2) {
        coords = [Number(raw[0]), Number(raw[1])];
      }
    } catch {
      return null;
    }
  }

  if (!coords) return null;
  if (!isValidLngLat(coords[0], coords[1], NULL_ISLAND_EPSILON_1E4)) {
    return null;
  }
  return [coords[0], coords[1]];
}

function formatStreetAddress(props: Record<string, unknown>): string | null {
  const adrNo = props.ADR_NO != null ? String(props.ADR_NO).trim() : '';
  const adrSfx = props.ADR_NO_SFX != null ? String(props.ADR_NO_SFX).trim() : '';
  const strName = props.STR_NAME != null ? String(props.STR_NAME).trim() : '';
  const strType = props.LU_STR_NAME_TYPE != null ? String(props.LU_STR_NAME_TYPE).trim() : '';
  const suburb = props.OFC_SBRB_NAME != null ? String(props.OFC_SBRB_NAME).trim() : '';

  const streetPart = [
    adrNo ? `${adrNo}${adrSfx}` : '',
    strName,
    strType,
  ]
    .filter((p) => p.length > 0)
    .join(' ')
    .trim();

  if (streetPart && suburb) return `${streetPart}, ${suburb}`;
  if (streetPart) return streetPart;
  if (suburb) return suburb;
  return null;
}

function featureToCandidate(feature: Feature): CadastralCandidate | null {
  const geom = feature.geometry;
  if (
    !geom ||
    (geom.type !== 'Polygon' && geom.type !== 'MultiPolygon' && geom.type !== 'Point')
  ) {
    return null;
  }

  const center = computeValidatedCentroid(geom);
  if (!center) return null;

  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const strOrNull = (val: unknown): string | null => {
    if (val === null || val === undefined) return null;
    const s = String(val).trim();
    return s.length > 0 ? s : null;
  };
  const numOrNull = (val: unknown): number | null => {
    if (val === null || val === undefined || val === '') return null;
    const n = Number(val);
    return Number.isFinite(n) ? n : null;
  };

  return {
    erfNo: strOrNull(props.PRTY_NMBR),
    suburb: strOrNull(props.OFC_SBRB_NAME),
    sg26Code: strOrNull(props.SG26_CODE),
    slLandPrclKey: strOrNull(props.SL_LAND_PRCL_KEY),
    altName: strOrNull(props.ALT_NAME),
    address: formatStreetAddress(props),
    zoning: strOrNull(props.ZONING),
    ward: strOrNull(props.WARD_NAME),
    extentM2: numOrNull(props.Shape__Area),
    center,
    geometry: geom,
  };
}

function buildParsedFromStructured(
  input: CadastralStructuredInput
): ParsedCadastralEntity | null {
  if (input.sg26Code) {
    const sg = normalizeSgToken(input.sg26Code);
    if (!sg?.sg26Code) {
      throw new Error('Invalid SG26 identifier: rejected by cadastral input guard');
    }
    return {
      type: 'sg26',
      raw: input.query ?? input.sg26Code,
      sg26Code: sg.sg26Code,
      ...(input.suburb ? { suburb: cleanSuburbCandidate(input.suburb) } : {}),
    };
  }

  if (input.sg21Code) {
    const sg = normalizeSgToken(input.sg21Code);
    if (!sg?.sg21Code) {
      throw new Error('Invalid SG21 identifier: rejected by cadastral input guard');
    }
    return {
      type: 'sg21',
      raw: input.query ?? input.sg21Code,
      sg21Code: sg.sg21Code,
      ...(input.suburb ? { suburb: cleanSuburbCandidate(input.suburb) } : {}),
    };
  }

  if (input.farmNumber) {
    const farmNumber = assertSafeToken(input.farmNumber, SAFE_FARM_NUMBER_PATTERN, 'farmNumber');
    const farmPortion = input.farmPortion
      ? assertSafeToken(input.farmPortion, SAFE_PORTION_PATTERN, 'farmPortion')
      : undefined;
    return {
      type: 'farm_portion',
      raw: input.query ?? `Cape Farm ${farmNumber}`,
      farmNumber,
      ...(farmPortion ? { farmPortion } : {}),
      ...(input.suburb ? { suburb: cleanSuburbCandidate(input.suburb) } : {}),
    };
  }

  if (input.schemeName) {
    const schemeName = assertSafeToken(input.schemeName, SAFE_SCHEME_PATTERN, 'schemeName');
    const unitNumber = input.unitNumber
      ? assertSafeToken(input.unitNumber, SAFE_UNIT_PATTERN, 'unitNumber')
      : undefined;
    return {
      type: 'sectional_title',
      raw: input.query ?? schemeName,
      schemeName,
      ...(unitNumber ? { unitNumber } : {}),
      ...(input.suburb ? { suburb: cleanSuburbCandidate(input.suburb) } : {}),
    };
  }

  if (input.erfNo) {
    const erfNo = assertSafeToken(input.erfNo, SAFE_ERF_PATTERN, 'erf');
    const suburb = input.suburb ? assertSafeToken(input.suburb, SAFE_SUBURB_PATTERN, 'suburb') : undefined;
    return {
      type: 'erf',
      raw: input.query ?? `Erf ${erfNo}`,
      erfNo,
      ...(suburb ? { suburb } : {}),
    };
  }

  if (input.query) {
    const parsed = parseCadastralEntity(input.query);
    if (parsed && input.suburb && !parsed.suburb) {
      const suburb = cleanSuburbCandidate(input.suburb);
      if (suburb) {
        return { ...parsed, suburb };
      }
    }
    return parsed;
  }

  return null;
}

export class CadastralEntityResolver {
  private readonly fetchImpl: typeof fetch;
  private readonly getSuburbNames?: () => Promise<string[]>;
  private readonly endpoint: string;
  private readonly timeoutMs: number;

  constructor(options: CadastralEntityResolverOptions) {
    this.fetchImpl = options.fetch;
    this.getSuburbNames = options.getSuburbNames;
    this.endpoint = options.endpoint ?? COCT_PROPERTY_FEATURE_SERVER;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async resolve(
    input: string | CadastralStructuredInput
  ): Promise<CadastralResolutionResult> {
    const structured: CadastralStructuredInput =
      typeof input === 'string' ? { query: input } : input;

    const parsed = buildParsedFromStructured(structured);
    if (!parsed) {
      return {
        found: false,
        entityType: null,
        parsed: null,
        center: null,
        erfNo: null,
        suburb: null,
        sg26Code: null,
        geometry: null,
        candidates: [],
        disambiguationRequired: false,
        sourceUrl: this.endpoint,
      };
    }

    let normalizedSuburb = parsed.suburb;
    if (normalizedSuburb && this.getSuburbNames) {
      try {
        const officialSuburbs = await this.getSuburbNames();
        normalizedSuburb = normalizeSuburbName(normalizedSuburb, officialSuburbs);
      } catch {
        // Fail-soft: keep validated user-supplied suburb token when registry is unreachable.
      }
    }

    const where = buildCadastralWhereClause(parsed, normalizedSuburb);
    const fc = await this.queryPropertyLayer(where);

    const candidates: CadastralCandidate[] = [];
    for (const feature of fc.features ?? []) {
      const candidate = featureToCandidate(feature);
      if (candidate) {
        candidates.push(candidate);
      }
    }

    if (candidates.length === 0) {
      return {
        found: false,
        entityType: parsed.type,
        parsed: { ...parsed, ...(normalizedSuburb ? { suburb: normalizedSuburb } : {}) },
        center: null,
        erfNo: parsed.erfNo ?? null,
        suburb: normalizedSuburb ?? null,
        sg26Code: parsed.sg26Code ?? null,
        geometry: null,
        candidates: [],
        disambiguationRequired: false,
        sourceUrl: this.endpoint,
      };
    }

    // Never silently pick the first parcel when an erf number matches multiple
    // Cape Town suburbs without a suburb filter.
    const distinctSuburbs = new Set(
      candidates
        .map((c) => c.suburb?.toUpperCase().trim())
        .filter((s): s is string => Boolean(s))
    );

    const needsDisambiguation =
      !normalizedSuburb &&
      (parsed.type === 'erf' || parsed.type === 'sectional_title') &&
      distinctSuburbs.size > 1;

    if (needsDisambiguation) {
      return {
        found: true,
        entityType: parsed.type,
        parsed,
        center: null,
        erfNo: parsed.erfNo ?? null,
        suburb: null,
        sg26Code: null,
        geometry: null,
        candidates,
        disambiguationRequired: true,
        sourceUrl: this.endpoint,
      };
    }

    const primary = candidates[0];
    assertValidLngLat(primary.center, {
      tolerance: NULL_ISLAND_EPSILON_1E4,
      order: 'null-first',
    });

    return {
      found: true,
      entityType: parsed.type,
      parsed: { ...parsed, ...(normalizedSuburb ? { suburb: normalizedSuburb } : {}) },
      center: primary.center,
      erfNo: primary.erfNo ?? parsed.erfNo ?? null,
      suburb: primary.suburb ?? normalizedSuburb ?? null,
      sg26Code: primary.sg26Code ?? parsed.sg26Code ?? null,
      geometry: primary.geometry,
      candidates,
      disambiguationRequired: false,
      sourceUrl: this.endpoint,
    };
  }

  async lookupFeatureByPoint(lngLat: CadastralLngLat): Promise<Feature | null> {
    assertValidLngLat(lngLat, {
      tolerance: NULL_ISLAND_EPSILON_1E4,
      order: 'null-first',
    });

    const params = new URLSearchParams();
    params.set('where', '1=1');
    params.set('f', 'geojson');
    params.set('inSR', '4326');
    params.set('outSR', '4326');
    params.set('geometryType', 'esriGeometryPoint');
    params.set('spatialRel', 'esriSpatialRelIntersects');
    params.set('geometry', JSON.stringify({ x: lngLat[0], y: lngLat[1] }));
    params.set('outFields', CADASTRAL_OUT_FIELDS.join(','));
    params.set('returnGeometry', 'true');
    params.set('resultRecordCount', '5');

    const fc = await this.fetchGeoJson(`${this.endpoint}/query?${params.toString()}`);
    for (const feature of fc.features ?? []) {
      const candidate = featureToCandidate(feature);
      if (candidate) {
        return feature;
      }
    }
    return null;
  }

  private async queryPropertyLayer(where: string): Promise<FeatureCollection> {
    const params = new URLSearchParams();
    params.set('where', where);
    params.set('f', 'geojson');
    params.set('outSR', '4326');
    params.set('outFields', CADASTRAL_OUT_FIELDS.join(','));
    params.set('returnGeometry', 'true');
    params.set('resultRecordCount', String(MAX_CANDIDATES));

    return this.fetchGeoJson(`${this.endpoint}/query?${params.toString()}`);
  }

  private async fetchGeoJson(url: string): Promise<FeatureCollection> {
    const response = await this.fetchImpl(url, {
      headers: { Accept: 'application/geo+json, application/json' },
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) {
      throw new Error(
        `CoCT Property FeatureServer query failed (HTTP ${response.status})`
      );
    }
    const data = (await response.json()) as FeatureCollection & {
      error?: { message?: string };
    };
    if (data?.error) {
      throw new Error(
        `CoCT Property FeatureServer returned error: ${data.error.message ?? 'unknown'}`
      );
    }
    return {
      type: 'FeatureCollection',
      features: Array.isArray(data?.features) ? data.features : [],
    };
  }
}

/**
 * Factory for wiring AgentEngineDeps.parcelLookup against the CoCT Property
 * FeatureServer via CadastralEntityResolver (supporting sg26Code, erfNo + suburb,
 * and EPSG:4326 lngLat point lookup).
 */
export function createCadastralParcelLookup(
  options: CadastralEntityResolverOptions
): (input: {
  erfNo?: string;
  suburb?: string;
  sg26Code?: string;
  lngLat?: CadastralLngLat;
}) => Promise<Feature | FeatureCollection | null> {
  const resolver = new CadastralEntityResolver(options);

  return async (input) => {
    if (input.sg26Code || input.erfNo) {
      const resolved = await resolver.resolve({
        ...(input.sg26Code ? { sg26Code: input.sg26Code } : {}),
        ...(input.erfNo ? { erfNo: input.erfNo } : {}),
        ...(input.suburb ? { suburb: input.suburb } : {}),
      });
      if (!resolved.found || resolved.candidates.length === 0) {
        return null;
      }
      if (resolved.disambiguationRequired) {
        return {
          type: 'FeatureCollection',
          features: resolved.candidates
            .filter((c) => c.geometry !== null)
            .map((c) => ({
              type: 'Feature' as const,
              geometry: c.geometry!,
              properties: {
                PRTY_NMBR: c.erfNo,
                OFC_SBRB_NAME: c.suburb,
                SG26_CODE: c.sg26Code,
                SL_LAND_PRCL_KEY: c.slLandPrclKey,
                ALT_NAME: c.altName,
                ZONING: c.zoning,
                WARD_NAME: c.ward,
                address: c.address,
                center: c.center,
                disambiguationRequired: true,
              },
            })),
        };
      }
      const primary = resolved.candidates[0];
      if (!primary.geometry) return null;
      return {
        type: 'Feature',
        geometry: primary.geometry,
        properties: {
          PRTY_NMBR: primary.erfNo,
          OFC_SBRB_NAME: primary.suburb,
          SG26_CODE: primary.sg26Code,
          SL_LAND_PRCL_KEY: primary.slLandPrclKey,
          ALT_NAME: primary.altName,
          ZONING: primary.zoning,
          WARD_NAME: primary.ward,
          address: primary.address,
          center: primary.center,
        },
      };
    }

    if (input.lngLat) {
      return resolver.lookupFeatureByPoint(input.lngLat);
    }

    return null;
  };
}
