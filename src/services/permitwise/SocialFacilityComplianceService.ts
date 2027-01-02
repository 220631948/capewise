/**
 * ============================================================
 * FILE: src/services/permitwise/SocialFacilityComplianceService.ts
 * PURPOSE:
 *   Unified deterministic City of Cape Town Development Management Scheme
 *   (DMS 2015) and Children's Act 38 of 2005 compliance evaluator for Early
 *   Childhood Development (ECD) centres and primary healthcare clinics /
 *   medical consulting rooms.
 *
 * RESPONSIBILITIES:
 *   - Route statutory land-use verdict resolution through ConsentPrerequisiteService
 *     so all social-facility views share one deterministic verdict engine
 *   - Surface advisory operational review notices (traffic, health, SDP) for
 *     large-scale primary-right facilities without fabricating Section 42(b) departures
 *   - Fail closed to ZONING_UNAVAILABLE with null space norms and null parking
 *     when zoning is absent or unrecognized
 *   - Delegate Children's Act 38 of 2005 indoor (1.5 m2/child) and fenced outdoor
 *     play space (2.0 m2/child) math to calculateSocialFacilityCapacity() with
 *     explicit floor-basis, net-usable ratios, and off-street parking deduction
 *   - Delegate DMS Item 137 parking and stop-and-drop bay calculations to
 *     DevelopmentRightsService.calculateSocialFacilityParking()
 *   - Build SANS 10400-T fire-safety, CoCT Community Fire Safety By-law, and
 *     City Health clearance checklists backed by statutoryCitationRegistry
 *   - Attach mandatory statutory disclaimer to every evaluation output
 *
 * ARCHITECTURE ROLE:
 *   Canonical domain orchestrator consumed by SocialUseCapacityScreenerCard,
 *   SocialFacilityWorkbenchTab, SocialFacilitySitingWorkbench,
 *   buildSocialFacilityDossierPdf, and parity unit tests.
 *
 * KEY ELEMENTS:
 *   - evaluateSocialFacilityCompliance()
 *   - SocialFacilityComplianceInput, SocialFacilityComplianceEvaluation
 *   - SocialFacilitySpaceNorms, SocialFacilityClearanceItem
 *   - SOCIAL_FACILITY_STATUTORY_DISCLAIMER
 *
 * DEPENDENCIES:
 *   - ./ConsentPrerequisiteService (ConsentPrerequisiteService)
 *   - ./statutoryCitationRegistry (STATUTORY_CITATION_REGISTRY)
 *   - ../ZoningEnvelopeMassingService (calculateSocialFacilityCapacity)
 *   - ../planning/DevelopmentRightsService (DevelopmentRightsService, SocialFacilityParkingSchedule)
 *
 * DATA FLOW:
 *   Input:
 *     SocialFacilityComplianceInput (zoningCode, facilityType, parcelAreaM2,
 *     childCount/floorBasis OR consultingRooms, parkingZone, optional overrides)
 *   Output:
 *     Deterministic SocialFacilityComplianceEvaluation with zoning pathway,
 *     advisory review notices, Children's Act space norms, Item 137 parking,
 *     clearance checklist, and statutory disclaimer
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Unified statutory verdict resolution via ConsentPrerequisiteService,
 *     space-norm capacity via calculateSocialFacilityCapacity (with floorBasis,
 *     net-usable ratio, and parking deduction), and canonical DMS Item 137 parking.
 *   - 2026-12-31: Created for CapeWise ECD & Primary Clinic Siting Workbench.
 *
 * AI AGENT NOTES:
 *   - Never fabricate a default zone (e.g. SR1) when zoningCode is empty or unrecognized.
 *   - Never reference un-allowlisted MPBL sections; cite DMS Items and registered citations.
 *   - Never include internal governance markers in user-facing strings.
 * ============================================================
 */

import type { MultiPolygon, Polygon } from 'geojson';
import {
  ConsentPrerequisiteService,
  type ConsentPrerequisiteResult,
  type PrerequisiteVerdict,
} from './ConsentPrerequisiteService';
import { STATUTORY_CITATION_REGISTRY } from './statutoryCitationRegistry';
import {
  calculateSocialFacilityCapacity,
  type SocialFacilityFloorBasis,
} from '../ZoningEnvelopeMassingService';
import {
  DevelopmentRightsService,
  type SocialFacilityParkingSchedule,
} from '../planning/DevelopmentRightsService';

export type SocialFacilityType = 'ecd' | 'clinic' | 'medical_consulting_rooms';
export type SocialFacilityParkingZone = 'Standard' | 'PT1' | 'PT2';

