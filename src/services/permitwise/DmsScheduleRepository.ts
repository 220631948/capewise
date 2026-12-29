/**
 * ============================================================
 * FILE: src/services/permitwise/DmsScheduleRepository.ts
 * PURPOSE:
 *   Canonical CoCT DMS 2015 Schedule 3 statutory repository seam providing
 *   fail-closed base zone lookup, spatial alias normalization (R1 <-> SR1,
 *   R2 <-> SR2), promulgated DMS Item 22 SR1 area-banded envelopes, and
 *   unified envelope resolution for both server routes and browser bundles.
 *
 * RESPONSIBILITIES:
 *   - Provide clean interface seam for zoning schedule retrieval
 *   - Fail closed (return null) on unsupported zones outside the 12 canonical zones
 *   - Normalise live spatial aliases (R1/R2 to SR1/SR2)
 *   - Encode promulgated CoCT DMS 2015 Item 22 SR1 area bands (pure TS)
 *   - Resolve consistent area-banded envelopes across PermitWise and site-assembly
 *   - Expose immutable version, supported zoneCodes list, and canonical citations
 *
 * ARCHITECTURE ROLE:
 *   Canonical statutory schedule registry for PermitWise and Site Assembly.
 *   Pure TypeScript with zero Node-only dependencies.
 *   Avoids direct reliance on proposed unratified database tables (ADR-0017).
 *
 * KEY ELEMENTS:
 *   - DmsAreaEnvelopeBand, ResolvedDmsZoneEnvelope (interfaces)
 *   - DMS_SR1_AREA_BANDS (frozen promulgated DMS Item 22 table)
 *   - DMS_SR1_MAX_DWELLING_UNITS_PER_ERF (DMS Item 21(a)/(b))
 *   - DmsScheduleRepository (interface)
 *   - InMemoryDmsScheduleRepository (class implementing DmsScheduleRepository)
 *   - resolveCanonicalSr1Envelope(), resolveCanonicalZoneEnvelope()
 *
 * DEPENDENCIES:
 *   - ./dms2015RulesMatrix
 *   - ./statutoryCitations
 * ============================================================
 */

import {
  DMS_2015_RULES_MATRIX,
  DMS_SCHEDULE_VERSION,
  getDmsZoningRules,
  type DmsZoneRules,
} from './dms2015RulesMatrix';
import {
  STATUTORY_CITATIONS,
  type CanonicalStatutoryCitation,
  type StatutoryCitationKey,
} from './statutoryCitations';

export { STATUTORY_CITATIONS, getStatutoryCitation } from './statutoryCitations';
export type { CanonicalStatutoryCitation, StatutoryCitationKey } from './statutoryCitations';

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

/**
 * Promulgated CoCT DMS 2015 Schedule 3 Item 22 Table for Single Residential 1 (SR1):
 * - Floor factor 1.0 up to 650 m2; 1,500 m2 max floor space above 650 m2
 * - No statutory coverage ceiling (maxCoveragePct: null)
 * - Height: 8.0 m wallplate / 10.0 m top of roof up to 650 m2;
 *           9.0 m wallplate / 11.0 m top of roof above 650 m2
 * - Setbacks: 1.0 m / 0.0 m (<= 200 m2), 1.5 m / 0.0 m (<= 350 m2),
 *             3.5 m / 3.0 m (<= 650 m2; 0.0 m for first 12 m / 60% linear distance),
 *             3.5 m / 3.0 m (<= 1,000 m2), 4.5 m / 3.0 m (<= 2,000 m2),
 *             6.0 m / 6.0 m (> 2,000 m2).
 */
