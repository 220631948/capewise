/**
 * ============================================================
 * FILE: src/services/permitwise/PbsaComplianceService.ts
 * PURPOSE:
 *   Deterministic City of Cape Town Development Management Scheme (DMS 2015)
 *   Purpose-Built Student Accommodation (PBSA) compliance evaluator.
 *   Resolves statutory Boarding house and Institution primary and consent
 *   rights across DMS 2015 base zones and calculates DMS Item 137 off-street
 *   parking bay schedules across Standard, PT1, and PT2 zones.
 *
 * RESPONSIBILITIES:
 *   - Evaluate Boarding house and Institution compliance across all supported DMS 2015 base zones
 *   - Fail closed to ZONING_UNAVAILABLE with zero permitted rights and null parking when zoning is absent or unrecognized
 *   - Resolve Section 42(i) Consent Use vs Primary Right vs Section 42(a) Rezoning pathways
 *   - Delegate DMS Item 137 parking bay math (habitableRooms for Boarding house, beds for Institution) to DevelopmentRightsService.calculatePbsaParking()
 *   - Evaluate DHET GN 897 of 2015 room-size (8 m² single, 14 m² double) and 1:5 ablution norms fail-closed
 *   - Attach Planning Profession Act 36 of 2002 Section 41 non-reserved safe-harbor disclaimer
 *
 * ARCHITECTURE ROLE:
 *   Pure, Turf-free domain service consumed by PbsaStudentWorkbenchTab and unit test suites.
 *
 * KEY ELEMENTS:
 *   - PbsaComplianceInput, PbsaComplianceEvaluation, PbsaComplianceStatus
 *   - evaluatePbsaCompliance()
 *   - DhetNormsInput, DhetNormsEvaluation, DhetNormFinding
 *   - evaluateDhetStudentHousingNorms()
 *   - PBSA_STATUTORY_SAFE_HARBOR_NOTICE
 *
 * DEPENDENCIES:
 *   - ./dms2015RulesMatrix (getDmsZoningRules)
 *   - ./statutoryCitationRegistry (getStatutoryCitation)
 *   - ../planning/DevelopmentRightsService (DevelopmentRightsService, PbsaParkingSchedule, PbsaParkingUseCategory)
 *
 * DATA FLOW:
 *   Input:
 *     { zoningCode, habitableRooms?, beds?, bedsOrHabitableRooms?, requestedUse?, parkingZone }
 *   Output:
 *     Deterministic PbsaComplianceEvaluation with status, required application, conditions, and Item 137 parking schedule
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Separated habitableRooms and beds inputs and added fail-closed DHET GN 897 of 2015 evaluator.
 *   - 2026-12-30: Created alongside StrHospitalityComplianceService for PBSA parcel screening.
 *
 * AI AGENT NOTES:
 *   - Never fabricate a default zone when zoningCode is empty or unrecognized.
 *   - Only cite verified MPBL sections allowlisted in statutoryCitationRegistry.ts.
 *   - Never include internal governance markers in user-facing strings.
 * ============================================================
 */

import { getDmsZoningRules } from './dms2015RulesMatrix';
import { getStatutoryCitation } from './statutoryCitationRegistry';
import {
  DevelopmentRightsService,
  type PbsaParkingSchedule,
  type PbsaParkingUseCategory,
} from '../planning/DevelopmentRightsService';
import { OFFICIAL_ZONING_CERTIFICATE_LOWER } from '../statutoryCitationConstants';

export type PbsaParkingZone = 'Standard' | 'PT1' | 'PT2';

export type PbsaComplianceStatus =
  | 'ZONING_UNAVAILABLE'
  | 'PERMITTED_PRIMARY'
  | 'CONSENT_USE_REQUIRED'
  | 'PROHIBITED';

export type PbsaApplicableUseCategory = 'Boarding house' | 'Institution' | 'None';

export type PbsaRequestedUse = 'Auto' | 'Boarding house' | 'Institution';