export type SocialFacilityComplianceStatus =
  | 'ZONING_UNAVAILABLE'
  | 'PERMITTED_PRIMARY'
  | 'PERMITTED_ADDITIONAL'
  | 'CONSENT_USE_REQUIRED'
  | 'DEPARTURE_REQUIRED'
  | 'REZONING_REQUIRED'
  | 'PROHIBITED';

export type SocialFacilityApplicableUse =
  | 'Home child care'
  | 'Place of instruction'
  | 'Clinic'
  | 'Medical consulting rooms'
  | 'None';

export type EcdScaleTier =
  | 'HOME_CHILD_CARE_LE_6'
  | 'SMALL_ECD_7_TO_34'
  | 'LARGE_ECD_35_PLUS';

export const CHILDRENS_ACT_INDOOR_SQM_PER_CHILD = 1.5;
export const CHILDRENS_ACT_OUTDOOR_SQM_PER_CHILD = 2.0;
export const ECD_HOME_CHILD_CARE_MAX = 6;
export const ECD_SMALL_CONSENT_MAX = 34;

export const SOCIAL_FACILITY_STATUTORY_DISCLAIMER =
  'Indicative planning intelligence derived from the City of Cape Town Development Management Scheme (DMS 2015 Schedule 3 and Item 137), the Children\'s Act 38 of 2005, SANS 10400-T, and the City of Cape Town Community Fire Safety By-law. These results are indicative only and do not constitute a formal municipal zoning certificate, City Health certificate, or fire-safety certificate. Verify title deed restrictions, overlay zones, and municipal approvals prior to operation.';

export interface SocialFacilityComplianceInput {
  zoningCode: string | null | undefined;
  facilityType: SocialFacilityType;
  parcelAreaM2: number | null | undefined;
  parkingZone?: SocialFacilityParkingZone;
  /** Target number of children (used when facilityType === 'ecd'). */
  childCount?: number;
  /** Floor-area basis for ECD indoor capacity: 'single_storey' (default conservative) or 'multi_storey' (permissible GFA). */
  floorBasis?: SocialFacilityFloorBasis;
  /** Optional fraction of gross indoor area usable for child play/classrooms (default 0.75). */
  netIndoorUsableRatio?: number;
  /** Optional fraction of net open yard usable for fenced outdoor play (default 1.0). */
  netOutdoorPlayRatio?: number;
  /** Optional parcel geometry validated against EPSG:4326 and Null-Island [0, 0] rejection. */
  geometry?: Polygon | MultiPolygon | null;
  /** Optional parcel SG26 / identifier passed through to ConsentPrerequisiteService. */
  sg26?: string;
  /** @deprecated Ignored by canonical learner-based DMS Item 137 Place of instruction parking; kept for backward compatibility. */
  classrooms?: number;
  /** @deprecated Ignored by canonical learner-based DMS Item 137 Place of instruction parking; kept for backward compatibility. */
  offices?: number;
  /** Optional explicit available net indoor play area in m2 (bypasses derived footprint/GFA * netIndoorUsableRatio). */
  availableIndoorSqmOverride?: number | null;
  /** Optional explicit available fenced outdoor play area in m2 (bypasses remaining open yard minus parking). */
  availableOutdoorSqmOverride?: number | null;
  /** Number of consulting rooms (used when facilityType === 'clinic' or 'medical_consulting_rooms'). */
  consultingRooms?: number;
}

export interface SocialFacilitySpaceNorms {
  indoorSqmPerChild: number;
  outdoorSqmPerChild: number;
  targetChildren: number;
  requiredIndoorSqm: number;
  requiredOutdoorSqm: number;
  availableIndoorSqm: number;
  availableOutdoorSqm: number;
  maxChildrenByIndoor: number;
  maxChildrenByOutdoor: number;
  maxCompliantChildren: number;
  indoorCompliant: boolean;
  outdoorCompliant: boolean;
  overallCompliant: boolean;
  limitingFactor: 'compliant' | 'indoor' | 'outdoor' | 'both';
  parcelAreaM2: number;
  floorBasis: SocialFacilityFloorBasis;
  grossIndoorBasisM2: number;
  statutoryBulkGfaM2: number;
  maxCoverageFootprintM2: number;
  openYardAreaM2: number;
  netIndoorUsableRatio: number;
  parkingBayCountDeducted: number;
  parkingDeductionM2: number;
  assumptionsSummary: string;
  warningMessage: string | null;
  sourceNote: string;
}

export interface SocialFacilityClearanceItem {
  id: string;
  title: string;
  authority: string;
  citation: string;
  requirement: string;
  mandatory: boolean;
}

