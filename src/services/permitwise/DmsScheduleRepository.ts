/**
 * ============================================================
 * FILE: src/services/permitwise/DmsScheduleRepository.ts
 * PURPOSE:
 *   Authoritative statutory schedule repository for the City of Cape Town
 *   Development Management Scheme (DMS 2015) and MPBL citation registry.
 *   Loads the versioned JSON schedule (`data/statutory/coct-dms-2015.json`),
 *   validates its structure at module initialization, deep-freezes it in
 *   memory, and exposes synchronous `getZoneRules(zoneCode)`,
 *   `resolveEnvelope(zoneCode, areaSqm)`, `resolveCanonicalSr1Envelope`,
 *   `resolveCanonicalZoneEnvelope`, and canonical `STATUTORY_CITATIONS`
 *   across all CapeWise backend and frontend services.
 *
 * RESPONSIBILITIES:
 *   - Load and structurally validate `data/statutory/coct-dms-2015.json` at startup
 *   - Deep-freeze the parsed schedule so runtime callers cannot mutate statutory data
 *   - Provide fail-closed base zone lookup (`getZone` / `getZoneRules`) across all 27 zones
 *   - Resolve erf-extent-aware development envelopes (`resolveEnvelope`), including promulgated
 *     CoCT DMS 2015 Item 22 SR1 area bands with unbounded coverage (`null`)
 *   - Normalize spatial GIS aliases (`R1` -> `SR1`, `R2` -> `SR2`)
 *   - Expose pinned `DMS_SCHEDULE_VERSION`, immutable `zoneCodes`, and canonical citations
 *
 * ARCHITECTURE ROLE:
 *   Single source of truth for DMS 2015 parameters consumed by
 *   `dms2015RulesMatrix.ts`, `dms2015Registry.ts`, `DevelopmentRightsService.ts`,
 *   `PlanningScreeningService.ts`, `ConsolidationYieldService.ts`,
 *   `DepartureDeltaService.ts`, `siteAssemblyService.ts`, and `ConsentPrerequisiteService.ts`.
 *
 * KEY ELEMENTS:
 *   - DmsAreaEnvelopeBand, ResolvedDmsZoneEnvelope, ResolvedZoneEnvelope (interfaces)
 *   - DMS_SR1_AREA_BANDS (frozen promulgated DMS Item 22 table projected from JSON schedule)
 *   - DMS_SR1_MAX_DWELLING_UNITS_PER_ERF, DMS_SR2_MAX_DWELLING_UNITS_PER_ERF
 *   - DmsScheduleRepository (interface)
 *   - InMemoryDmsScheduleRepository (class)
 *   - dmsScheduleRepository (frozen singleton instance)
 *   - getZoneRules(), resolveEnvelope(), resolveSr1AreaBand(), resolveCanonicalSr1Envelope(),
 *     resolveCanonicalZoneEnvelope(), validateDmsSchedule()
 *   - DMS_SCHEDULE_VERSION, REQUIRED_DMS_ZONE_CODES, STATUTORY_CITATIONS
 *
 * DEPENDENCIES:
 *   - ../../../data/statutory/coct-dms-2015.json (static JSON import bundled by Vite & esbuild)
 *   - ./statutoryCitations
 * ============================================================
 */

import rawSchedule from '../../../data/statutory/coct-dms-2015.json';
import {
  STATUTORY_CITATIONS,
  getStatutoryCitation,
  type CanonicalStatutoryCitation,
  type StatutoryCitationKey,
} from './statutoryCitations';

export { STATUTORY_CITATIONS, getStatutoryCitation };
export type { CanonicalStatutoryCitation, StatutoryCitationKey };

export type DmsZoneCategory =
  | 'RESIDENTIAL'
  | 'COMMERCIAL'
  | 'MIXED_USE'
  | 'INDUSTRIAL'
  | 'COMMUNITY'
  | 'OPEN_SPACE'
  | 'AGRICULTURAL'
  | 'OTHER';