export const DMS_SR1_AREA_BANDS: readonly DmsAreaEnvelopeBand[] = Object.freeze([
  Object.freeze({
    bandId: 'SR1_LE_200',
    minAreaExclusiveSqm: 0,
    maxAreaInclusiveSqm: 200,
    floorFactor: 1.0,
    maxFloorSpaceSqm: null,
    maxCoveragePct: null,
    wallplateHeightM: 8.0,
    topOfRoofHeightM: 10.0,
    streetSetbackM: 1.0,
    commonSetbackM: 0.0,
    commonSetbackNote: '0.0m for first 12.0m from street boundary and 60% of remaining linear distance; 3.0m remainder',
  }),
  Object.freeze({
    bandId: 'SR1_GT_200_LE_350',
    minAreaExclusiveSqm: 200,
    maxAreaInclusiveSqm: 350,
    floorFactor: 1.0,
    maxFloorSpaceSqm: null,
    maxCoveragePct: null,
    wallplateHeightM: 8.0,
    topOfRoofHeightM: 10.0,
    streetSetbackM: 1.5,
    commonSetbackM: 0.0,
    commonSetbackNote: '0.0m for first 12.0m from street boundary and 60% of remaining linear distance; 3.0m remainder',
  }),
  Object.freeze({
    bandId: 'SR1_GT_350_LE_650',
    minAreaExclusiveSqm: 350,
    maxAreaInclusiveSqm: 650,
    floorFactor: 1.0,
    maxFloorSpaceSqm: null,
    maxCoveragePct: null,
    wallplateHeightM: 8.0,
    topOfRoofHeightM: 10.0,
    streetSetbackM: 3.5,
    commonSetbackM: 3.0,
    commonSetbackNote: '0.0m for first 12.0m from street boundary and 60% of remaining linear distance; 3.0m remainder',
  }),
  Object.freeze({
    bandId: 'SR1_GT_650_LE_1000',
    minAreaExclusiveSqm: 650,
    maxAreaInclusiveSqm: 1000,
    floorFactor: null,
    maxFloorSpaceSqm: 1500,
    maxCoveragePct: null,
    wallplateHeightM: 9.0,
    topOfRoofHeightM: 11.0,
    streetSetbackM: 3.5,
    commonSetbackM: 3.0,
  }),
  Object.freeze({
    bandId: 'SR1_GT_1000_LE_2000',
    minAreaExclusiveSqm: 1000,
    maxAreaInclusiveSqm: 2000,
    floorFactor: null,
    maxFloorSpaceSqm: 1500,
    maxCoveragePct: null,
    wallplateHeightM: 9.0,
    topOfRoofHeightM: 11.0,
    streetSetbackM: 4.5,
    commonSetbackM: 3.0,
  }),
  Object.freeze({
    bandId: 'SR1_GT_2000',
    minAreaExclusiveSqm: 2000,
    maxAreaInclusiveSqm: null,
    floorFactor: null,
    maxFloorSpaceSqm: 1500,
    maxCoveragePct: null,
    wallplateHeightM: 9.0,
    topOfRoofHeightM: 11.0,
    streetSetbackM: 6.0,
    commonSetbackM: 6.0,
  }),
]);

export function resolveSr1AreaBand(areaSqm?: number): DmsAreaEnvelopeBand {
  if (areaSqm === undefined || !Number.isFinite(areaSqm) || areaSqm <= 0) {
    // Conventional default band (>350 to <=650 m2) when erf area is not supplied
    return DMS_SR1_AREA_BANDS[2];
  }

  return (
    DMS_SR1_AREA_BANDS.find(
      (band) =>
        areaSqm > band.minAreaExclusiveSqm &&
        (band.maxAreaInclusiveSqm === null || areaSqm <= band.maxAreaInclusiveSqm),
    ) ?? DMS_SR1_AREA_BANDS[DMS_SR1_AREA_BANDS.length - 1]
  );
}

export function resolveCanonicalSr1Envelope(areaSqm: number): ResolvedDmsZoneEnvelope {
  const safeArea = Number.isFinite(areaSqm) && areaSqm > 0 ? areaSqm : 500;
  const band = resolveSr1AreaBand(safeArea);
  const permissibleGfaSqm =
    band.maxFloorSpaceSqm !== null
      ? band.maxFloorSpaceSqm
      : Math.round(safeArea * (band.floorFactor ?? 1.0) * 100) / 100;
  const effectiveFloorFactor = Math.round((permissibleGfaSqm / safeArea) * 100) / 100;

  return {
    zoningCode: 'SR1',
    areaSqm: safeArea,
    bandId: band.bandId,
    permissibleGfaSqm,
    floorFactor: effectiveFloorFactor,
    statutoryFloorFactor: band.floorFactor,
    maxFloorSpaceSqm: band.maxFloorSpaceSqm,
    maxCoveragePct: band.maxCoveragePct,
    coverageRatio: band.maxCoveragePct !== null ? band.maxCoveragePct / 100 : null,
    maxCoverageSqm:
      band.maxCoveragePct !== null
        ? Math.round(safeArea * (band.maxCoveragePct / 100) * 100) / 100
        : null,
    wallplateHeightM: band.wallplateHeightM,
    topOfRoofHeightM: band.topOfRoofHeightM,
    maxHeightMeters: band.topOfRoofHeightM,
    streetSetbackM: band.streetSetbackM,
    commonSetbackM: band.commonSetbackM,
    maxDwellingUnitsPerErf: DMS_SR1_MAX_DWELLING_UNITS_PER_ERF,
    citation: STATUTORY_CITATIONS.DMS_ITEM_22,
  };
}

