/**
 * ============================================================
 * FILE: src/services/permitwise/DmsScheduleRepository.ts
 * PURPOSE:
 *   Authoritative statutory schedule repository for the City of Cape Town
 *   Development Management Scheme (DMS 2015). Loads the versioned JSON
 *   schedule (`data/statutory/coct-dms-2015.json`), validates its structure
 *   at module initialization, deep-freezes it in memory, and exposes
 *   synchronous `getZoneRules(zoneCode)` and `resolveEnvelope(zoneCode, areaSqm)`
 *   lookups across all CapeWise backend and frontend services.
 *
 * RESPONSIBILITIES:
 *   - Load and structurally validate `data/statutory/coct-dms-2015.json` at startup
 *   - Deep-freeze the parsed schedule so runtime callers cannot mutate statutory data
 *   - Provide fail-closed base zone lookup (`getZone` / `getZoneRules`) across all 27 zones
 *   - Resolve erf-extent-aware development envelopes (`resolveEnvelope`), including SR1 bands
 *   - Normalize spatial GIS aliases (`R1` -> `SR1`, `R2` -> `SR2`) and descriptive strings
 *   - Expose pinned `DMS_SCHEDULE_VERSION` and immutable `zoneCodes`
 *
 * ARCHITECTURE ROLE:
 *   Single source of truth for DMS 2015 parameters consumed by
 *   `dms2015RulesMatrix.ts`, `DevelopmentRightsService.ts`,
 *   `PlanningScreeningService.ts`, `ConsolidationYieldService.ts`, and
 *   `ConsentPrerequisiteService.ts`.
 *
 * KEY ELEMENTS:
 *   - DmsScheduleRepository (interface)
 *   - InMemoryDmsScheduleRepository (class)
 *   - dmsScheduleRepository (frozen singleton instance)
 *   - getZoneRules(), resolveEnvelope(), validateDmsSchedule()
 *   - DMS_SCHEDULE_VERSION, REQUIRED_DMS_ZONE_CODES
 *
 * DEPENDENCIES:
 *   - ../../../data/statutory/coct-dms-2015.json (static JSON import bundled by Vite & esbuild)
 *
 * DATA FLOW:
 *   Input:  Zoning code string (and optional erf area in m²)
 *   Output: Frozen DmsZoneRules or ResolvedZoneEnvelope
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Externalized all 27 CoCT DMS 2015 zones and SR1 area bands into
 *     `data/statutory/coct-dms-2015.json` with startup validation, deep freeze,
 *     and `getZoneRules` / `resolveEnvelope` APIs.
 * ============================================================
 */

import rawSchedule from '../../../data/statutory/coct-dms-2015.json';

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
  | 'occupants'
  | 'consulting_rooms';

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
  maxHeightM: number;
  maxHeightRoofM?: number;
  streetSetbackM: number;
  commonSetbackM: number;
  rearSetbackM: number;
  bylawSection: string;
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
  coverageRatio: number | null;
  maxCoverageSqm: number | null;
  maxHeightMeters: number;
  maxHeightRoofMeters: number;
  streetSetbackM: number;
  commonSetbackM: number;
  rearSetbackM: number;
  bylawSection: string;
  scheduleVersion: string;
}

export const REQUIRED_DMS_ZONE_CODES = Object.freeze([
  'SR1', 'SR2',
  'GR1', 'GR2', 'GR3', 'GR4', 'GR5', 'GR6',
  'GB1', 'GB2', 'GB3', 'GB4', 'GB5', 'GB6', 'GB7',
  'MU1', 'MU2', 'MU3',
  'GI1', 'GI2', 'RI',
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

  if (!Array.isArray(doc.sr1AreaBands) || doc.sr1AreaBands.length !== 6) {
    throw new Error('DMS 2015 schedule must define exactly 6 `sr1AreaBands` per Item 22.');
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
    if (!isFinitePositive(band.maxHeightM)) {
      throw new Error(`DMS 2015 sr1AreaBands[${i}].maxHeightM must be > 0.`);
    }
    if (band.maxHeightRoofM !== undefined && !isFinitePositive(band.maxHeightRoofM)) {
      throw new Error(`DMS 2015 sr1AreaBands[${i}].maxHeightRoofM must be > 0 when specified.`);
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
    if (
      z.maxCoveragePct !== null &&
      (!isFinitePositive(z.maxCoveragePct) || z.maxCoveragePct > 100)
    ) {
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
  getAllZones(): Readonly<Record<string, DmsZoneRules>>;
}

const VALIDATED_SCHEDULE: DmsScheduleDocument = deepFreeze(validateDmsSchedule(rawSchedule));

export const DMS_SCHEDULE_VERSION: string = VALIDATED_SCHEDULE.version;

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

  getAllZones(): Readonly<Record<string, DmsZoneRules>> {
    return this.schedule.zones;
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
      const maxHeightRoofMeters = band.maxHeightRoofM ?? band.maxHeightM;

      return {
        zoneCode: rules.code,
        areaSqm: safeArea,
        permissibleGfaSqm,
        floorFactor,
        coveragePct,
        coverageRatio,
        maxCoverageSqm,
        maxHeightMeters: band.maxHeightM,
        maxHeightRoofMeters,
        streetSetbackM: band.streetSetbackM,
        commonSetbackM: band.commonSetbackM,
        rearSetbackM: band.rearSetbackM,
        bylawSection: band.bylawSection,
        scheduleVersion: this.version,
      };
    }

    const floorFactor = rules.maxFloorFactor ?? 1.0;
    const coveragePct = rules.maxCoveragePct ?? null;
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
      coverageRatio,
      maxCoverageSqm,
      maxHeightMeters,
      maxHeightRoofMeters: maxHeightMeters,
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