export type DmsScaleMetric =
  | 'guest_rooms'
  | 'bedrooms'
  | 'floor_area_sqm'
  | 'children'
  | 'occupants';

export interface DmsScaleCondition {
  metric: DmsScaleMetric;
  max?: number;
  min?: number;
  policyNote?: string;
  citation?: string;
}

export interface DmsUseEntry {
  useName: string;
  category?: string;
  conditions?: string[];
  scaleConditions?: DmsScaleCondition[];
  applicationType?: string;
  sectionReference?: string;
  description?: string;
}

export interface DmsParkingRules {
  standardRatio?: number;
  pt1Ratio?: number;
  pt2Ratio?: number;
}

export interface DmsZoneRules {
  code: string;
  name: string;
  category: DmsZoneCategory;
  bylawSection?: string;
  primaryUses: DmsUseEntry[];
  additionalUses: DmsUseEntry[];
  consentUses: DmsUseEntry[];
  prohibitedUses?: string[];
  statutoryNotice: string;
  maxFloorFactor?: number;
  maxCoveragePct?: number | null;
  maxHeightM?: number;
  streetSetbackM?: number;
  commonSetbackM?: number;
  rearSetbackM?: number;
  minParkingBaysPerUnit?: number;
  parkingRules?: DmsParkingRules;
}

export interface DmsSr1AreaBand {
  minAreaSqm: number;
  maxAreaSqm: number | null;
  floorFactor: number | null;
  maxFloorSpaceSqm: number | null;
  coveragePct: number | null;
  wallplateHeightM?: number;
  maxHeightM: number;
  streetSetbackM: number;
  commonSetbackM: number;
  rearSetbackM: number;
  bylawSection: string;
}

/**
 * Promulgated CoCT DMS 2015 Schedule 3 area-banded development rules entry.
 * `maxCoveragePct: null` explicitly represents no statutory coverage ceiling.
 */
export interface DmsAreaEnvelopeBand {
  readonly bandId: string;
  readonly minAreaExclusiveSqm: number;
  readonly maxAreaInclusiveSqm: number | null;
  readonly floorFactor: number | null;
  readonly maxFloorSpaceSqm: number | null;
  readonly maxCoveragePct: number | null;
  readonly wallplateHeightM: number;
  readonly topOfRoofHeightM: number;
  readonly streetSetbackM: number;
  readonly commonSetbackM: number;
  readonly commonSetbackNote?: string;
}

export interface DmsScheduleDocument {
  schemaVersion: string;
  version: string;
  effectiveDate: string;
  municipality: string;
  statutoryDisclaimer: string;
  sr1AreaBands: DmsSr1AreaBand[];
  zones: Record<string, DmsZoneRules>;
}

export interface ResolvedZoneEnvelope {
  zoneCode: string;
  areaSqm: number;
  permissibleGfaSqm: number;
  floorFactor: number;
  coveragePct: number | null;
  maxCoveragePct: number | null;
  coverageRatio: number | null;
  maxCoverageSqm: number | null;
  wallplateHeightM: number | null;
  topOfRoofHeightM: number;
  maxHeightMeters: number;
  streetSetbackM: number;
  commonSetbackM: number;
  rearSetbackM: number;
  bylawSection: string;
  scheduleVersion: string;
}

/**
 * Resolved statutory building envelope for a specific zoning code and erf extent.
 */
export interface ResolvedDmsZoneEnvelope {
  readonly zoningCode: string;
  readonly areaSqm: number;
  readonly bandId: string | null;
  readonly permissibleGfaSqm: number;
  readonly floorFactor: number;
  readonly statutoryFloorFactor: number | null;
  readonly maxFloorSpaceSqm: number | null;
  readonly maxCoveragePct: number | null;
  readonly coverageRatio: number | null;
  readonly maxCoverageSqm: number | null;
  readonly wallplateHeightM: number | null;
  readonly topOfRoofHeightM: number;
  readonly maxHeightMeters: number;
  readonly streetSetbackM: number;
  readonly commonSetbackM: number;
  readonly maxDwellingUnitsPerErf: number | null;
  readonly citation: CanonicalStatutoryCitation;
}