export interface PbsaComplianceInput {
  zoningCode: string | null | undefined;
  /** Number of habitable rooms (used for Boarding house DMS Item 137 parking). */
  habitableRooms?: number;
  /** Total student beds (used for Institution DMS Item 137 parking). */
  beds?: number;
  /** Legacy combined bed/room count preserved for backward compatibility. */
  bedsOrHabitableRooms?: number;
  requestedUse?: PbsaRequestedUse;
  parkingZone: PbsaParkingZone;
}

export interface PbsaComplianceEvaluation {
  status: PbsaComplianceStatus;
  zoningCode: string;
  zoningName: string | null;
  applicableUseCategory: PbsaApplicableUseCategory;
  boardingHouseRight: 'PRIMARY' | 'CONSENT' | 'PROHIBITED' | 'UNAVAILABLE';
  institutionRight: 'PRIMARY' | 'CONSENT' | 'PROHIBITED' | 'UNAVAILABLE';
  requiredApplication: string;
  policyReference: string;
  summary: string;
  conditions: string[];
  parking: PbsaParkingSchedule | null;
  statutoryDisclaimer: string;
}

export const PBSA_STATUTORY_SAFE_HARBOR_NOTICE =
  `Indicative planning intelligence derived from City of Cape Town Development Management Scheme (DMS 2015) Schedule 3 and Item 137. In accordance with Section 41 of the Planning Profession Act 36 of 2002, this output is non-reserved spatial information and does not constitute a formal ${OFFICIAL_ZONING_CERTIFICATE_LOWER} or professional town planning advice. Verify restrictive title deed conditions, heritage overlays, and municipal land-use scheme provisions (including Stellenbosch Municipal Land Use Planning By-Law where applicable) before acquiring or developing.`;

function mapUseCategoryToParkingKey(
  category: Exclude<PbsaApplicableUseCategory, 'None'>
): PbsaParkingUseCategory {
  return category === 'Boarding house' ? 'BOARDING_HOUSE' : 'INSTITUTION';
}

/**
 * Evaluates PBSA (Boarding house / Institution) land-use rights and DMS Item 137
 * off-street parking requirements deterministically for a given base zone.
 * Fails closed to ZONING_UNAVAILABLE when zoning is absent or unrecognized.
 */