export function resolveCanonicalZoneEnvelope(
  zoningCode: string,
  areaSqm: number,
): ResolvedDmsZoneEnvelope {
  const normZone = normalizeZoneCode(zoningCode);
  if (normZone === 'SR1') {
    return resolveCanonicalSr1Envelope(areaSqm);
  }

  const safeArea = Number.isFinite(areaSqm) && areaSqm > 0 ? areaSqm : 500;
  const rules = getDmsZoningRules(normZone);
  const floorFactor = rules.maxFloorFactor ?? 1.0;
  const maxCoveragePct = rules.maxCoveragePct === undefined ? null : rules.maxCoveragePct;
  const coverageRatio = maxCoveragePct !== null ? maxCoveragePct / 100 : null;
  const permissibleGfaSqm = Math.round(safeArea * floorFactor * 100) / 100;
  const maxCoverageSqm =
    coverageRatio !== null ? Math.round(safeArea * coverageRatio * 100) / 100 : null;
  const maxHeightMeters = rules.maxHeightM ?? 10.0;

  return {
    zoningCode: rules.code,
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
    topOfRoofHeightM: maxHeightMeters,
    maxHeightMeters,
    streetSetbackM: rules.streetSetbackM ?? 3.5,
    commonSetbackM: rules.commonSetbackM ?? 3.0,
    maxDwellingUnitsPerErf: rules.code === 'SR2' ? DMS_SR2_MAX_DWELLING_UNITS_PER_ERF : null,
    citation: STATUTORY_CITATIONS.DMS_ITEM_22,
  };
}

function normalizeZoneCode(code: string): string {
  if (!code || typeof code !== 'string') {
    return 'SR1';
  }
  const clean = code.trim().toUpperCase();
  if (clean === 'R1') {
    return 'SR1';
  }
  if (clean === 'R2') {
    return 'SR2';
  }
  return clean;
}

export interface DmsScheduleRepository {
  readonly version: string;
  readonly zoneCodes: readonly string[];
  getZone(code: string): DmsZoneRules | null;
  getAreaBands(code: string): readonly DmsAreaEnvelopeBand[];
  resolveEnvelope(code: string, areaSqm: number): ResolvedDmsZoneEnvelope | null;
  getCitation(key: StatutoryCitationKey): CanonicalStatutoryCitation;
}

export class InMemoryDmsScheduleRepository implements DmsScheduleRepository {
  readonly version: string = DMS_SCHEDULE_VERSION;
  readonly zoneCodes: readonly string[] = Object.freeze(Object.keys(DMS_2015_RULES_MATRIX));

  getZone(code: string): DmsZoneRules | null {
    if (!code || typeof code !== 'string') {
      return null;
    }

    const clean = code.trim().toUpperCase();

    // Live CoCT GIS spatial alias normalization (Gate G-0.2)
    let normalized = clean;
    if (clean === 'R1') {
      normalized = 'SR1';
    } else if (clean === 'R2') {
      normalized = 'SR2';
    }

    // Fail-closed: only return rules if normalized code is in the 12 covered zones
    if (Object.prototype.hasOwnProperty.call(DMS_2015_RULES_MATRIX, normalized)) {
      return DMS_2015_RULES_MATRIX[normalized];
    }

    return null;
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

  resolveEnvelope(code: string, areaSqm: number): ResolvedDmsZoneEnvelope | null {
    const zone = this.getZone(code);
    if (!zone) {
      return null;
    }
    return resolveCanonicalZoneEnvelope(zone.code, areaSqm);
  }

  getCitation(key: StatutoryCitationKey): CanonicalStatutoryCitation {
    return STATUTORY_CITATIONS[key];
  }
}
