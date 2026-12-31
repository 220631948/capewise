/**
 * ============================================================
 * FILE: src/services/permitwise/SocialFacilityComplianceService.ts
 * PURPOSE:
 *   Deterministic City of Cape Town Development Management Scheme (DMS 2015)
 *   and Children's Act 38 of 2005 compliance evaluator for Early Childhood
 *   Development (ECD) centres and primary health clinics.
 *
 * RESPONSIBILITIES:
 *   - Classify ECD scale tiers across CoCT DMS 2015 base zones:
 *       * <= 6 children: Home child care (Additional Use in SR1/SR2/GR; Primary where Place of instruction is Primary)
 *       * 7 to 34 children: Small-scale Place of instruction (Section 42(i) Consent Use on residential/LB; Primary on GB/MU/CO)
 *       * 35+ children: Large-scale Place of instruction (Section 42(i) Consent Use + Site Development Plan on residential/LB; Primary on GB/MU/CO)
 *   - Classify primary clinic uses (Clinic, Medical consulting rooms) across residential, business, mixed-use, and community zones
 *   - Fail closed to ZONING_UNAVAILABLE when zoning is absent or unrecognized
 *   - Calculate deterministic Children's Act 38 of 2005 indoor (1.5 m²/child) and
 *     fenced outdoor play space (2.0 m²/child) capacities from ZoningEnvelopeMassingService bulk outputs
 *   - Delegate DMS Item 137 stop-and-drop and consulting-room parking math to DevelopmentRightsService
 *   - Assemble fire-safety (SANS 10400-T & CoCT Community Fire Safety By-law) and
 *     City Health clearance checklists integrated with NearestFireStationSummary
 *   - Attach mandatory indicative statutory disclaimer on every output
 *
 * ARCHITECTURE ROLE:
 *   Pure domain service consumed by SocialFacilityWorkbenchTab, SocialFacilitySitingStudio,
 *   dossierPdfService (sealed compliance dossier export), and unit tests.
 *
 * KEY ELEMENTS:
 *   - evaluateSocialFacilityCompliance()
 *   - computeChildrensActSpaceNorms()
 *   - buildSocialFacilityClearanceChecklist()
 *   - SOCIAL_FACILITY_STATUTORY_DISCLAIMER
 *
 * DEPENDENCIES:
 *   - ./dms2015RulesMatrix (getDmsZoningRules)
 *   - ./statutoryCitationRegistry (getStatutoryCitation)
 *   - ../planning/DevelopmentRightsService (DevelopmentRightsService, SocialFacilityParkingSchedule)
 *   - ../ZoningEnvelopeMassingService (calculateStatutoryBulk, StatutoryBulkEnvelope)
 *   - ../infrastructure/nearestFireStationService (NearestFireStationSummary)
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial authoring for ECD & primary clinic siting workbench.
 *
 * AI AGENT NOTES:
 *   - Never fabricate a default zone (e.g. SR1) when zoningCode is empty or unrecognized.
 *   - Never include internal governance markers (§N) in user-facing output strings.
 * ============================================================
 */

import { getDmsZoningRules } from './dms2015RulesMatrix';
import { getStatutoryCitation, type StatutoryCitationEntry } from './statutoryCitationRegistry';
import {
  DevelopmentRightsService,
  type SocialFacilityParkingSchedule,
} from '../planning/DevelopmentRightsService';
import {
  calculateStatutoryBulk,
  type StatutoryBulkEnvelope,
} from '../ZoningEnvelopeMassingService';
import type { NearestFireStationSummary } from '../infrastructure/nearestFireStationService';

export type SocialFacilityType = 'ECD' | 'CLINIC';
export type SocialFacilityParkingZone = 'Standard' | 'PT1' | 'PT2';
export type ClinicSubUse = 'Clinic' | 'Medical consulting rooms';

export type EcdScaleTier =
  | 'HOME_CHILD_CARE_UP_TO_6'
  | 'SMALL_PLACE_OF_INSTRUCTION_7_TO_34'
  | 'LARGE_PLACE_OF_INSTRUCTION_35_PLUS'
  | 'NOT_APPLICABLE';

export type SocialFacilityComplianceStatus =
  | 'ZONING_UNAVAILABLE'
  | 'PERMITTED_PRIMARY'
  | 'PERMITTED_ADDITIONAL'
  | 'CONSENT_USE_REQUIRED'
  | 'LARGE_SCALE_CONSENT_REQUIRED'
  | 'REZONING_REQUIRED';