export function evaluatePbsaCompliance(
  input: PbsaComplianceInput
): PbsaComplianceEvaluation {
  const normalizedCode =
    typeof input.zoningCode === 'string' ? input.zoningCode.trim().toUpperCase() : '';
  const fallbackUnits =
    typeof input.bedsOrHabitableRooms === 'number' && Number.isFinite(input.bedsOrHabitableRooms)
      ? Math.max(1, Math.floor(input.bedsOrHabitableRooms))
      : 1;
  const safeHabitableRooms =
    typeof input.habitableRooms === 'number' && Number.isFinite(input.habitableRooms)
      ? Math.max(1, Math.floor(input.habitableRooms))
      : fallbackUnits;
  const safeBeds =
    typeof input.beds === 'number' && Number.isFinite(input.beds)
      ? Math.max(1, Math.floor(input.beds))
      : fallbackUnits;
  const requestedUse: PbsaRequestedUse = input.requestedUse ?? 'Auto';
  const parkingZone: PbsaParkingZone = input.parkingZone ?? 'Standard';

  if (!normalizedCode) {
    return {
      status: 'ZONING_UNAVAILABLE',
      zoningCode: 'ZONING_UNAVAILABLE',
      zoningName: null,
      applicableUseCategory: 'None',
      boardingHouseRight: 'UNAVAILABLE',
      institutionRight: 'UNAVAILABLE',
      requiredApplication: 'Unavailable — confirm parcel base zoning first',
      policyReference: 'CoCT DMS 2015 Schedule 3',
      summary:
        'Parcel base zoning is absent. CapeWise fails closed and cannot confirm Boarding house or Institution rights or DMS Item 137 parking bays without a verified zoning designation.',
      conditions: [],
      parking: null,
      statutoryDisclaimer: PBSA_STATUTORY_SAFE_HARBOR_NOTICE,
    };
  }

  const rules = getDmsZoningRules(normalizedCode);
  if (rules.category === 'OTHER') {
    return {
      status: 'ZONING_UNAVAILABLE',
      zoningCode: 'ZONING_UNAVAILABLE',
      zoningName: null,
      applicableUseCategory: 'None',
      boardingHouseRight: 'UNAVAILABLE',
      institutionRight: 'UNAVAILABLE',
      requiredApplication: 'Unavailable — unrecognized base zoning code',
      policyReference: 'CoCT DMS 2015 Schedule 3',
      summary: `Zoning code "${normalizedCode}" is not recognized in the verified CoCT DMS 2015 schedule. No permitted rights or parking bays are fabricated.`,
      conditions: [],
      parking: null,
      statutoryDisclaimer: PBSA_STATUTORY_SAFE_HARBOR_NOTICE,
    };
  }

  const findUse = (list: typeof rules.primaryUses, name: string) =>
    list.find((u) => u.useName.toLowerCase() === name.toLowerCase());

  const bhPrimary = findUse(rules.primaryUses, 'Boarding house');
  const bhConsent = findUse(rules.consentUses, 'Boarding house');
  const instPrimary = findUse(rules.primaryUses, 'Institution');
  const instConsent = findUse(rules.consentUses, 'Institution');

  const boardingHouseRight: PbsaComplianceEvaluation['boardingHouseRight'] = bhPrimary
    ? 'PRIMARY'
    : bhConsent
      ? 'CONSENT'
      : 'PROHIBITED';
  const institutionRight: PbsaComplianceEvaluation['institutionRight'] = instPrimary
    ? 'PRIMARY'
    : instConsent
      ? 'CONSENT'
      : 'PROHIBITED';

  // Select which use category to evaluate based on requestedUse ('Auto' picks most permissive pathway)
  let selectedCategory: Exclude<PbsaApplicableUseCategory, 'None'>;
  if (requestedUse === 'Boarding house') {
    selectedCategory = 'Boarding house';
  } else if (requestedUse === 'Institution') {
    selectedCategory = 'Institution';
  } else if (bhPrimary) {
    selectedCategory = 'Boarding house';
  } else if (instPrimary) {
    selectedCategory = 'Institution';
  } else if (bhConsent) {
    selectedCategory = 'Boarding house';
  } else if (instConsent) {
    selectedCategory = 'Institution';
  } else {
    selectedCategory = 'Boarding house';
  }

  const selectedPrimary = selectedCategory === 'Boarding house' ? bhPrimary : instPrimary;
  const selectedConsent = selectedCategory === 'Boarding house' ? bhConsent : instConsent;

  const parking = DevelopmentRightsService.calculatePbsaParking({
    useCategory: mapUseCategoryToParkingKey(selectedCategory),
    habitableRooms: safeHabitableRooms,
    beds: safeBeds,
    parkingZone,
  });

  if (selectedPrimary) {
    return {
      status: 'PERMITTED_PRIMARY',
      zoningCode: rules.code,
      zoningName: rules.name,
      applicableUseCategory: selectedCategory,
      boardingHouseRight,
      institutionRight,
      requiredApplication: 'None (Primary Right)',
      policyReference: selectedPrimary.sectionReference || 'CoCT DMS 2015 Schedule 3',
      summary: `${selectedCategory} is a Primary Right under ${rules.code} (${rules.name}). Student accommodation of ${parking.activeUnitCount} ${parking.unitBasis}${parking.activeUnitCount === 1 ? '' : 's'} is permitted subject to building plan approval, fire safety, and DMS Item 137 parking compliance.`,
      conditions: [
        'Comply with National Building Regulations, fire-safety, and occupancy certificates',
        'Verify restrictive title deed conditions, height/coverage limits, and overlay zones',
        parking.rationale,
      ],
      parking,
      statutoryDisclaimer: PBSA_STATUTORY_SAFE_HARBOR_NOTICE,
    };
  }

  if (selectedConsent) {
    return {
      status: 'CONSENT_USE_REQUIRED',
      zoningCode: rules.code,
      zoningName: rules.name,
      applicableUseCategory: selectedCategory,
      boardingHouseRight,
      institutionRight,
      requiredApplication: selectedConsent.applicationType || 'Section 42(i) Consent Use',
      policyReference: selectedConsent.sectionReference || 'CoCT DMS 2015 Schedule 3',
      summary: `Under ${rules.code} (${rules.name}), operating a ${selectedCategory} for student accommodation requires a Section 42(i) Consent Use approval (${selectedConsent.sectionReference || 'CoCT DMS 2015 Schedule 3'}).`,
      conditions: [
        'Requires formal Section 42(i) Consent Use approval from the municipality before operating',
        'Public participation and neighbouring owner notification apply',
        'Comply with fire-safety, student occupancy density, and site development plan conditions',
        parking.rationale,
      ],
      parking,
      statutoryDisclaimer: PBSA_STATUTORY_SAFE_HARBOR_NOTICE,
    };
  }

  return {
    status: 'PROHIBITED',
    zoningCode: rules.code,
    zoningName: rules.name,
    applicableUseCategory: selectedCategory,
    boardingHouseRight,
    institutionRight,
    requiredApplication: 'Section 42(a) Rezoning Application',
    policyReference: 'CoCT MPBL Section 42(a)',
    summary: `${selectedCategory} is not listed as a primary or consent use under ${rules.code} (${rules.name}). A formal Section 42(a) Rezoning Application is required before developing student accommodation.`,
    conditions: [
      `${selectedCategory} is not permitted under base zone ${rules.code}`,
      'Requires formal Section 42(a) Rezoning Application and Municipal Planning Tribunal approval',
      parking.rationale,
    ],
    parking,
    statutoryDisclaimer: PBSA_STATUTORY_SAFE_HARBOR_NOTICE,
  };
}