/**
 * Under CoCT DMS 2015 Item 21(a) & Item 21(b) (2019 amendment), an SR1 erf
 * permits a main dwelling house plus a second and third dwelling (up to 3 units).
 */
export const DMS_SR1_MAX_DWELLING_UNITS_PER_ERF = 3;

/**
 * Under CoCT DMS 2015 Item 26(a), an SR2 erf permits a dwelling house and second dwelling.
 */
export const DMS_SR2_MAX_DWELLING_UNITS_PER_ERF = 2;

export const REQUIRED_DMS_ZONE_CODES = Object.freeze([
  'SR1', 'SR2',
  'GR1', 'GR2', 'GR3', 'GR4', 'GR5', 'GR6',
  'GB1', 'GB2', 'GB3', 'GB4', 'GB5', 'GB6', 'GB7',
  'MU1', 'MU2', 'MU3',
  'GI1', 'GI2',
  'LB1', 'LB2',
  'OS1', 'OS2', 'OS3',
  'CO1', 'CO2',
] as const);

const VALID_CATEGORIES = new Set<string>([
  'RESIDENTIAL',
  'COMMERCIAL',
  'MIXED_USE',
  'INDUSTRIAL',
  'COMMUNITY',
  'OPEN_SPACE',
  'AGRICULTURAL',
  'OTHER',
]);

const SECTION_REF_RE = /^CoCT MPBL Item \d+\([a-c]\)/;

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isFinitePositive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * Validates a candidate DMS 2015 schedule object and throws a descriptive Error
 * if any required metadata, zone, use entry, or SR1 band is missing or malformed.
 */