export interface SocialFacilityComplianceEvaluation {
  status: SocialFacilityComplianceStatus;
  facilityType: SocialFacilityType;
  zoningCode: string;
  zoningName: string | null;
  applicableUseCategory: SocialFacilityApplicableUse;
  ecdScaleTier: EcdScaleTier | null;
  requiredApplication: string;
  policyReference: string;
  summary: string;
  conditions: string[];
  /** Advisory operational review notices (traffic, health, SDP) that do not escalate primary rights to Section 42(b) departures. */
  advisoryNotices: string[];
  /** Underlying ConsentPrerequisiteService verdict output shared across all screeners. */
  prerequisiteResult: ConsentPrerequisiteResult | null;
  spaceNorms: SocialFacilitySpaceNorms | null;
  parking: SocialFacilityParkingSchedule | null;
  clearanceChecklist: SocialFacilityClearanceItem[];
  statutoryDisclaimer: string;
}

const prerequisiteService = new ConsentPrerequisiteService();

function classifyEcdScaleTier(childCount: number): EcdScaleTier {
  if (childCount <= ECD_HOME_CHILD_CARE_MAX) return 'HOME_CHILD_CARE_LE_6';
  if (childCount <= ECD_SMALL_CONSENT_MAX) return 'SMALL_ECD_7_TO_34';
  return 'LARGE_ECD_35_PLUS';
}

function mapPrerequisiteVerdictToStatus(
  verdict: PrerequisiteVerdict | 'AMBIGUOUS'
): SocialFacilityComplianceStatus {
  switch (verdict) {
    case 'PRIMARY_RIGHT':
      return 'PERMITTED_PRIMARY';
    case 'ADDITIONAL_USE':
      return 'PERMITTED_ADDITIONAL';
    case 'CONSENT_REQUIRED':
      return 'CONSENT_USE_REQUIRED';
    case 'DEPARTURE_REQUIRED':
      return 'DEPARTURE_REQUIRED';
    case 'REZONING_REQUIRED':
      return 'REZONING_REQUIRED';
    default:
      return 'ZONING_UNAVAILABLE';
  }
}

function computeChildrensActSpaceNorms(
  zoningCode: string,
  parcelAreaM2: number | null | undefined,
  targetChildren: number,
  options: {
    floorBasis: SocialFacilityFloorBasis;
    requiredParkingBays: number;
    netIndoorUsableRatio?: number;
    netOutdoorPlayRatio?: number;
    indoorOverride?: number | null;
    outdoorOverride?: number | null;
    geometry?: Polygon | MultiPolygon | null;
  }
): SocialFacilitySpaceNorms | null {
  if (typeof parcelAreaM2 !== 'number' || !Number.isFinite(parcelAreaM2) || parcelAreaM2 <= 0) {
    return null;
  }

  const cap = calculateSocialFacilityCapacity({
    zoningCode,
    parcelAreaM2,
    requestedChildren: targetChildren,
    floorBasis: options.floorBasis,
    requiredParkingBays: options.requiredParkingBays,
    netIndoorUsableRatio: options.netIndoorUsableRatio,
    netOutdoorPlayRatio: options.netOutdoorPlayRatio,
    availableIndoorSqmOverride: options.indoorOverride,
    availableOutdoorSqmOverride: options.outdoorOverride,
    geometry: options.geometry,
  });

  const requiredIndoorSqm = Number((targetChildren * CHILDRENS_ACT_INDOOR_SQM_PER_CHILD).toFixed(1));
  const requiredOutdoorSqm = Number((targetChildren * CHILDRENS_ACT_OUTDOOR_SQM_PER_CHILD).toFixed(1));
  const indoorCompliant = cap.usableIndoorAreaM2 >= requiredIndoorSqm;
  const outdoorCompliant = cap.usableOutdoorPlayAreaM2 >= requiredOutdoorSqm;
  const overallCompliant = indoorCompliant && outdoorCompliant;

  let limitingFactor: SocialFacilitySpaceNorms['limitingFactor'] = 'compliant';
  if (!indoorCompliant && !outdoorCompliant) {
    limitingFactor = 'both';
  } else if (!indoorCompliant) {
    limitingFactor = 'indoor';
  } else if (!outdoorCompliant) {
    limitingFactor = 'outdoor';
  }

  return {
    indoorSqmPerChild: cap.indoorSqmPerChild,
    outdoorSqmPerChild: cap.outdoorSqmPerChild,
    targetChildren,
    requiredIndoorSqm,
    requiredOutdoorSqm,
    availableIndoorSqm: cap.usableIndoorAreaM2,
    availableOutdoorSqm: cap.usableOutdoorPlayAreaM2,
    maxChildrenByIndoor: cap.maxIndoorChildren,
    maxChildrenByOutdoor: cap.maxOutdoorChildren,
    maxCompliantChildren: cap.maxRecommendedChildren,
    indoorCompliant,
    outdoorCompliant,
    overallCompliant,
    limitingFactor,
    parcelAreaM2: cap.parcelAreaM2,
    floorBasis: cap.floorBasis,
    grossIndoorBasisM2: cap.grossIndoorBasisM2,
    statutoryBulkGfaM2: cap.permissibleGfaM2,
    maxCoverageFootprintM2: cap.permissibleFootprintM2,
    openYardAreaM2: cap.openYardAreaM2,
    netIndoorUsableRatio: cap.netIndoorUsableRatio,
    parkingBayCountDeducted: cap.parkingBayCountDeducted,
    parkingDeductionM2: cap.parkingDeductionM2,
    assumptionsSummary: cap.assumptionsSummary,
    warningMessage: cap.warningMessage,
    sourceNote:
      'Children\'s Act 38 of 2005 Partial Care Norms (1.5 m2 indoor & 2.0 m2 fenced outdoor per child) evaluated via unified calculateSocialFacilityCapacity() with documented net-usable and off-street parking deductions.',
  };
}