export const DHET_MIN_SINGLE_ROOM_AREA_SQM = 8;
export const DHET_MIN_DOUBLE_ROOM_AREA_SQM = 14;
export const DHET_STUDENTS_PER_ABLUTION_FIXTURE = 5;

export interface DhetNormsInput {
  /** Proposed single-room floor area in m² (blank/null fails closed to INPUTS_REQUIRED). */
  singleRoomAreaSqm?: number | null;
  /** Proposed double-room floor area in m² (blank/null fails closed to INPUTS_REQUIRED). */
  doubleRoomAreaSqm?: number | null;
  /** Total student beds/occupants for shared ablution ratio checks (blank/null fails closed). */
  studentCount?: number | null;
  /** Shared toilets provided (blank/null fails closed). */
  toilets?: number | null;
  /** Shared showers provided (blank/null fails closed). */
  showers?: number | null;
  /** Shared wash hand basins provided (blank/null fails closed). */
  basins?: number | null;
}

export type DhetNormCheckStatus = 'PASS' | 'FAIL' | 'INPUTS_REQUIRED';

export type DhetNormFindingId =
  | 'single_room_area'
  | 'double_room_area'
  | 'ablution_toilets'
  | 'ablution_showers'
  | 'ablution_basins';

export interface DhetNormFinding {
  id: DhetNormFindingId;
  label: string;
  status: DhetNormCheckStatus;
  actualValue: number | null;
  requiredMinimum: number | null;
  unit: 'm²' | 'fixtures';
  citation: string;
  detail: string;
}

export type DhetNormsOverallStatus = 'COMPLIANT' | 'NON_COMPLIANT' | 'INPUTS_REQUIRED';

export interface DhetNormsEvaluation {
  status: DhetNormsOverallStatus;
  citation: string;
  fullCitation: string;
  summary: string;
  requiredFixturesPerType: number | null;
  findings: DhetNormFinding[];
  assessedCount: number;
  passedCount: number;
  failedCount: number;
}

function parseDhetNumericInput(
  value: number | null | undefined,
  allowZero: boolean
): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (allowZero ? value < 0 : value <= 0) return null;
  return value;
}