export function validateDmsSchedule(candidate: unknown): DmsScheduleDocument {
  if (!candidate || typeof candidate !== 'object') {
    throw new Error('DMS 2015 schedule must be a non-null JSON object.');
  }

  const doc = candidate as Record<string, unknown>;
  if (typeof doc.version !== 'string' || doc.version.trim().length === 0) {
    throw new Error('DMS 2015 schedule missing non-empty `version`.');
  }
  if (typeof doc.schemaVersion !== 'string' || !/^\d+\.\d+\.\d+$/.test(doc.schemaVersion)) {
    throw new Error('DMS 2015 schedule missing valid semver `schemaVersion`.');
  }
  if (typeof doc.effectiveDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(doc.effectiveDate)) {
    throw new Error('DMS 2015 schedule missing ISO `effectiveDate` (YYYY-MM-DD).');
  }
  if (doc.municipality !== 'City of Cape Town') {
    throw new Error('DMS 2015 schedule `municipality` must be "City of Cape Town".');
  }
  if (typeof doc.statutoryDisclaimer !== 'string' || doc.statutoryDisclaimer.trim().length < 20) {
    throw new Error('DMS 2015 schedule missing `statutoryDisclaimer`.');
  }

  if (!Array.isArray(doc.sr1AreaBands) || doc.sr1AreaBands.length === 0) {
    throw new Error('DMS 2015 schedule missing non-empty `sr1AreaBands`.');
  }

  let prevMax: number | null = 0;
  for (let i = 0; i < doc.sr1AreaBands.length; i += 1) {
    const band = doc.sr1AreaBands[i] as Record<string, unknown>;
    if (!band || typeof band !== 'object') {
      throw new Error(`DMS 2015 sr1AreaBands[${i}] must be an object.`);
    }
    if (!isFiniteNonNegative(band.minAreaSqm)) {
      throw new Error(`DMS 2015 sr1AreaBands[${i}].minAreaSqm must be a non-negative number.`);
    }
    if (prevMax === null || band.minAreaSqm !== prevMax) {
      throw new Error(`DMS 2015 sr1AreaBands[${i}] is not contiguous with previous band.`);
    }
    if (band.maxAreaSqm !== null && (!isFinitePositive(band.maxAreaSqm) || band.maxAreaSqm <= band.minAreaSqm)) {
      throw new Error(`DMS 2015 sr1AreaBands[${i}].maxAreaSqm must be null or > minAreaSqm.`);
    }
    if (band.floorFactor === null && band.maxFloorSpaceSqm === null) {
      throw new Error(`DMS 2015 sr1AreaBands[${i}] must specify floorFactor or maxFloorSpaceSqm.`);
    }
    if (band.coveragePct !== null && (!isFinitePositive(band.coveragePct) || band.coveragePct > 100)) {
      throw new Error(`DMS 2015 sr1AreaBands[${i}].coveragePct must be null or in (0, 100].`);
    }
    if (band.wallplateHeightM !== undefined && !isFinitePositive(band.wallplateHeightM)) {
      throw new Error(`DMS 2015 sr1AreaBands[${i}].wallplateHeightM must be > 0 when present.`);
    }
    if (!isFinitePositive(band.maxHeightM)) {
      throw new Error(`DMS 2015 sr1AreaBands[${i}].maxHeightM must be > 0.`);
    }
    if (
      !isFiniteNonNegative(band.streetSetbackM) ||
      !isFiniteNonNegative(band.commonSetbackM) ||
      !isFiniteNonNegative(band.rearSetbackM)
    ) {
      throw new Error(`DMS 2015 sr1AreaBands[${i}] setbacks must be non-negative numbers.`);
    }
    if (typeof band.bylawSection !== 'string' || band.bylawSection.trim().length === 0) {
      throw new Error(`DMS 2015 sr1AreaBands[${i}].bylawSection must be a non-empty string.`);
    }
    prevMax = band.maxAreaSqm as number | null;
  }

  if (!doc.zones || typeof doc.zones !== 'object' || Array.isArray(doc.zones)) {
    throw new Error('DMS 2015 schedule missing `zones` map.');
  }
  const zones = doc.zones as Record<string, unknown>;

  for (const requiredCode of REQUIRED_DMS_ZONE_CODES) {
    if (!Object.prototype.hasOwnProperty.call(zones, requiredCode)) {
      throw new Error(`DMS 2015 schedule missing required zone "${requiredCode}".`);
    }
  }

  for (const [key, rawZone] of Object.entries(zones)) {
    if (!rawZone || typeof rawZone !== 'object') {
      throw new Error(`DMS 2015 zone "${key}" must be an object.`);
    }
    const z = rawZone as Record<string, unknown>;
    if (z.code !== key) {
      throw new Error(`DMS 2015 zone "${key}" has mismatched code "${String(z.code)}".`);
    }
    if (typeof z.name !== 'string' || z.name.trim().length < 3) {
      throw new Error(`DMS 2015 zone "${key}" missing valid name.`);
    }
    if (typeof z.category !== 'string' || !VALID_CATEGORIES.has(z.category)) {
      throw new Error(`DMS 2015 zone "${key}" has invalid category "${String(z.category)}".`);
    }
    if (typeof z.bylawSection !== 'string' || z.bylawSection.trim().length < 5) {
      throw new Error(`DMS 2015 zone "${key}" missing bylawSection.`);
    }
    if (typeof z.statutoryNotice !== 'string' || z.statutoryNotice.trim().length < 20) {
      throw new Error(`DMS 2015 zone "${key}" missing statutoryNotice.`);
    }
    if (!isFiniteNonNegative(z.maxFloorFactor)) {
      throw new Error(`DMS 2015 zone "${key}" missing valid maxFloorFactor.`);
    }
    if (z.maxCoveragePct !== null && (!isFinitePositive(z.maxCoveragePct) || z.maxCoveragePct > 100)) {
      throw new Error(`DMS 2015 zone "${key}" missing valid maxCoveragePct.`);
    }
    if (!isFinitePositive(z.maxHeightM)) {
      throw new Error(`DMS 2015 zone "${key}" missing valid maxHeightM.`);
    }
    if (
      !isFiniteNonNegative(z.streetSetbackM) ||
      !isFiniteNonNegative(z.commonSetbackM) ||
      !isFiniteNonNegative(z.rearSetbackM)
    ) {
      throw new Error(`DMS 2015 zone "${key}" missing valid setback values.`);
    }
    if (!isFiniteNonNegative(z.minParkingBaysPerUnit)) {
      throw new Error(`DMS 2015 zone "${key}" missing valid minParkingBaysPerUnit.`);
    }
    if (!Array.isArray(z.primaryUses) || z.primaryUses.length === 0) {
      throw new Error(`DMS 2015 zone "${key}" must define at least one primaryUse.`);
    }
    for (const tier of ['primaryUses', 'additionalUses', 'consentUses'] as const) {
      const list = z[tier];
      if (!Array.isArray(list)) {
        throw new Error(`DMS 2015 zone "${key}" missing array "${tier}".`);
      }
      for (const entry of list as Array<Record<string, unknown>>) {
        if (!entry || typeof entry.useName !== 'string' || entry.useName.trim().length === 0) {
          throw new Error(`DMS 2015 zone "${key}" ${tier} entry missing useName.`);
        }
        if (typeof entry.sectionReference !== 'string' || !SECTION_REF_RE.test(entry.sectionReference)) {
          throw new Error(
            `DMS 2015 zone "${key}" ${tier} "${entry.useName}" has invalid sectionReference "${String(entry.sectionReference)}".`
          );
        }
      }
    }
  }

  return doc as unknown as DmsScheduleDocument;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

/**
 * Normalizes a zoning code string (including spatial aliases R1 -> SR1, R2 -> SR2)
 * without fabricating a default zone when unrecognized.
 */
export function normalizeDmsZoneCode(code: string): string {
  if (!code || typeof code !== 'string') {
    return '';
  }
  const clean = code.trim().toUpperCase();
  if (clean === 'R1') return 'SR1';
  if (clean === 'R2') return 'SR2';
  return clean;
}

function buildBandId(band: DmsSr1AreaBand): string {
  if (band.minAreaSqm === 0 && band.maxAreaSqm !== null) {
    return `SR1_LE_${band.maxAreaSqm}`;
  }
  if (band.maxAreaSqm === null) {
    return `SR1_GT_${band.minAreaSqm}`;
  }
  return `SR1_GT_${band.minAreaSqm}_LE_${band.maxAreaSqm}`;
}

export interface DmsScheduleRepository {
  readonly version: string;
  readonly schemaVersion: string;
  readonly effectiveDate: string;
  readonly statutoryDisclaimer: string;
  readonly zoneCodes: readonly string[];
  getZone(code: string): DmsZoneRules | null;
  getZoneRules(zoneCode: string): DmsZoneRules | null;
  resolveEnvelope(zoneCode: string, areaSqm: number): ResolvedZoneEnvelope | null;
  getSr1AreaBands(): readonly DmsSr1AreaBand[];
  getAreaBands(code: string): readonly DmsAreaEnvelopeBand[];
  getAllZones(): Readonly<Record<string, DmsZoneRules>>;
  getCitation(key: StatutoryCitationKey): CanonicalStatutoryCitation;
}

const VALIDATED_SCHEDULE: DmsScheduleDocument = deepFreeze(validateDmsSchedule(rawSchedule));

export const DMS_SCHEDULE_VERSION: string = VALIDATED_SCHEDULE.version;

/**
 * Promulgated CoCT DMS 2015 Schedule 3 Item 22 Table for Single Residential 1 (SR1),
 * projected from `data/statutory/coct-dms-2015.json`.
 */
export const DMS_SR1_AREA_BANDS: readonly DmsAreaEnvelopeBand[] = Object.freeze(
  VALIDATED_SCHEDULE.sr1AreaBands.map((band) =>
    Object.freeze({
      bandId: buildBandId(band),
      minAreaExclusiveSqm: band.minAreaSqm,
      maxAreaInclusiveSqm: band.maxAreaSqm,
      floorFactor: band.floorFactor,
      maxFloorSpaceSqm: band.maxFloorSpaceSqm,
      maxCoveragePct: band.coveragePct,
      wallplateHeightM: band.wallplateHeightM ?? (band.maxHeightM <= 10 ? 8.0 : 9.0),
      topOfRoofHeightM: band.maxHeightM,
      streetSetbackM: band.streetSetbackM,
      commonSetbackM: band.commonSetbackM,
      ...(band.maxAreaSqm !== null && band.maxAreaSqm <= 650
        ? {
            commonSetbackNote:
              '0.0m for first 12.0m from street boundary and 60% of remaining linear distance; 3.0m remainder',
          }
        : {}),
    }),
  ),
);

export function resolveSr1AreaBand(areaSqm?: number): DmsAreaEnvelopeBand {
  if (areaSqm === undefined || !Number.isFinite(areaSqm) || areaSqm <= 0) {
    // Conventional default band (>350 to <=650 m2) when erf area is not supplied
    return (
      DMS_SR1_AREA_BANDS.find(
        (band) => band.minAreaExclusiveSqm >= 350 && band.maxAreaInclusiveSqm !== null && band.maxAreaInclusiveSqm <= 650,
      ) ?? DMS_SR1_AREA_BANDS[0]
    );
  }

  return (
    DMS_SR1_AREA_BANDS.find(
      (band) =>
        areaSqm > band.minAreaExclusiveSqm &&
        (band.maxAreaInclusiveSqm === null || areaSqm <= band.maxAreaInclusiveSqm),
    ) ?? DMS_SR1_AREA_BANDS[DMS_SR1_AREA_BANDS.length - 1]
  );
}

export class InMemoryDmsScheduleRepository implements DmsScheduleRepository {
  private readonly schedule: DmsScheduleDocument;
  readonly version: string;
  readonly schemaVersion: string;
  readonly effectiveDate: string;
  readonly statutoryDisclaimer: string;
  readonly zoneCodes: readonly string[];

  constructor(schedule: DmsScheduleDocument = VALIDATED_SCHEDULE) {
    const validated = schedule === VALIDATED_SCHEDULE ? schedule : deepFreeze(validateDmsSchedule(schedule));
    this.schedule = validated;
    this.version = validated.version;
    this.schemaVersion = validated.schemaVersion;
    this.effectiveDate = validated.effectiveDate;
    this.statutoryDisclaimer = validated.statutoryDisclaimer;
    this.zoneCodes = Object.freeze(Object.keys(validated.zones));
  }

  getZone(code: string): DmsZoneRules | null {
    return this.getZoneRules(code);
  }

  getZoneRules(zoneCode: string): DmsZoneRules | null {
    if (!zoneCode || typeof zoneCode !== 'string') {
      return null;
    }

    const normalized = normalizeDmsZoneCode(zoneCode);
    if (Object.prototype.hasOwnProperty.call(this.schedule.zones, normalized)) {
      return this.schedule.zones[normalized];
    }

    return null;
  }

  getSr1AreaBands(): readonly DmsSr1AreaBand[] {
    return this.schedule.sr1AreaBands;
  }

  getAreaBands(code: string): readonly DmsAreaEnvelopeBand[] {
    const zone = this.getZone(code);
    if (!zone) {
      return [];
    }
    if (zone.code === 'SR1') {
      return DMS_SR1_AREA_BANDS;
    }
    return [];
  }

  getAllZones(): Readonly<Record<string, DmsZoneRules>> {
    return this.schedule.zones;
  }

  getCitation(key: StatutoryCitationKey): CanonicalStatutoryCitation {
    return STATUTORY_CITATIONS[key];
  }

  resolveEnvelope(zoneCode: string, areaSqm: number): ResolvedZoneEnvelope | null {
    const rules = this.getZoneRules(zoneCode);
    if (!rules) {
      return null;
    }

    const safeArea = Number.isFinite(areaSqm) && areaSqm > 0 ? areaSqm : 0;

    if (rules.code === 'SR1') {
      const lookupArea = Math.max(1, safeArea);
      const bands = this.schedule.sr1AreaBands;
      const band =
        bands.find((b) => lookupArea > b.minAreaSqm && (b.maxAreaSqm === null || lookupArea <= b.maxAreaSqm)) ??
        bands[bands.length - 1];

      let rawGfa = 0;
      if (safeArea > 0) {
        if (band.floorFactor !== null && band.maxFloorSpaceSqm !== null) {
          rawGfa = Math.min(safeArea * band.floorFactor, band.maxFloorSpaceSqm);
        } else if (band.floorFactor !== null) {
          rawGfa = safeArea * band.floorFactor;
        } else if (band.maxFloorSpaceSqm !== null) {
          rawGfa = band.maxFloorSpaceSqm;
        }
      }

      const permissibleGfaSqm = Math.round(rawGfa * 100) / 100;
      const coveragePct = band.coveragePct;
      const coverageRatio = coveragePct !== null ? coveragePct / 100 : null;
      const maxCoverageSqm =
        coverageRatio !== null ? Math.round(safeArea * coverageRatio * 100) / 100 : null;
      const floorFactor = safeArea > 0
        ? Math.round((permissibleGfaSqm / safeArea) * 100) / 100
        : (band.floorFactor ?? rules.maxFloorFactor ?? 1.0);
      const wallplateHeightM = band.wallplateHeightM ?? (band.maxHeightM <= 10 ? 8.0 : 9.0);

      return {
        zoneCode: rules.code,
        areaSqm: safeArea,
        permissibleGfaSqm,
        floorFactor,
        coveragePct,
        maxCoveragePct: coveragePct,
        coverageRatio,
        maxCoverageSqm,
        wallplateHeightM,
        topOfRoofHeightM: band.maxHeightM,
        maxHeightMeters: band.maxHeightM,
        streetSetbackM: band.streetSetbackM,
        commonSetbackM: band.commonSetbackM,
        rearSetbackM: band.rearSetbackM,
        bylawSection: band.bylawSection,
        scheduleVersion: this.version,
      };
    }

    const floorFactor = rules.maxFloorFactor ?? 1.0;
    const coveragePct = rules.maxCoveragePct === undefined ? null : rules.maxCoveragePct;
    const coverageRatio = coveragePct !== null ? coveragePct / 100 : null;
    const permissibleGfaSqm = Math.round(safeArea * floorFactor * 100) / 100;
    const maxCoverageSqm =
      coverageRatio !== null ? Math.round(safeArea * coverageRatio * 100) / 100 : null;
    const maxHeightMeters = rules.maxHeightM ?? 10.0;

    return {
      zoneCode: rules.code,
      areaSqm: safeArea,
      permissibleGfaSqm,
      floorFactor,
      coveragePct,
      maxCoveragePct: coveragePct,
      coverageRatio,
      maxCoverageSqm,
      wallplateHeightM: null,
      topOfRoofHeightM: maxHeightMeters,
      maxHeightMeters,
      streetSetbackM: rules.streetSetbackM ?? 3.5,
      commonSetbackM: rules.commonSetbackM ?? 3.0,
      rearSetbackM: rules.rearSetbackM ?? rules.commonSetbackM ?? 3.0,
      bylawSection: rules.bylawSection ?? 'CoCT DMS 2015',
      scheduleVersion: this.version,
    };
  }
}

export const dmsScheduleRepository = new InMemoryDmsScheduleRepository();

export function getZoneRules(zoneCode: string): DmsZoneRules | null {
  return dmsScheduleRepository.getZoneRules(zoneCode);
}

export function resolveEnvelope(zoneCode: string, areaSqm: number): ResolvedZoneEnvelope | null {
  return dmsScheduleRepository.resolveEnvelope(zoneCode, areaSqm);
}

export function resolveCanonicalSr1Envelope(areaSqm: number): ResolvedDmsZoneEnvelope {
  const safeArea = Number.isFinite(areaSqm) && areaSqm > 0 ? areaSqm : 500;
  const band = resolveSr1AreaBand(safeArea);
  const resolved = dmsScheduleRepository.resolveEnvelope('SR1', safeArea)!;

  return {
    zoningCode: 'SR1',
    areaSqm: safeArea,
    bandId: band.bandId,
    permissibleGfaSqm: resolved.permissibleGfaSqm,
    floorFactor: resolved.floorFactor,
    statutoryFloorFactor: band.floorFactor,
    maxFloorSpaceSqm: band.maxFloorSpaceSqm,
    maxCoveragePct: resolved.maxCoveragePct,
    coverageRatio: resolved.coverageRatio,
    maxCoverageSqm: resolved.maxCoverageSqm,
    wallplateHeightM: resolved.wallplateHeightM,
    topOfRoofHeightM: resolved.topOfRoofHeightM,
    maxHeightMeters: resolved.maxHeightMeters,
    streetSetbackM: resolved.streetSetbackM,
    commonSetbackM: resolved.commonSetbackM,
    maxDwellingUnitsPerErf: DMS_SR1_MAX_DWELLING_UNITS_PER_ERF,
    citation: STATUTORY_CITATIONS.DMS_ITEM_22,
  };
}

export function resolveCanonicalZoneEnvelope(
  zoningCode: string,
  areaSqm: number,
): ResolvedDmsZoneEnvelope {
  const normZone = normalizeDmsZoneCode(zoningCode) || 'SR1';
  if (normZone === 'SR1') {
    return resolveCanonicalSr1Envelope(areaSqm);
  }

  const safeArea = Number.isFinite(areaSqm) && areaSqm > 0 ? areaSqm : 500;
  const resolved = dmsScheduleRepository.resolveEnvelope(normZone, safeArea);
  if (resolved) {
    return {
      zoningCode: resolved.zoneCode,
      areaSqm: safeArea,
      bandId: null,
      permissibleGfaSqm: resolved.permissibleGfaSqm,
      floorFactor: resolved.floorFactor,
      statutoryFloorFactor: resolved.floorFactor,
      maxFloorSpaceSqm: null,
      maxCoveragePct: resolved.maxCoveragePct,
      coverageRatio: resolved.coverageRatio,
      maxCoverageSqm: resolved.maxCoverageSqm,
      wallplateHeightM: resolved.wallplateHeightM,
      topOfRoofHeightM: resolved.topOfRoofHeightM,
      maxHeightMeters: resolved.maxHeightMeters,
      streetSetbackM: resolved.streetSetbackM,
      commonSetbackM: resolved.commonSetbackM,
      maxDwellingUnitsPerErf: resolved.zoneCode === 'SR2' ? DMS_SR2_MAX_DWELLING_UNITS_PER_ERF : null,
      citation: STATUTORY_CITATIONS.DMS_ITEM_22,
    };
  }

  const floorFactor = 1.0;
  const maxCoveragePct = 50;
  const coverageRatio = 0.5;
  const permissibleGfaSqm = Math.round(safeArea * floorFactor * 100) / 100;
  const maxCoverageSqm = Math.round(safeArea * coverageRatio * 100) / 100;

  return {
    zoningCode: normZone,
    areaSqm: safeArea,
    bandId: null,
    permissibleGfaSqm,
    floorFactor,
    statutoryFloorFactor: floorFactor,
    maxFloorSpaceSqm: null,
    maxCoveragePct,
    coverageRatio,
    maxCoverageSqm,
    wallplateHeightM: null,
    topOfRoofHeightM: 10.0,
    maxHeightMeters: 10.0,
    streetSetbackM: 3.5,
    commonSetbackM: 3.0,
    maxDwellingUnitsPerErf: null,
    citation: STATUTORY_CITATIONS.DMS_ITEM_22,
  };
}