export type SocialFacilityApplicableUse =
  | 'Home child care'
  | 'Place of instruction'
  | 'Clinic'
  | 'Medical consulting rooms'
  | 'None';

export const CHILDRENS_ACT_INDOOR_SQM_PER_CHILD = 1.5;
export const CHILDRENS_ACT_OUTDOOR_SQM_PER_CHILD = 2.0;

export const SOCIAL_FACILITY_STATUTORY_DISCLAIMER =
  'Indicative siting intelligence derived from the City of Cape Town Development Management Scheme (DMS 2015), Children\'s Act 38 of 2005 space norms, SANS 10400-T fire-protection standards, and CoCT Community Fire Safety By-law. These results are indicative only and do not constitute a formal municipal zoning certificate, City Health certificate of acceptability, Department of Social Development partial care registration, or municipal fire-safety clearance certificate.';

export interface ChildrensActSpaceNormResult {
  applicable: boolean;
  requestedChildren: number;
  indoorNormSqmPerChild: number;
  outdoorNormSqmPerChild: number;
  requiredIndoorSqm: number;
  requiredOutdoorSqm: number;
  availableIndoorSqm: number | null;
  availableOutdoorSqm: number | null;
  maxIndoorChildren: number | null;
  maxOutdoorChildren: number | null;
  effectiveMaxChildren: number | null;
  indoorCompliant: boolean | null;
  outdoorCompliant: boolean | null;
  overallCompliant: boolean | null;
  limitingFactor: 'INDOOR_FLOOR_SPACE' | 'OUTDOOR_PLAY_SPACE' | 'WITHIN_CAPACITY' | 'PARCEL_AREA_UNAVAILABLE';
  envelopeSource: 'ZONING_ENVELOPE_MASSING' | 'OPERATOR_OVERRIDE' | 'UNAVAILABLE';
  bulkEnvelope: StatutoryBulkEnvelope | null;
  rationale: string;
}

export interface SocialFacilityClearanceItem {
  id: string;
  authority: string;
  title: string;
  status: 'REQUIRED' | 'CONDITIONAL' | 'UPSTREAM_UNAVAILABLE';
  citationKey: string;
  citationText: string;
  requirementSummary: string;
}

export interface SocialFacilityComplianceInput {
  facilityType: SocialFacilityType;
  zoningCode: string | null | undefined;
  parcelAreaM2?: number | null;
  parkingZone?: SocialFacilityParkingZone;
  /** ECD parameters */
  childrenCount?: number;
  classrooms?: number;
  offices?: number;
  /** Optional explicit usable indoor / fenced outdoor overrides in m² */
  indoorFloorSpaceSqmOverride?: number | null;
  outdoorPlaySpaceSqmOverride?: number | null;
  /** Clinic parameters */
  clinicSubUse?: ClinicSubUse;
  consultingRooms?: number;
  /** Optional live nearest fire station lookup result (fail-closed if unavailable) */
  nearestFireStation?: NearestFireStationSummary | null;
}

export interface SocialFacilityComplianceEvaluation {
  facilityType: SocialFacilityType;
  status: SocialFacilityComplianceStatus;
  zoningCode: string;
  zoningName: string | null;
  applicableUseCategory: SocialFacilityApplicableUse;
  ecdScaleTier: EcdScaleTier;
  requiredApplication: string;
  policyReference: string;
  summary: string;
  conditions: string[];
  spaceNorms: ChildrensActSpaceNormResult | null;
  parking: SocialFacilityParkingSchedule | null;
  fireStation: NearestFireStationSummary | null;
  fireClearanceCitation: StatutoryCitationEntry;
  healthClearanceCitation: StatutoryCitationEntry;
  clearanceChecklist: SocialFacilityClearanceItem[];
  statutoryDisclaimer: string;
}

/**
 * Classifies an ECD child count into its statutory CoCT DMS 2015 scale tier.
 */
export function classifyEcdScaleTier(childrenCount: number): EcdScaleTier {
  const safeCount = Number.isFinite(childrenCount) ? Math.max(1, Math.floor(childrenCount)) : 1;
  if (safeCount <= 6) return 'HOME_CHILD_CARE_UP_TO_6';
  if (safeCount <= 34) return 'SMALL_PLACE_OF_INSTRUCTION_7_TO_34';
  return 'LARGE_PLACE_OF_INSTRUCTION_35_PLUS';
}