function buildClearanceChecklist(
  facilityType: SocialFacilityType,
  ecdScaleTier: EcdScaleTier | null,
): SocialFacilityClearanceItem[] {
  const fireCitation = STATUTORY_CITATION_REGISTRY.SANS_10400_T_FIRE_SAFETY;
  const childrensCitation = STATUTORY_CITATION_REGISTRY.CHILDRENS_ACT_PARTIAL_CARE;
  const parkingCitation = STATUTORY_CITATION_REGISTRY.DMS_ITEM_137_PARKING;

  const items: SocialFacilityClearanceItem[] = [
    {
      id: 'fire-safety',
      title: fireCitation.checklistLabel,
      authority: 'City of Cape Town Fire & Rescue Services',
      citation: fireCitation.fullCitation,
      requirement:
        facilityType === 'ecd'
          ? 'Obtain SANS 10400-T occupancy compliance, escape-route verification, fire extinguisher maintenance, and municipal Fire Safety Clearance under the CoCT Community Fire Safety By-law.'
          : 'Obtain SANS 10400-T institutional/healthcare fire protection verification, emergency egress signage, and CoCT Community Fire Safety By-law clearance.',
      mandatory: true,
    },
    {
      id: 'city-health',
      title:
        facilityType === 'ecd'
          ? childrensCitation.checklistLabel
          : 'City Health Environmental Health & Clinical Waste Clearance',
      authority: 'City of Cape Town City Health Directorate',
      citation:
        facilityType === 'ecd'
          ? childrensCitation.fullCitation
          : 'City of Cape Town Environmental Health By-law & Health Care Risk Waste Regulations',
      requirement:
        facilityType === 'ecd'
          ? 'Verify 1.5 m2 indoor floor space and 2.0 m2 fenced outdoor play space per child, ablution ratios, kitchen hygiene, and City Health Certificate of Acceptability.'
          : 'Confirm clinical waste storage and disposal contracts, infection control layout, sanitation facilities, and City Health environmental clearance.',
      mandatory: true,
    },
    {
      id: 'item-137-parking',
      title: parkingCitation.checklistLabel,
      authority: 'City of Cape Town Transport Planning & Development Management',
      citation: parkingCitation.fullCitation,
      requirement:
        facilityType === 'ecd'
          ? 'Provide DMS Item 137 stop-and-drop bays (1 bay per 20 learners) plus staff/classroom bays appropriate to the parcel PT zone.'
          : 'Provide DMS Item 137 off-street practitioner and patient parking (2.5 to 5 bays per consulting room by PT zone).',
      mandatory: true,
    },
  ];

  if (facilityType === 'ecd' && ecdScaleTier !== 'HOME_CHILD_CARE_LE_6') {
    items.push({
      id: 'dsd-partial-care',
      title: 'Provincial Partial Care & ECD Programme Registration',
      authority: 'Western Cape Department of Social Development / Basic Education',
      citation: 'Children\'s Act 38 of 2005 (Partial Care Registration)',
      requirement:
        ecdScaleTier === 'LARGE_ECD_35_PLUS'
          ? 'Mandatory partial care registration for 35+ children supported by municipal zoning approval, City Health certificate, fire clearance, and traffic/drop-off management plan.'
          : 'Mandatory partial care registration for 7-34 children supported by municipal zoning consent, City Health certificate, and fire clearance.',
      mandatory: true,
    });
  }

  return items;
}

/**
 * Deterministically evaluates CoCT DMS 2015 land-use compliance, Children's Act
 * 38 of 2005 space norms, DMS Item 137 parking, and SANS 10400-T / City Health
 * clearances for ECD centres and primary clinics / medical consulting rooms.
 * Routes statutory verdict resolution through ConsentPrerequisiteService and
 * fails closed to ZONING_UNAVAILABLE when zoning is absent or unrecognized.
 */