/**
 * Deterministic, fail-closed evaluator for DHET Policy on the Minimum Norms
 * and Standards for Student Housing at Public Universities (GN 897 of 2015):
 *   - Minimum single room floor area: 8 m²
 *   - Minimum double room floor area: 14 m²
 *   - Shared ablution ratios: 1 toilet, 1 shower, and 1 basin per 5 students
 *
 * Never fabricates default room areas, student counts, or fixture counts when
 * inputs are blank.
 */
export function evaluateDhetStudentHousingNorms(
  input: DhetNormsInput
): DhetNormsEvaluation {
  const citationEntry = getStatutoryCitation('DHET_GN_897_2015_STUDENT_HOUSING');
  const citation = citationEntry.sectionRef;

  const singleArea = parseDhetNumericInput(input.singleRoomAreaSqm, false);
  const doubleArea = parseDhetNumericInput(input.doubleRoomAreaSqm, false);
  const rawStudents = parseDhetNumericInput(input.studentCount, false);
  const studentCount = rawStudents !== null ? Math.floor(rawStudents) : null;
  const requiredFixturesPerType =
    studentCount !== null && studentCount > 0
      ? Math.ceil(studentCount / DHET_STUDENTS_PER_ABLUTION_FIXTURE)
      : null;

  const toilets = parseDhetNumericInput(input.toilets, true);
  const showers = parseDhetNumericInput(input.showers, true);
  const basins = parseDhetNumericInput(input.basins, true);

  const findings: DhetNormFinding[] = [];

  // 1. Single room minimum area (8 m²)
  if (singleArea === null) {
    findings.push({
      id: 'single_room_area',
      label: 'Single Room Floor Area',
      status: 'INPUTS_REQUIRED',
      actualValue: null,
      requiredMinimum: DHET_MIN_SINGLE_ROOM_AREA_SQM,
      unit: 'm²',
      citation,
      detail: `Enter proposed single-room floor area to screen against the ${DHET_MIN_SINGLE_ROOM_AREA_SQM} m² minimum (${citation}).`,
    });
  } else if (singleArea >= DHET_MIN_SINGLE_ROOM_AREA_SQM) {
    findings.push({
      id: 'single_room_area',
      label: 'Single Room Floor Area',
      status: 'PASS',
      actualValue: singleArea,
      requiredMinimum: DHET_MIN_SINGLE_ROOM_AREA_SQM,
      unit: 'm²',
      citation,
      detail: `Single room area (${singleArea} m²) meets the ${DHET_MIN_SINGLE_ROOM_AREA_SQM} m² minimum (${citation}).`,
    });
  } else {
    findings.push({
      id: 'single_room_area',
      label: 'Single Room Floor Area',
      status: 'FAIL',
      actualValue: singleArea,
      requiredMinimum: DHET_MIN_SINGLE_ROOM_AREA_SQM,
      unit: 'm²',
      citation,
      detail: `Single room area (${singleArea} m²) is below the ${DHET_MIN_SINGLE_ROOM_AREA_SQM} m² minimum (${citation}).`,
    });
  }

  // 2. Double room minimum area (14 m²)
  if (doubleArea === null) {
    findings.push({
      id: 'double_room_area',
      label: 'Double Room Floor Area',
      status: 'INPUTS_REQUIRED',
      actualValue: null,
      requiredMinimum: DHET_MIN_DOUBLE_ROOM_AREA_SQM,
      unit: 'm²',
      citation,
      detail: `Enter proposed double-room floor area to screen against the ${DHET_MIN_DOUBLE_ROOM_AREA_SQM} m² minimum (${citation}).`,
    });
  } else if (doubleArea >= DHET_MIN_DOUBLE_ROOM_AREA_SQM) {
    findings.push({
      id: 'double_room_area',
      label: 'Double Room Floor Area',
      status: 'PASS',
      actualValue: doubleArea,
      requiredMinimum: DHET_MIN_DOUBLE_ROOM_AREA_SQM,
      unit: 'm²',
      citation,
      detail: `Double room area (${doubleArea} m²) meets the ${DHET_MIN_DOUBLE_ROOM_AREA_SQM} m² minimum (${citation}).`,
    });
  } else {
    findings.push({
      id: 'double_room_area',
      label: 'Double Room Floor Area',
      status: 'FAIL',
      actualValue: doubleArea,
      requiredMinimum: DHET_MIN_DOUBLE_ROOM_AREA_SQM,
      unit: 'm²',
      citation,
      detail: `Double room area (${doubleArea} m²) is below the ${DHET_MIN_DOUBLE_ROOM_AREA_SQM} m² minimum (${citation}).`,
    });
  }

  // 3. Shared ablution ratios (1 toilet, 1 shower, 1 wash basin per 5 students)
  const ablutionSpecs: Array<{
    id: 'ablution_toilets' | 'ablution_showers' | 'ablution_basins';
    label: string;
    noun: string;
    value: number | null;
  }> = [
    { id: 'ablution_toilets', label: 'Shared Toilets (1:5 Ratio)', noun: 'toilet', value: toilets },
    { id: 'ablution_showers', label: 'Shared Showers (1:5 Ratio)', noun: 'shower', value: showers },
    { id: 'ablution_basins', label: 'Shared Wash Basins (1:5 Ratio)', noun: 'wash basin', value: basins },
  ];

  for (const spec of ablutionSpecs) {
    if (requiredFixturesPerType === null || spec.value === null) {
      findings.push({
        id: spec.id,
        label: spec.label,
        status: 'INPUTS_REQUIRED',
        actualValue: spec.value,
        requiredMinimum: requiredFixturesPerType,
        unit: 'fixtures',
        citation,
        detail: `Enter student count and proposed ${spec.noun} count to screen against the 1:${DHET_STUDENTS_PER_ABLUTION_FIXTURE} ratio (${citation}).`,
      });
    } else {
      const provided = Math.floor(spec.value);
      const meets = provided >= requiredFixturesPerType;
      findings.push({
        id: spec.id,
        label: spec.label,
        status: meets ? 'PASS' : 'FAIL',
        actualValue: provided,
        requiredMinimum: requiredFixturesPerType,
        unit: 'fixtures',
        citation,
        detail: meets
          ? `${provided} ${spec.noun}${provided === 1 ? '' : 's'} for ${studentCount} student${studentCount === 1 ? '' : 's'} meets the 1:${DHET_STUDENTS_PER_ABLUTION_FIXTURE} minimum (${requiredFixturesPerType} required under ${citation}).`
          : `${provided} ${spec.noun}${provided === 1 ? '' : 's'} for ${studentCount} student${studentCount === 1 ? '' : 's'} is below the 1:${DHET_STUDENTS_PER_ABLUTION_FIXTURE} minimum (${requiredFixturesPerType} required under ${citation}).`,
      });
    }
  }

  const passedCount = findings.filter((f) => f.status === 'PASS').length;
  const failedCount = findings.filter((f) => f.status === 'FAIL').length;
  const assessedCount = passedCount + failedCount;
  const roomAreaAssessed = singleArea !== null || doubleArea !== null;
  const ablutionsAssessed =
    requiredFixturesPerType !== null &&
    toilets !== null &&
    showers !== null &&
    basins !== null;

  let status: DhetNormsOverallStatus;
  let summary: string;

  if (failedCount > 0) {
    status = 'NON_COMPLIANT';
    summary = `${failedCount} of ${assessedCount} assessed norm${assessedCount === 1 ? '' : 's'} failed ${citation} minimum student housing standards.`;
  } else if (roomAreaAssessed && ablutionsAssessed) {
    status = 'COMPLIANT';
    summary = `All ${passedCount} assessed room-area and shared ablution norms meet ${citation} minimum student housing standards.`;
  } else {
    status = 'INPUTS_REQUIRED';
    summary =
      assessedCount === 0
        ? `Enter proposed room floor area and shared ablution fixture counts to screen against ${citation}. No defaults are fabricated.`
        : `Complete both room-area and shared ablution inputs (student count, toilets, showers, basins) to confirm full ${citation} compliance.`;
  }

  return {
    status,
    citation,
    fullCitation: citationEntry.fullCitation,
    summary,
    requiredFixturesPerType,
    findings,
    assessedCount,
    passedCount,
    failedCount,
  };
}