/**
 * Computes deterministic Children's Act 38 of 2005 indoor (1.5 m²/child) and
 * fenced outdoor play space (2.0 m²/child) capacity over ZoningEnvelopeMassingService
 * statutory bulk and buildable footprint outputs.
 */
export function computeChildrensActSpaceNorms(options: {
  zoningCode: string;
  parcelAreaM2?: number | null;
  childrenCount: number;
  indoorFloorSpaceSqmOverride?: number | null;
  outdoorPlaySpaceSqmOverride?: number | null;
}): ChildrensActSpaceNormResult {
  const requestedChildren = Number.isFinite(options.childrenCount)
    ? Math.max(1, Math.floor(options.childrenCount))
    : 1;
  const requiredIndoorSqm = Number((requestedChildren * CHILDRENS_ACT_INDOOR_SQM_PER_CHILD).toFixed(1));
  const requiredOutdoorSqm = Number((requestedChildren * CHILDRENS_ACT_OUTDOOR_SQM_PER_CHILD).toFixed(1));

  const validArea =
    typeof options.parcelAreaM2 === 'number' &&
    Number.isFinite(options.parcelAreaM2) &&
    options.parcelAreaM2 > 0
      ? options.parcelAreaM2
      : null;

  let bulkEnvelope: StatutoryBulkEnvelope | null = null;
  if (validArea !== null) {
    try {
      bulkEnvelope = calculateStatutoryBulk({
        parcelAreaM2: validArea,
        zoningCode: options.zoningCode,
      });
    } catch {
      bulkEnvelope = null;
    }
  }

  const hasIndoorOverride =
    typeof options.indoorFloorSpaceSqmOverride === 'number' &&
    Number.isFinite(options.indoorFloorSpaceSqmOverride) &&
    options.indoorFloorSpaceSqmOverride > 0;
  const hasOutdoorOverride =
    typeof options.outdoorPlaySpaceSqmOverride === 'number' &&
    Number.isFinite(options.outdoorPlaySpaceSqmOverride) &&
    options.outdoorPlaySpaceSqmOverride > 0;

  // Usable indoor classroom/play floor area derived from permissible GFA (or operator override)
  // Fenced outdoor play area derived from unbuilt parcel open area (parcelAreaM2 - maxCoverageFootprintM2)
  const availableIndoorSqm = hasIndoorOverride
    ? Number(options.indoorFloorSpaceSqmOverride!.toFixed(1))
    : bulkEnvelope
      ? Number(bulkEnvelope.gfaM2.toFixed(1))
      : null;

  const availableOutdoorSqm = hasOutdoorOverride
    ? Number(options.outdoorPlaySpaceSqmOverride!.toFixed(1))
    : bulkEnvelope
      ? Number(Math.max(0, bulkEnvelope.parcelAreaM2 - bulkEnvelope.maxCoverageFootprintM2).toFixed(1))
      : null;

  if (availableIndoorSqm === null || availableOutdoorSqm === null) {
    return {
      applicable: true,
      requestedChildren,
      indoorNormSqmPerChild: CHILDRENS_ACT_INDOOR_SQM_PER_CHILD,
      outdoorNormSqmPerChild: CHILDRENS_ACT_OUTDOOR_SQM_PER_CHILD,
      requiredIndoorSqm,
      requiredOutdoorSqm,
      availableIndoorSqm,
      availableOutdoorSqm,
      maxIndoorChildren: null,
      maxOutdoorChildren: null,
      effectiveMaxChildren: null,
      indoorCompliant: null,
      outdoorCompliant: null,
      overallCompliant: null,
      limitingFactor: 'PARCEL_AREA_UNAVAILABLE',
      envelopeSource: 'UNAVAILABLE',
      bulkEnvelope,
      rationale:
        'Parcel extent is unavailable; supply verified erf area or measured indoor/outdoor play areas to evaluate Children\'s Act 38 of 2005 capacity limits.',
    };
  }

  const maxIndoorChildren = Math.floor(availableIndoorSqm / CHILDRENS_ACT_INDOOR_SQM_PER_CHILD);
  const maxOutdoorChildren = Math.floor(availableOutdoorSqm / CHILDRENS_ACT_OUTDOOR_SQM_PER_CHILD);
  const effectiveMaxChildren = Math.min(maxIndoorChildren, maxOutdoorChildren);
  const indoorCompliant = availableIndoorSqm >= requiredIndoorSqm;
  const outdoorCompliant = availableOutdoorSqm >= requiredOutdoorSqm;
  const overallCompliant = indoorCompliant && outdoorCompliant;

  let limitingFactor: ChildrensActSpaceNormResult['limitingFactor'] = 'WITHIN_CAPACITY';
  if (!overallCompliant) {
    limitingFactor =
      maxOutdoorChildren <= maxIndoorChildren ? 'OUTDOOR_PLAY_SPACE' : 'INDOOR_FLOOR_SPACE';
  }

  const envelopeSource =
    hasIndoorOverride || hasOutdoorOverride ? 'OPERATOR_OVERRIDE' : 'ZONING_ENVELOPE_MASSING';

  const rationale = overallCompliant
    ? `Parcel supports up to ${effectiveMaxChildren} children under Children's Act 38 of 2005 norms (${availableIndoorSqm} m² indoor -> ${maxIndoorChildren} max at 1.5 m²/child; ${availableOutdoorSqm} m² outdoor -> ${maxOutdoorChildren} max at 2.0 m²/child).`
    : `Requested ${requestedChildren} children exceeds deterministic ${limitingFactor === 'OUTDOOR_PLAY_SPACE' ? 'fenced outdoor play space' : 'indoor floor space'} capacity (effective maximum ${effectiveMaxChildren} children; requires ${requiredIndoorSqm} m² indoor and ${requiredOutdoorSqm} m² outdoor).`;

  return {
    applicable: true,
    requestedChildren,
    indoorNormSqmPerChild: CHILDRENS_ACT_INDOOR_SQM_PER_CHILD,
    outdoorNormSqmPerChild: CHILDRENS_ACT_OUTDOOR_SQM_PER_CHILD,
    requiredIndoorSqm,
    requiredOutdoorSqm,
    availableIndoorSqm,
    availableOutdoorSqm,
    maxIndoorChildren,
    maxOutdoorChildren,
    effectiveMaxChildren,
    indoorCompliant,
    outdoorCompliant,
    overallCompliant,
    limitingFactor,
    envelopeSource,
    bulkEnvelope,
    rationale,
  };
}