export function evaluateSocialFacilityCompliance(
  input: SocialFacilityComplianceInput,
): SocialFacilityComplianceEvaluation {
  const normalizedCode =
    typeof input.zoningCode === 'string' ? input.zoningCode.trim().toUpperCase() : '';
  const parkingZone: SocialFacilityParkingZone = input.parkingZone ?? 'Standard';
  const floorBasis: SocialFacilityFloorBasis =
    input.floorBasis === 'multi_storey' ? 'multi_storey' : 'single_storey';
  const safeChildren =
    typeof input.childCount === 'number' && Number.isFinite(input.childCount)
      ? Math.max(0, Math.floor(input.childCount))
      : 15;
  const safeConsultingRooms =
    typeof input.consultingRooms === 'number' && Number.isFinite(input.consultingRooms)
      ? Math.max(0, Math.floor(input.consultingRooms))
      : 3;

  const ecdScaleTier: EcdScaleTier | null =
    input.facilityType === 'ecd' ? classifyEcdScaleTier(safeChildren) : null;
  const checklist = buildClearanceChecklist(input.facilityType, ecdScaleTier);

  if (!normalizedCode) {
    return {
      status: 'ZONING_UNAVAILABLE',
      facilityType: input.facilityType,
      zoningCode: 'ZONING_UNAVAILABLE',
      zoningName: null,
      applicableUseCategory: 'None',
      ecdScaleTier,
      requiredApplication: 'Unavailable — confirm parcel base zoning first',
      policyReference: 'CoCT DMS 2015 Schedule 3',
      summary:
        'Parcel base zoning is absent. Confirm a verified CoCT DMS 2015 zoning designation before assessing ECD or primary clinic rights, space norms, or Item 137 parking.',
      conditions: [],
      advisoryNotices: [],
      prerequisiteResult: null,
      spaceNorms: null,
      parking: null,
      clearanceChecklist: checklist,
      statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
    };
  }

  const sg26 = input.sg26?.trim() || 'C0160000000000000000000000';
  const requestedCanonicalUse =
    input.facilityType === 'ecd'
      ? 'Place of instruction'
      : input.facilityType === 'medical_consulting_rooms'
        ? 'Medical consulting rooms'
        : 'Clinic';

  const prereq = prerequisiteService.evaluatePrerequisites({
    sg26,
    zoningCode: normalizedCode,
    canonicalUse: requestedCanonicalUse,
    scale:
      input.facilityType === 'ecd'
        ? { children: safeChildren }
        : { consulting_rooms: safeConsultingRooms },
  });

  if (prereq.status === 'INSUFFICIENT_EVIDENCE' || !prereq.coverage.zoneCovered) {
    return {
      status: 'ZONING_UNAVAILABLE',
      facilityType: input.facilityType,
      zoningCode: 'ZONING_UNAVAILABLE',
      zoningName: null,
      applicableUseCategory: 'None',
      ecdScaleTier,
      requiredApplication: 'Unavailable — unrecognized base zoning code',
      policyReference: 'CoCT DMS 2015 Schedule 3',
      summary: `Zoning code "${normalizedCode}" is not recognized in the verified CoCT DMS 2015 schedule. No permitted rights or parking bays are assumed.`,
      conditions: [],
      advisoryNotices: [],
      prerequisiteResult: prereq,
      spaceNorms: null,
      parking: null,
      clearanceChecklist: checklist,
      statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
    };
  }

  const status = mapPrerequisiteVerdictToStatus(prereq.primaryVerdict);
  const primaryPathway = prereq.pathways[0] ?? null;
  const policyReference =
    primaryPathway?.schemeReference.citation || 'CoCT DMS 2015 Schedule 3';
  const advisoryNotices = [...(prereq.advisoryNotices ?? [])];
  const hasScaleDeparture =
    prereq.conditionAssessment === 'EXCEEDED' ||
    prereq.pathways.some((p) => p.verdict === 'DEPARTURE_REQUIRED');
  const zoneLabel = `${prereq.zoning.code} (${prereq.zoning.name})`;

  // -------------------------------------------------------------------------
  // A. ECD / CRÈCHE PATHWAY
  // -------------------------------------------------------------------------
  if (input.facilityType === 'ecd') {
    const resolvedUse: SocialFacilityApplicableUse =
      prereq.concept.resolvedStatutoryUse === 'Home child care'
        ? 'Home child care'
        : 'Place of instruction';

    const parking = DevelopmentRightsService.calculateSocialFacilityParking({
      useCategory:
        resolvedUse === 'Home child care' ? 'HOME_CHILD_CARE' : 'PLACE_OF_INSTRUCTION',
      parkingZone,
      learners: safeChildren,
    });

    const spaceNorms = computeChildrensActSpaceNorms(
      prereq.zoning.code,
      input.parcelAreaM2,
      safeChildren,
      {
        floorBasis,
        requiredParkingBays: parking.totalBaysRequired,
        netIndoorUsableRatio: input.netIndoorUsableRatio,
        netOutdoorPlayRatio: input.netOutdoorPlayRatio,
        indoorOverride: input.availableIndoorSqmOverride,
        outdoorOverride: input.availableOutdoorSqmOverride,
        geometry: input.geometry,
      },
    );

    if (status === 'PERMITTED_PRIMARY') {
      const tierText =
        ecdScaleTier === 'LARGE_ECD_35_PLUS'
          ? 'large ECD tier, 35+ children'
          : ecdScaleTier === 'SMALL_ECD_7_TO_34'
            ? 'small ECD tier, 7-34 children'
            : 'small ECD tier, <=6 children';
      const advisorySuffix =
        advisoryNotices.length > 0
          ? ' Advisory traffic, stop-and-drop, City Health, and site development plan review applies at this scale.'
          : '';
      return {
        status,
        facilityType: 'ecd',
        zoningCode: prereq.zoning.code,
        zoningName: prereq.zoning.name,
        applicableUseCategory: resolvedUse,
        ecdScaleTier,
        requiredApplication: 'None (Primary Right)',
        policyReference,
        summary: `Place of instruction is a Primary Right under ${zoneLabel} for ${safeChildren} children (${tierText}). Subject to building plan, Children's Act space norms, Item 137 stop-and-drop parking, and SANS 10400-T fire clearance.${advisorySuffix}`,
        conditions: [
          'Meet Children\'s Act 38 of 2005 indoor (1.5 m2/child) and fenced outdoor (2.0 m2/child) space norms',
          'Obtain City Health clearance, SANS 10400-T fire clearance, and provincial Partial Care registration',
          ...advisoryNotices,
          parking.rationale,
        ],
        advisoryNotices,
        prerequisiteResult: prereq,
        spaceNorms,
        parking,
        clearanceChecklist: checklist,
        statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
      };
    }

    if (status === 'PERMITTED_ADDITIONAL') {
      return {
        status,
        facilityType: 'ecd',
        zoningCode: prereq.zoning.code,
        zoningName: prereq.zoning.name,
        applicableUseCategory: resolvedUse,
        ecdScaleTier,
        requiredApplication: 'None (Additional Use Right — DMS Item 25 / <= 6 children)',
        policyReference,
        summary: `${zoneLabel} permits Home child care for up to 6 children as an Additional Use Right without a consent-use application, subject to City-approved indoor/outdoor play space, fire safety, and no public nuisance.`,
        conditions: [
          ...(primaryPathway?.conditions && primaryPathway.conditions.length > 0
            ? primaryPathway.conditions
            : [
                'Maximum 6 children cared for at any time',
                'Must not cause public nuisance or adversely affect residential amenity',
              ]),
          'Provide City-approved indoor (1.5 m2/child) and fenced outdoor (2.0 m2/child) play space',
          parking.rationale,
        ],
        advisoryNotices,
        prerequisiteResult: prereq,
        spaceNorms,
        parking,
        clearanceChecklist: checklist,
        statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
      };
    }

    if (status === 'CONSENT_USE_REQUIRED') {
      const isLargeTier = ecdScaleTier === 'LARGE_ECD_35_PLUS';
      return {
        status,
        facilityType: 'ecd',
        zoningCode: prereq.zoning.code,
        zoningName: prereq.zoning.name,
        applicableUseCategory: resolvedUse,
        ecdScaleTier,
        requiredApplication: isLargeTier
          ? hasScaleDeparture
            ? 'Section 42(i) Consent Use + Scale Departure — Large-Scale ECD Tier (35+ children)'
            : 'Section 42(i) Consent Use — Large-Scale ECD Tier (35+ children)'
          : 'Section 42(i) Consent Use — Small-Scale ECD Tier (7-34 children)',
        policyReference,
        summary: isLargeTier
          ? `${safeChildren} children exceeds the 34-child small ECD consent tier on ${zoneLabel}. Large-scale Place of instruction (35+ children) requires a Section 42(i) Consent Use application${hasScaleDeparture ? ' with Section 42(b) scale departure review,' : ''} enhanced traffic, stop-and-drop, noise mitigation, and full SANS 10400-T fire-safety scrutiny.`
          : `${safeChildren} children exceeds the 6-child Home child care cap on ${zoneLabel}. A small-scale Place of instruction (7-34 children) requires a Section 42(i) Consent Use application alongside Children's Act space norms, City Health, and fire clearance.`,
        conditions: isLargeTier
          ? [
              'Submit Section 42(i) Consent Use application with Traffic Impact Statement / stop-and-drop circulation layout',
              'Demonstrate noise buffering and neighbour impact mitigation for 35+ children',
              'Meet Children\'s Act 38 of 2005 space norms (1.5 m2 indoor / 2.0 m2 outdoor per child) and full SANS 10400-T fire clearance',
              parking.rationale,
            ]
          : [
              'Submit Section 42(i) Consent Use application for Place of instruction (7-34 children)',
              'Meet Children\'s Act 38 of 2005 space norms (1.5 m2 indoor / 2.0 m2 outdoor per child)',
              'Obtain City Health Environmental Health Clearance and SANS 10400-T fire-safety clearance',
              parking.rationale,
            ],
        advisoryNotices,
        prerequisiteResult: prereq,
        spaceNorms,
        parking,
        clearanceChecklist: checklist,
        statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
      };
    }

    if (status === 'DEPARTURE_REQUIRED') {
      return {
        status,
        facilityType: 'ecd',
        zoningCode: prereq.zoning.code,
        zoningName: prereq.zoning.name,
        applicableUseCategory: resolvedUse,
        ecdScaleTier,
        requiredApplication: 'Section 42(b) Scale Departure Application',
        policyReference,
        summary: `${resolvedUse} for ${safeChildren} children exceeds the statutory scale ceiling on ${zoneLabel} and requires a Section 42(b) permanent departure application.`,
        conditions: [
          ...(prereq.pathways.map((p) => p.notes).filter((n): n is string => Boolean(n))),
          parking.rationale,
        ],
        advisoryNotices,
        prerequisiteResult: prereq,
        spaceNorms,
        parking,
        clearanceChecklist: checklist,
        statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
      };
    }

    return {
      status: 'REZONING_REQUIRED',
      facilityType: 'ecd',
      zoningCode: prereq.zoning.code,
      zoningName: prereq.zoning.name,
      applicableUseCategory: 'Place of instruction',
      ecdScaleTier,
      requiredApplication: 'Section 42(a) Rezoning Application',
      policyReference,
      summary: `Place of instruction is neither a primary nor a consent use under ${zoneLabel}. Operating an ECD centre here requires a formal Section 42(a) rezoning application.`,
      conditions: [
        'Base zone does not support Place of instruction as of right or by consent',
        parking.rationale,
      ],
      advisoryNotices,
      prerequisiteResult: prereq,
      spaceNorms,
      parking,
      clearanceChecklist: checklist,
      statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
    };
  }

  // -------------------------------------------------------------------------
  // B. PRIMARY CLINIC / MEDICAL CONSULTING ROOMS PATHWAY
  // -------------------------------------------------------------------------
  const targetUseName: 'Clinic' | 'Medical consulting rooms' =
    input.facilityType === 'medical_consulting_rooms' ? 'Medical consulting rooms' : 'Clinic';
  const parkingCategory =
    input.facilityType === 'medical_consulting_rooms' ? 'MEDICAL_CONSULTING_ROOMS' : 'CLINIC';

  const parking = DevelopmentRightsService.calculateSocialFacilityParking({
    useCategory: parkingCategory,
    parkingZone,
    consultingRooms: safeConsultingRooms,
  });

  if (status === 'PERMITTED_PRIMARY') {
    const advisorySuffix =
      advisoryNotices.length > 0
        ? ' Advisory traffic, City Health, and site development plan review applies at this scale.'
        : '';
    return {
      status,
      facilityType: input.facilityType,
      zoningCode: prereq.zoning.code,
      zoningName: prereq.zoning.name,
      applicableUseCategory: targetUseName,
      ecdScaleTier: null,
      requiredApplication: 'None (Primary Right)',
      policyReference,
      summary: `${targetUseName} is a Primary Right under ${zoneLabel}. A facility with ${safeConsultingRooms} consulting room${safeConsultingRooms === 1 ? '' : 's'} is permitted as of right subject to building plan approval, SANS 10400-T fire clearance, City Health compliance, and DMS Item 137 parking (${parking.totalBaysRequired} bay${parking.totalBaysRequired === 1 ? '' : 's'}).${advisorySuffix}`,
      conditions: [
        'Comply with SANS 10400-T fire protection and CoCT Community Fire Safety By-law occupancy clearance',
        'Maintain City Health environmental health and healthcare risk waste compliance',
        ...advisoryNotices,
        parking.rationale,
      ],
      advisoryNotices,
      prerequisiteResult: prereq,
      spaceNorms: null,
      parking,
      clearanceChecklist: checklist,
      statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
    };
  }

  if (status === 'PERMITTED_ADDITIONAL') {
    return {
      status,
      facilityType: input.facilityType,
      zoningCode: prereq.zoning.code,
      zoningName: prereq.zoning.name,
      applicableUseCategory: targetUseName,
      ecdScaleTier: null,
      requiredApplication: 'None (Additional Use Right)',
      policyReference,
      summary: `${targetUseName} is permitted as an Additional Use Right under ${zoneLabel} subject to DMS conditions and Item 137 parking (${parking.totalBaysRequired} bay${parking.totalBaysRequired === 1 ? '' : 's'}).`,
      conditions: [
        ...(primaryPathway?.conditions ?? []),
        parking.rationale,
      ],
      advisoryNotices,
      prerequisiteResult: prereq,
      spaceNorms: null,
      parking,
      clearanceChecklist: checklist,
      statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
    };
  }

  if (status === 'DEPARTURE_REQUIRED') {
    return {
      status,
      facilityType: input.facilityType,
      zoningCode: prereq.zoning.code,
      zoningName: prereq.zoning.name,
      applicableUseCategory: targetUseName,
      ecdScaleTier: null,
      requiredApplication: 'Section 42(b) Scale Departure Application',
      policyReference,
      summary: `${targetUseName} with ${safeConsultingRooms} consulting room${safeConsultingRooms === 1 ? '' : 's'} exceeds the statutory primary-right room ceiling under ${zoneLabel} and requires a Section 42(b) permanent departure application alongside DMS Item 137 parking (${parking.totalBaysRequired} bay${parking.totalBaysRequired === 1 ? '' : 's'}).`,
      conditions: [
        ...(prereq.pathways.map((p) => p.notes).filter((n): n is string => Boolean(n))),
        'Obtain SANS 10400-T fire-safety clearance and City Health environmental clearance',
        parking.rationale,
      ],
      advisoryNotices,
      prerequisiteResult: prereq,
      spaceNorms: null,
      parking,
      clearanceChecklist: checklist,
      statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
    };
  }

  if (status === 'CONSENT_USE_REQUIRED') {
    return {
      status,
      facilityType: input.facilityType,
      zoningCode: prereq.zoning.code,
      zoningName: prereq.zoning.name,
      applicableUseCategory: targetUseName,
      ecdScaleTier: null,
      requiredApplication: hasScaleDeparture
        ? 'Section 42(i) Consent Use + Scale Departure'
        : 'Section 42(i) Consent Use',
      policyReference,
      summary: `${targetUseName} requires a Section 42(i) Consent Use application${hasScaleDeparture ? ' with Section 42(b) scale departure review' : ''} under ${zoneLabel} for ${safeConsultingRooms} consulting room${safeConsultingRooms === 1 ? '' : 's'}, together with DMS Item 137 parking (${parking.totalBaysRequired} bay${parking.totalBaysRequired === 1 ? '' : 's'}) and SANS 10400-T fire clearance.`,
      conditions: [
        'Submit Section 42(i) Consent Use application with site development plan and parking layout',
        ...(hasScaleDeparture
          ? prereq.pathways
              .filter((p) => p.verdict === 'DEPARTURE_REQUIRED' && p.notes)
              .map((p) => p.notes as string)
          : []),
        'Obtain SANS 10400-T fire-safety clearance and City Health environmental clearance',
        parking.rationale,
      ],
      advisoryNotices,
      prerequisiteResult: prereq,
      spaceNorms: null,
      parking,
      clearanceChecklist: checklist,
      statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
    };
  }

  return {
    status: 'REZONING_REQUIRED',
    facilityType: input.facilityType,
    zoningCode: prereq.zoning.code,
    zoningName: prereq.zoning.name,
    applicableUseCategory: targetUseName,
    ecdScaleTier: null,
    requiredApplication: 'Section 42(a) Rezoning Application',
    policyReference,
    summary: `${targetUseName} is not permitted as a primary or consent use in ${zoneLabel}. Establishing a ${safeConsultingRooms}-room facility here requires a formal Section 42(a) rezoning application (or relocating to CO1/CO2, LB1/LB2, GB1-GB7, or MU1-MU3).`,
    conditions: [
      'Consider Community (CO1/CO2), Local/General Business (LB1-LB2, GB1-GB7), or Mixed Use (MU1-MU3) zones where primary rights apply',
      parking.rationale,
    ],
    advisoryNotices,
    prerequisiteResult: prereq,
    spaceNorms: null,
    parking,
    clearanceChecklist: checklist,
    statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
  };
}