/**
 * Builds the fire-safety (SANS 10400-T & CoCT Community Fire Safety By-law) and
 * City Health clearance checklist, incorporating live nearest fire station data
 * with fail-closed provenance.
 */
export function buildSocialFacilityClearanceChecklist(options: {
  facilityType: SocialFacilityType;
  ecdScaleTier: EcdScaleTier;
  nearestFireStation?: NearestFireStationSummary | null;
}): {
  fireClearanceCitation: StatutoryCitationEntry;
  healthClearanceCitation: StatutoryCitationEntry;
  items: SocialFacilityClearanceItem[];
} {
  const fireClearanceCitation = getStatutoryCitation('SANS_10400_T_FIRE_SAFETY');
  const healthClearanceCitation = getStatutoryCitation('CHILDRENS_ACT_PARTIAL_CARE');
  const fireStation = options.nearestFireStation ?? null;

  const fireSummary =
    fireStation && fireStation.status === 'available' && fireStation.name && fireStation.distanceMeters !== null
      ? `Nearest CoCT fire station: ${fireStation.name} (${(fireStation.distanceMeters / 1000).toFixed(2)} km geodesic distance via ${fireStation.dataset}). Obtain Fire & Rescue inspection and SANS 10400-T occupancy compliance.`
      : `Live CoCT Fire Station proximity unavailable (${fireStation?.unavailableReason ?? 'not_queried'}). SANS 10400-T fire-protection compliance and CoCT Community Fire Safety By-law clearance remain mandatory before occupation.`;

  const items: SocialFacilityClearanceItem[] = [
    {
      id: 'fire-safety-clearance',
      authority: 'City of Cape Town Fire & Rescue Services',
      title: fireClearanceCitation.checklistLabel,
      status:
        fireStation && fireStation.status === 'unavailable'
          ? 'UPSTREAM_UNAVAILABLE'
          : 'REQUIRED',
      citationKey: fireClearanceCitation.key,
      citationText: fireClearanceCitation.fullCitation,
      requirementSummary: fireSummary,
    },
    {
      id: 'city-health-clearance',
      authority: 'City of Cape Town City Health (Environmental Health)',
      title:
        options.facilityType === 'ECD'
          ? healthClearanceCitation.checklistLabel
          : 'City Health Environmental Health & Medical Waste Compliance',
      status: 'REQUIRED',
      citationKey: healthClearanceCitation.key,
      citationText:
        options.facilityType === 'ECD'
          ? healthClearanceCitation.fullCitation
          : 'City of Cape Town Environmental Health By-law & National Health Act 61 of 2003 (Primary Health Facility Norms)',
      requirementSummary:
        options.facilityType === 'ECD'
          ? 'Verify 1.5 m² indoor and 2.0 m² fenced outdoor space per child, sanitary fixture ratios, kitchen Certificate of Acceptability, and Western Cape DSD partial care registration.'
          : 'Verify clinical room ventilation, infection-control handwash basins, licensed healthcare risk waste disposal contract, and City Health inspection clearance.',
    },
  ];

  if (
    options.facilityType === 'ECD' &&
    options.ecdScaleTier === 'LARGE_PLACE_OF_INSTRUCTION_35_PLUS'
  ) {
    const sdpCitation = getStatutoryCitation('DMS_SCHEDULE_3_SDP');
    items.push({
      id: 'sdp-traffic-review',
      authority: 'City of Cape Town Development Management & Transport',
      title: 'Site Development Plan (SDP) & Drop-off Traffic Review (35+ Children)',
      status: 'REQUIRED',
      citationKey: sdpCitation.key,
      citationText: sdpCitation.fullCitation,
      requirementSummary:
        'Large-scale ECD centres (35+ children) require an approved Site Development Plan detailing on-site stop-and-drop circulation, acoustic screening, and pedestrian safety.',
    });
  }

  return {
    fireClearanceCitation,
    healthClearanceCitation,
    items,
  };
}

/**
 * Evaluates CoCT DMS 2015 zoning compliance, Children's Act 38 of 2005 space norms,
 * DMS Item 137 parking bays, and SANS 10400-T / City Health checklists for an ECD
 * centre or primary health clinic. Fails closed on missing or unrecognized zoning.
 */
export function evaluateSocialFacilityCompliance(
  input: SocialFacilityComplianceInput,
): SocialFacilityComplianceEvaluation {
  const normalizedCode =
    typeof input.zoningCode === 'string' ? input.zoningCode.trim().toUpperCase() : '';
  const parkingZone: SocialFacilityParkingZone = input.parkingZone ?? 'Standard';
  const safeChildren = Number.isFinite(input.childrenCount)
    ? Math.max(1, Math.floor(input.childrenCount ?? 15))
    : 15;
  const safeClassrooms = Number.isFinite(input.classrooms)
    ? Math.max(1, Math.floor(input.classrooms ?? Math.max(1, Math.ceil(safeChildren / 15))))
    : Math.max(1, Math.ceil(safeChildren / 15));
  const safeOffices = Number.isFinite(input.offices)
    ? Math.max(0, Math.floor(input.offices ?? 1))
    : 1;
  const safeConsultingRooms = Number.isFinite(input.consultingRooms)
    ? Math.max(1, Math.floor(input.consultingRooms ?? 3))
    : 3;
  const ecdScaleTier: EcdScaleTier =
    input.facilityType === 'ECD' ? classifyEcdScaleTier(safeChildren) : 'NOT_APPLICABLE';

  const { fireClearanceCitation, healthClearanceCitation, items: clearanceChecklist } =
    buildSocialFacilityClearanceChecklist({
      facilityType: input.facilityType,
      ecdScaleTier,
      nearestFireStation: input.nearestFireStation ?? null,
    });

  if (!normalizedCode) {
    return {
      facilityType: input.facilityType,
      status: 'ZONING_UNAVAILABLE',
      zoningCode: 'ZONING_UNAVAILABLE',
      zoningName: null,
      applicableUseCategory: 'None',
      ecdScaleTier,
      requiredApplication: 'Unavailable — confirm parcel base zoning first',
      policyReference: 'CoCT DMS 2015 Schedule 3',
      summary:
        'Parcel base zoning is absent. CapeWise fails closed and cannot confirm social-facility land-use rights or DMS Item 137 parking without a verified base zoning code.',
      conditions: [],
      spaceNorms: null,
      parking: null,
      fireStation: input.nearestFireStation ?? null,
      fireClearanceCitation,
      healthClearanceCitation,
      clearanceChecklist,
      statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
    };
  }

  const rules = getDmsZoningRules(normalizedCode);
  if (rules.category === 'OTHER') {
    return {
      facilityType: input.facilityType,
      status: 'ZONING_UNAVAILABLE',
      zoningCode: 'ZONING_UNAVAILABLE',
      zoningName: null,
      applicableUseCategory: 'None',
      ecdScaleTier,
      requiredApplication: 'Unavailable — unrecognized base zoning code',
      policyReference: 'CoCT DMS 2015 Schedule 3',
      summary: `Zoning code "${normalizedCode}" is not recognized in the verified CoCT DMS 2015 schedule. No permitted rights or parking bays are fabricated.`,
      conditions: [],
      spaceNorms: null,
      parking: null,
      fireStation: input.nearestFireStation ?? null,
      fireClearanceCitation,
      healthClearanceCitation,
      clearanceChecklist,
      statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
    };
  }

  const findUse = (list: typeof rules.primaryUses, name: string) =>
    list.find((u) => u.useName.toLowerCase() === name.toLowerCase());

  if (input.facilityType === 'ECD') {
    const homeChildCareAdditional = findUse(rules.additionalUses, 'Home child care');
    const poiPrimary = findUse(rules.primaryUses, 'Place of instruction');
    const poiConsent = findUse(rules.consentUses, 'Place of instruction');

    const spaceNorms = computeChildrensActSpaceNorms({
      zoningCode: rules.code,
      parcelAreaM2: input.parcelAreaM2,
      childrenCount: safeChildren,
      indoorFloorSpaceSqmOverride: input.indoorFloorSpaceSqmOverride,
      outdoorPlaySpaceSqmOverride: input.outdoorPlaySpaceSqmOverride,
    });

    const parking = DevelopmentRightsService.calculateSocialFacilityParking({
      useCategory: 'PLACE_OF_INSTRUCTION',
      parkingZone,
      learners: safeChildren,
      classrooms: safeClassrooms,
      offices: safeOffices,
    });

    // Tier 1: <= 6 children -> Home child care Additional Use on residential zones (or Primary Place of instruction if primary)
    if (ecdScaleTier === 'HOME_CHILD_CARE_UP_TO_6') {
      if (homeChildCareAdditional) {
        return {
          facilityType: 'ECD',
          status: 'PERMITTED_ADDITIONAL',
          zoningCode: rules.code,
          zoningName: rules.name,
          applicableUseCategory: 'Home child care',
          ecdScaleTier,
          requiredApplication: 'None (Additional Use Right — DMS Item 25 conditions apply)',
          policyReference:
            homeChildCareAdditional.sectionReference || 'CoCT MPBL Item 21(b) & Item 25',
          summary: `${rules.code} (${rules.name}) permits up to ${safeChildren} children as Home child care (Additional Use Right, maximum 6 children under DMS Item 25) without a Section 42(i) Consent Use application.`,
          conditions: [
            ...(homeChildCareAdditional.conditions ?? [
              'Maximum 6 children',
              'Approved indoor (1.5 m²/child) and fenced outdoor (2.0 m²/child) play space',
              'Must not cause public nuisance',
            ]),
            parking.rationale,
          ],
          spaceNorms,
          parking,
          fireStation: input.nearestFireStation ?? null,
          fireClearanceCitation,
          healthClearanceCitation,
          clearanceChecklist,
          statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
        };
      }

      if (poiPrimary) {
        return {
          facilityType: 'ECD',
          status: 'PERMITTED_PRIMARY',
          zoningCode: rules.code,
          zoningName: rules.name,
          applicableUseCategory: 'Place of instruction',
          ecdScaleTier,
          requiredApplication: 'None (Primary Right)',
          policyReference: poiPrimary.sectionReference || 'CoCT DMS 2015 Schedule 3',
          summary: `Place of instruction is a Primary Right under ${rules.code} (${rules.name}). An ECD facility for ${safeChildren} children is permitted as of right subject to Children's Act space norms, City Health, and SANS 10400-T fire clearance.`,
          conditions: [
            'Comply with Children\'s Act 38 of 2005 indoor (1.5 m²/child) and outdoor (2.0 m²/child) norms',
            'Obtain City Health clearance and SANS 10400-T fire-safety certificate',
            parking.rationale,
          ],
          spaceNorms,
          parking,
          fireStation: input.nearestFireStation ?? null,
          fireClearanceCitation,
          healthClearanceCitation,
          clearanceChecklist,
          statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
        };
      }
    }

    // Tier 2 & 3 (7-34 or 35+ children): Place of instruction
    if (poiPrimary) {
      return {
        facilityType: 'ECD',
        status: 'PERMITTED_PRIMARY',
        zoningCode: rules.code,
        zoningName: rules.name,
        applicableUseCategory: 'Place of instruction',
        ecdScaleTier,
        requiredApplication: 'None (Primary Right)',
        policyReference: poiPrimary.sectionReference || 'CoCT DMS 2015 Schedule 3',
        summary: `Place of instruction is a Primary Right under ${rules.code} (${rules.name}) for ${safeChildren} children (${ecdScaleTier === 'LARGE_PLACE_OF_INSTRUCTION_35_PLUS' ? 'large-scale 35+ tier' : 'small-scale 7-34 tier'}). Subject to building plans, Item 137 stop-and-drop parking, City Health, and SANS 10400-T fire clearance.`,
        conditions: [
          'Comply with Children\'s Act 38 of 2005 indoor (1.5 m²/child) and outdoor (2.0 m²/child) norms',
          'Obtain City Health clearance and SANS 10400-T fire-safety certificate',
          ...(ecdScaleTier === 'LARGE_PLACE_OF_INSTRUCTION_35_PLUS'
            ? ['Submit Site Development Plan (SDP) and traffic drop-off circulation layout for 35+ learners']
            : []),
          parking.rationale,
        ],
        spaceNorms,
        parking,
        fireStation: input.nearestFireStation ?? null,
        fireClearanceCitation,
        healthClearanceCitation,
        clearanceChecklist,
        statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
      };
    }

    if (poiConsent) {
      const isLargeScale = ecdScaleTier === 'LARGE_PLACE_OF_INSTRUCTION_35_PLUS';
      return {
        facilityType: 'ECD',
        status: isLargeScale ? 'LARGE_SCALE_CONSENT_REQUIRED' : 'CONSENT_USE_REQUIRED',
        zoningCode: rules.code,
        zoningName: rules.name,
        applicableUseCategory: 'Place of instruction',
        ecdScaleTier,
        requiredApplication: isLargeScale
          ? 'Section 42(i) Consent Use (Large-Scale 35+ Tier) + Site Development Plan'
          : 'Section 42(i) Consent Use (Small-Scale 7-34 Children Tier)',
        policyReference: poiConsent.sectionReference || 'CoCT MPBL Section 42(i)',
        summary: isLargeScale
          ? `${safeChildren} children falls in the Large-Scale Place of instruction tier (35+ children) on ${rules.code} (${rules.name}). Requires Section 42(i) Consent Use with a Site Development Plan, acoustic/traffic impact assessment, and public participation.`
          : `${safeChildren} children exceeds the 6-child Home child care cap and falls in the Small-Scale Place of instruction tier (7 to 34 children) on ${rules.code} (${rules.name}). Requires a Section 42(i) Consent Use application.`,
        conditions: [
          ...(poiConsent.conditions ?? []),
          parking.rationale,
        ],
        spaceNorms,
        parking,
        fireStation: input.nearestFireStation ?? null,
        fireClearanceCitation,
        healthClearanceCitation,
        clearanceChecklist,
        statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
      };
    }

    return {
      facilityType: 'ECD',
      status: 'REZONING_REQUIRED',
      zoningCode: rules.code,
      zoningName: rules.name,
      applicableUseCategory: 'Place of instruction',
      ecdScaleTier,
      requiredApplication: 'Section 42(a) Rezoning Application',
      policyReference: 'CoCT MPBL Section 42(a)',
      summary: `Place of instruction is neither a primary nor consent use under ${rules.code} (${rules.name}). A formal Section 42(a) Rezoning application is required to operate an ECD centre here.`,
      conditions: [
        'Consider Community (CO1/CO2), General Business (GB1-GB7), Mixed Use (MU1-MU3), or Residential consent zones instead.',
        parking.rationale,
      ],
      spaceNorms,
      parking,
      fireStation: input.nearestFireStation ?? null,
      fireClearanceCitation,
      healthClearanceCitation,
      clearanceChecklist,
      statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
    };
  }

  // CLINIC / MEDICAL CONSULTING ROOMS EVALUATION
  const requestedClinicUse: ClinicSubUse = input.clinicSubUse ?? 'Clinic';
  const clinicPrimary = findUse(rules.primaryUses, 'Clinic');
  const roomsPrimary = findUse(rules.primaryUses, 'Medical consulting rooms');
  const clinicConsent = findUse(rules.consentUses, 'Clinic');
  const roomsConsent = findUse(rules.consentUses, 'Medical consulting rooms');

  const preferredPrimary =
    requestedClinicUse === 'Medical consulting rooms'
      ? (roomsPrimary ?? clinicPrimary)
      : (clinicPrimary ?? roomsPrimary);
  const preferredConsent =
    requestedClinicUse === 'Medical consulting rooms'
      ? (roomsConsent ?? clinicConsent)
      : (clinicConsent ?? roomsConsent);

  const parkingCategory =
    requestedClinicUse === 'Medical consulting rooms'
      ? 'MEDICAL_CONSULTING_ROOMS'
      : 'CLINIC';
  const parking = DevelopmentRightsService.calculateSocialFacilityParking({
    useCategory: parkingCategory,
    parkingZone,
    consultingRooms: safeConsultingRooms,
  });

  if (preferredPrimary) {
    const resolvedUse: SocialFacilityApplicableUse =
      preferredPrimary.useName.toLowerCase() === 'medical consulting rooms'
        ? 'Medical consulting rooms'
        : 'Clinic';
    return {
      facilityType: 'CLINIC',
      status: 'PERMITTED_PRIMARY',
      zoningCode: rules.code,
      zoningName: rules.name,
      applicableUseCategory: resolvedUse,
      ecdScaleTier: 'NOT_APPLICABLE',
      requiredApplication: 'None (Primary Right)',
      policyReference: preferredPrimary.sectionReference || 'CoCT DMS 2015 Schedule 3',
      summary: `${resolvedUse} is a Primary Right under ${rules.code} (${rules.name}). A facility with ${safeConsultingRooms} consulting room${safeConsultingRooms === 1 ? '' : 's'} is permitted as of right subject to DMS Item 137 parking (${parking.totalBaysRequired} bays), City Health, and SANS 10400-T fire clearance.`,
      conditions: [
        'Comply with building plan approval, City Health environmental health norms, and SANS 10400-T fire-safety clearance',
        'Verify restrictive title deed conditions and overlay zones',
        parking.rationale,
      ],
      spaceNorms: null,
      parking,
      fireStation: input.nearestFireStation ?? null,
      fireClearanceCitation,
      healthClearanceCitation,
      clearanceChecklist,
      statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
    };
  }

  if (preferredConsent) {
    const resolvedUse: SocialFacilityApplicableUse =
      preferredConsent.useName.toLowerCase() === 'medical consulting rooms'
        ? 'Medical consulting rooms'
        : 'Clinic';
    return {
      facilityType: 'CLINIC',
      status: 'CONSENT_USE_REQUIRED',
      zoningCode: rules.code,
      zoningName: rules.name,
      applicableUseCategory: resolvedUse,
      ecdScaleTier: 'NOT_APPLICABLE',
      requiredApplication: 'Section 42(i) Consent Use',
      policyReference: preferredConsent.sectionReference || 'CoCT MPBL Section 42(i)',
      summary: `${resolvedUse} requires a Section 42(i) Consent Use application under ${rules.code} (${rules.name}). DMS Item 137 requires ${parking.totalBaysRequired} off-street parking bay${parking.totalBaysRequired === 1 ? '' : 's'} for ${safeConsultingRooms} consulting room${safeConsultingRooms === 1 ? '' : 's'} in ${parkingZone} area.`,
      conditions: [
        'Obtain Section 42(i) Consent Use approval prior to operating',
        'Obtain City Health clearance and SANS 10400-T fire-safety certificate',
        parking.rationale,
      ],
      spaceNorms: null,
      parking,
      fireStation: input.nearestFireStation ?? null,
      fireClearanceCitation,
      healthClearanceCitation,
      clearanceChecklist,
      statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
    };
  }

  return {
    facilityType: 'CLINIC',
    status: 'REZONING_REQUIRED',
    zoningCode: rules.code,
    zoningName: rules.name,
    applicableUseCategory: requestedClinicUse,
    ecdScaleTier: 'NOT_APPLICABLE',
    requiredApplication: 'Section 42(a) Rezoning Application',
    policyReference: 'CoCT MPBL Section 42(a)',
    summary: `${requestedClinicUse} is not permitted as of right or consent under ${rules.code} (${rules.name}). A formal Section 42(a) Rezoning application is required, or target CO1, CO2, LB1/LB2, GB1-GB7, or MU1-MU3 parcels.`,
    conditions: [
      'Target Community (CO1/CO2), Local Business (LB1/LB2), General Business (GB1-GB7), or Mixed Use (MU1-MU3) zones for streamlined primary rights.',
      parking.rationale,
    ],
    spaceNorms: null,
    parking,
    fireStation: input.nearestFireStation ?? null,
    fireClearanceCitation,
    healthClearanceCitation,
    clearanceChecklist,
    statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
  };
}
