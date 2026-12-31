/**
 * ============================================================
 * FILE: src/services/permitwise/SocialFacilityComplianceService.ts
 * PURPOSE:
 *   Deterministic City of Cape Town Development Management Scheme (DMS 2015)
 *   and Children's Act 38 of 2005 compliance evaluator for Early Childhood
 *   Development (ECD) centres and primary healthcare clinics / medical
 *   consulting rooms.
 *
 * RESPONSIBILITIES:
 *   - Classify ECD child-count scale tiers (<=6 Home child care, 7-34 small
 *     Place of instruction, 35+ large Place of instruction) across all DMS 2015 zones
 *   - Classify primary Clinic and Medical consulting rooms uses across
 *     residential, business, mixed-use, and community zones
 *   - Fail closed to ZONING_UNAVAILABLE with null space norms and null parking
 *     when zoning is absent or unrecognized
 *   - Compute Children's Act 38 of 2005 deterministic indoor (1.5 m2/child) and
 *     fenced outdoor play space (2.0 m2/child) capacity over ZoningEnvelopeMassingService
 *     buildable footprint and bulk outputs
 *   - Delegate DMS Item 137 parking and stop-and-drop bay calculations to
 *     DevelopmentRightsService.calculateSocialFacilityParking()
 *   - Build SANS 10400-T fire-safety, CoCT Community Fire Safety By-law, and
 *     City Health clearance checklists backed by statutoryCitationRegistry
 *   - Attach mandatory statutory disclaimer to every evaluation output
 *
 * ARCHITECTURE ROLE:
 *   Pure domain service consumed by SocialFacilityWorkbenchTab,
 *   SocialFacilitySitingWorkbench, buildSocialFacilityDossierPdf, and unit tests.
 *
 * KEY ELEMENTS:
 *   - evaluateSocialFacilityCompliance()
 *   - SocialFacilityComplianceInput, SocialFacilityComplianceEvaluation
 *   - SocialFacilitySpaceNorms, SocialFacilityClearanceItem
 *   - SOCIAL_FACILITY_STATUTORY_DISCLAIMER
 *
 * DEPENDENCIES:
 *   - ./dms2015RulesMatrix (getDmsZoningRules)
 *   - ./statutoryCitationRegistry (STATUTORY_CITATION_REGISTRY)
 *   - ../ZoningEnvelopeMassingService (calculateStatutoryBulk)
 *   - ../planning/DevelopmentRightsService (DevelopmentRightsService, SocialFacilityParkingSchedule)
 *
 * DATA FLOW:
 *   Input:
 *     SocialFacilityComplianceInput (zoningCode, facilityType, parcelAreaM2,
 *     childCount/classrooms/offices OR consultingRooms, parkingZone, optional overrides)
 *   Output:
 *     Deterministic SocialFacilityComplianceEvaluation with zoning pathway,
 *     Children's Act space norms, Item 137 parking, clearance checklist, and disclaimer
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created for CapeWise ECD & Primary Clinic Siting Workbench.
 *
 * AI AGENT NOTES:
 *   - Never fabricate a default zone (e.g. SR1) when zoningCode is empty or unrecognized.
 *   - Never reference un-allowlisted MPBL sections; cite DMS Items and registered citations.
 *   - Never include internal governance markers in user-facing strings.
 * ============================================================
 */

import { getDmsZoningRules } from './dms2015RulesMatrix';
import { STATUTORY_CITATION_REGISTRY } from './statutoryCitationRegistry';
import { calculateStatutoryBulk } from '../ZoningEnvelopeMassingService';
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
  /** Number of classrooms (used for Place of instruction Item 137 parking). */
  classrooms?: number;
  /** Number of administrative offices (used for Place of instruction Item 137 parking). */
  offices?: number;
  /** Optional explicit available indoor floor area in m2 (defaults to ZoningEnvelopeMassingService GFA). */
  availableIndoorSqmOverride?: number | null;
  /** Optional explicit available fenced outdoor play area in m2 (defaults to remaining open site area). */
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
  statutoryBulkGfaM2: number;
  maxCoverageFootprintM2: number;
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
  spaceNorms: SocialFacilitySpaceNorms | null;
  parking: SocialFacilityParkingSchedule | null;
  clearanceChecklist: SocialFacilityClearanceItem[];
  statutoryDisclaimer: string;
}

function classifyEcdScaleTier(childCount: number): EcdScaleTier {
  if (childCount <= ECD_HOME_CHILD_CARE_MAX) return 'HOME_CHILD_CARE_LE_6';
  if (childCount <= ECD_SMALL_CONSENT_MAX) return 'SMALL_ECD_7_TO_34';
  return 'LARGE_ECD_35_PLUS';
}

function computeChildrensActSpaceNorms(
  zoningCode: string,
  parcelAreaM2: number | null | undefined,
  targetChildren: number,
  indoorOverride?: number | null,
  outdoorOverride?: number | null,
): SocialFacilitySpaceNorms | null {
  if (typeof parcelAreaM2 !== 'number' || !Number.isFinite(parcelAreaM2) || parcelAreaM2 <= 0) {
    return null;
  }

  const bulk = calculateStatutoryBulk({
    zoningCode,
    parcelAreaM2,
  });

  const derivedOutdoorSqm = Math.max(0, Number((parcelAreaM2 - bulk.maxCoverageFootprintM2).toFixed(1)));
  const availableIndoorSqm =
    typeof indoorOverride === 'number' && Number.isFinite(indoorOverride) && indoorOverride >= 0
      ? Number(indoorOverride.toFixed(1))
      : bulk.gfaM2;
  const availableOutdoorSqm =
    typeof outdoorOverride === 'number' && Number.isFinite(outdoorOverride) && outdoorOverride >= 0
      ? Number(outdoorOverride.toFixed(1))
      : derivedOutdoorSqm;

  const requiredIndoorSqm = Number((targetChildren * CHILDRENS_ACT_INDOOR_SQM_PER_CHILD).toFixed(1));
  const requiredOutdoorSqm = Number((targetChildren * CHILDRENS_ACT_OUTDOOR_SQM_PER_CHILD).toFixed(1));
  const maxChildrenByIndoor = Math.floor(availableIndoorSqm / CHILDRENS_ACT_INDOOR_SQM_PER_CHILD);
  const maxChildrenByOutdoor = Math.floor(availableOutdoorSqm / CHILDRENS_ACT_OUTDOOR_SQM_PER_CHILD);
  const maxCompliantChildren = Math.min(maxChildrenByIndoor, maxChildrenByOutdoor);

  const indoorCompliant = availableIndoorSqm >= requiredIndoorSqm;
  const outdoorCompliant = availableOutdoorSqm >= requiredOutdoorSqm;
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
    indoorSqmPerChild: CHILDRENS_ACT_INDOOR_SQM_PER_CHILD,
    outdoorSqmPerChild: CHILDRENS_ACT_OUTDOOR_SQM_PER_CHILD,
    targetChildren,
    requiredIndoorSqm,
    requiredOutdoorSqm,
    availableIndoorSqm,
    availableOutdoorSqm,
    maxChildrenByIndoor,
    maxChildrenByOutdoor,
    maxCompliantChildren,
    indoorCompliant,
    outdoorCompliant,
    overallCompliant,
    limitingFactor,
    parcelAreaM2: bulk.parcelAreaM2,
    statutoryBulkGfaM2: bulk.gfaM2,
    maxCoverageFootprintM2: bulk.maxCoverageFootprintM2,
    sourceNote:
      'Children\'s Act 38 of 2005 Partial Care Norms (1.5 m2 indoor & 2.0 m2 fenced outdoor per child) evaluated over CoCT DMS 2015 permissible bulk and open site footprint.',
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
          ? 'Provide DMS Item 137 stop-and-drop bays (1 bay per 20 learners) plus classroom and office bays appropriate to the parcel PT zone.'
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
 * Fails closed to ZONING_UNAVAILABLE when zoning is absent or unrecognized.
 */
export function evaluateSocialFacilityCompliance(
  input: SocialFacilityComplianceInput,
): SocialFacilityComplianceEvaluation {
  const normalizedCode =
    typeof input.zoningCode === 'string' ? input.zoningCode.trim().toUpperCase() : '';
  const parkingZone: SocialFacilityParkingZone = input.parkingZone ?? 'Standard';
  const safeChildren = Number.isFinite(input.childCount)
    ? Math.max(1, Math.floor(input.childCount ?? 15))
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
      spaceNorms: null,
      parking: null,
      clearanceChecklist: checklist,
      statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
    };
  }

  const rules = getDmsZoningRules(normalizedCode);
  if (rules.category === 'OTHER') {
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
      spaceNorms: null,
      parking: null,
      clearanceChecklist: checklist,
      statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
    };
  }

  const findUse = (list: typeof rules.primaryUses, name: string) =>
    list.find((u) => u.useName.toLowerCase() === name.toLowerCase());

  // -------------------------------------------------------------------------
  // A. ECD / CRÈCHE PATHWAY
  // -------------------------------------------------------------------------
  if (input.facilityType === 'ecd') {
    const spaceNorms = computeChildrensActSpaceNorms(
      rules.code,
      input.parcelAreaM2,
      safeChildren,
      input.availableIndoorSqmOverride,
      input.availableOutdoorSqmOverride,
    );

    const homeChildCareAdditional = findUse(rules.additionalUses, 'Home child care');
    const poiPrimary = findUse(rules.primaryUses, 'Place of instruction');
    const poiConsent = findUse(rules.consentUses, 'Place of instruction');

    // Tier 1: <= 6 children
    if (ecdScaleTier === 'HOME_CHILD_CARE_LE_6') {
      if (poiPrimary) {
        const parking = DevelopmentRightsService.calculateSocialFacilityParking({
          useCategory: 'PLACE_OF_INSTRUCTION',
          parkingZone,
          learners: safeChildren,
          classrooms: safeClassrooms,
          offices: safeOffices,
        });
        return {
          status: 'PERMITTED_PRIMARY',
          facilityType: 'ecd',
          zoningCode: rules.code,
          zoningName: rules.name,
          applicableUseCategory: 'Place of instruction',
          ecdScaleTier,
          requiredApplication: 'None (Primary Right)',
          policyReference: poiPrimary.sectionReference || 'CoCT DMS 2015 Schedule 3',
          summary: `Place of instruction is a Primary Right under ${rules.code} (${rules.name}). An ECD centre for ${safeChildren} children is permitted as of right subject to Children's Act space norms, City Health, and SANS 10400-T fire clearance.`,
          conditions: [
            'Comply with Children\'s Act 38 of 2005 indoor (1.5 m2/child) and fenced outdoor (2.0 m2/child) space norms',
            'Obtain City Health Environmental Health Clearance and SANS 10400-T fire-safety clearance',
            parking.rationale,
          ],
          spaceNorms,
          parking,
          clearanceChecklist: checklist,
          statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
        };
      }

      if (homeChildCareAdditional) {
        const parking = DevelopmentRightsService.calculateSocialFacilityParking({
          useCategory: 'HOME_CHILD_CARE',
          parkingZone,
          learners: safeChildren,
        });
        return {
          status: 'PERMITTED_ADDITIONAL',
          facilityType: 'ecd',
          zoningCode: rules.code,
          zoningName: rules.name,
          applicableUseCategory: 'Home child care',
          ecdScaleTier,
          requiredApplication: 'None (Additional Use Right — DMS Item 25 / <= 6 children)',
          policyReference: homeChildCareAdditional.sectionReference || 'CoCT MPBL Item 21(b)',
          summary: `${rules.code} (${rules.name}) permits Home child care for up to 6 children as an Additional Use Right without a consent-use application, subject to City-approved indoor/outdoor play space, fire safety, and no public nuisance.`,
          conditions: [
            ...(homeChildCareAdditional.conditions ?? [
              'Maximum 6 children cared for at any time',
              'Must not cause public nuisance or adversely affect residential amenity',
            ]),
            'Provide City-approved indoor (1.5 m2/child) and fenced outdoor (2.0 m2/child) play space',
            parking.rationale,
          ],
          spaceNorms,
          parking,
          clearanceChecklist: checklist,
          statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
        };
      }
    }

    // Tier 2 (7-34 children) and Tier 3 (35+ children) — or <= 6 children on zones without Home child care
    const parking = DevelopmentRightsService.calculateSocialFacilityParking({
      useCategory: 'PLACE_OF_INSTRUCTION',
      parkingZone,
      learners: safeChildren,
      classrooms: safeClassrooms,
      offices: safeOffices,
    });

    if (poiPrimary) {
      return {
        status: 'PERMITTED_PRIMARY',
        facilityType: 'ecd',
        zoningCode: rules.code,
        zoningName: rules.name,
        applicableUseCategory: 'Place of instruction',
        ecdScaleTier,
        requiredApplication: 'None (Primary Right)',
        policyReference: poiPrimary.sectionReference || 'CoCT DMS 2015 Schedule 3',
        summary: `Place of instruction is a Primary Right under ${rules.code} (${rules.name}) for ${safeChildren} children (${ecdScaleTier === 'LARGE_ECD_35_PLUS' ? 'large ECD tier, 35+ children' : 'small ECD tier, 7-34 children'}). Subject to building plan, Children's Act space norms, Item 137 stop-and-drop parking, and SANS 10400-T fire clearance.`,
        conditions: [
          'Meet Children\'s Act 38 of 2005 indoor (1.5 m2/child) and fenced outdoor (2.0 m2/child) space norms',
          'Obtain City Health clearance, SANS 10400-T fire clearance, and provincial Partial Care registration',
          parking.rationale,
        ],
        spaceNorms,
        parking,
        clearanceChecklist: checklist,
        statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
      };
    }

    if (poiConsent) {
      const isLargeTier = ecdScaleTier === 'LARGE_ECD_35_PLUS';
      return {
        status: 'CONSENT_USE_REQUIRED',
        facilityType: 'ecd',
        zoningCode: rules.code,
        zoningName: rules.name,
        applicableUseCategory: 'Place of instruction',
        ecdScaleTier,
        requiredApplication: isLargeTier
          ? 'Section 42(i) Consent Use — Large-Scale ECD Tier (35+ children)'
          : 'Section 42(i) Consent Use — Small-Scale ECD Tier (7-34 children)',
        policyReference: poiConsent.sectionReference || 'CoCT MPBL Item 21(c)',
        summary: isLargeTier
          ? `${safeChildren} children exceeds the 34-child small ECD consent tier on ${rules.code} (${rules.name}). Large-scale Place of instruction (35+ children) requires a Section 42(i) Consent Use application with enhanced traffic, stop-and-drop, noise mitigation, and full SANS 10400-T fire-safety scrutiny.`
          : `${safeChildren} children exceeds the 6-child Home child care cap on ${rules.code} (${rules.name}). A small-scale Place of instruction (7-34 children) requires a Section 42(i) Consent Use application alongside Children's Act space norms, City Health, and fire clearance.`,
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
        spaceNorms,
        parking,
        clearanceChecklist: checklist,
        statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
      };
    }

    return {
      status: 'REZONING_REQUIRED',
      facilityType: 'ecd',
      zoningCode: rules.code,
      zoningName: rules.name,
      applicableUseCategory: 'Place of instruction',
      ecdScaleTier,
      requiredApplication: 'Section 42(a) Rezoning Application',
      policyReference: 'CoCT DMS 2015 Schedule 3',
      summary: `Place of instruction is neither a primary nor a consent use under ${rules.code} (${rules.name}). Operating an ECD centre here requires a formal Section 42(a) rezoning application.`,
      conditions: [
        'Base zone does not support Place of instruction as of right or by consent',
        parking.rationale,
      ],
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

  const primaryMatch = findUse(rules.primaryUses, targetUseName);
  const additionalMatch = findUse(rules.additionalUses, targetUseName);
  const consentMatch = findUse(rules.consentUses, targetUseName);

  if (primaryMatch) {
    return {
      status: 'PERMITTED_PRIMARY',
      facilityType: input.facilityType,
      zoningCode: rules.code,
      zoningName: rules.name,
      applicableUseCategory: targetUseName,
      ecdScaleTier: null,
      requiredApplication: 'None (Primary Right)',
      policyReference: primaryMatch.sectionReference || 'CoCT DMS 2015 Schedule 3',
      summary: `${targetUseName} is a Primary Right under ${rules.code} (${rules.name}). A facility with ${safeConsultingRooms} consulting room${safeConsultingRooms === 1 ? '' : 's'} is permitted as of right subject to building plan approval, SANS 10400-T fire clearance, City Health compliance, and DMS Item 137 parking (${parking.totalBaysRequired} bay${parking.totalBaysRequired === 1 ? '' : 's'}).`,
      conditions: [
        'Comply with SANS 10400-T fire protection and CoCT Community Fire Safety By-law occupancy clearance',
        'Maintain City Health environmental health and healthcare risk waste compliance',
        parking.rationale,
      ],
      spaceNorms: null,
      parking,
      clearanceChecklist: checklist,
      statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
    };
  }

  if (additionalMatch) {
    return {
      status: 'PERMITTED_ADDITIONAL',
      facilityType: input.facilityType,
      zoningCode: rules.code,
      zoningName: rules.name,
      applicableUseCategory: targetUseName,
      ecdScaleTier: null,
      requiredApplication: 'None (Additional Use Right)',
      policyReference: additionalMatch.sectionReference || 'CoCT DMS 2015 Schedule 3',
      summary: `${targetUseName} is permitted as an Additional Use Right under ${rules.code} (${rules.name}) subject to DMS conditions and Item 137 parking (${parking.totalBaysRequired} bay${parking.totalBaysRequired === 1 ? '' : 's'}).`,
      conditions: [
        ...(additionalMatch.conditions ?? []),
        parking.rationale,
      ],
      spaceNorms: null,
      parking,
      clearanceChecklist: checklist,
      statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
    };
  }

  if (consentMatch) {
    return {
      status: 'CONSENT_USE_REQUIRED',
      facilityType: input.facilityType,
      zoningCode: rules.code,
      zoningName: rules.name,
      applicableUseCategory: targetUseName,
      ecdScaleTier: null,
      requiredApplication: consentMatch.applicationType || 'Section 42(i) Consent Use',
      policyReference: consentMatch.sectionReference || 'CoCT DMS 2015 Schedule 3',
      summary: `${targetUseName} requires a Section 42(i) Consent Use application under ${rules.code} (${rules.name}) for ${safeConsultingRooms} consulting room${safeConsultingRooms === 1 ? '' : 's'}, together with DMS Item 137 parking (${parking.totalBaysRequired} bay${parking.totalBaysRequired === 1 ? '' : 's'}) and SANS 10400-T fire clearance.`,
      conditions: [
        'Submit Section 42(i) Consent Use application with site development plan and parking layout',
        'Obtain SANS 10400-T fire-safety clearance and City Health environmental clearance',
        parking.rationale,
      ],
      spaceNorms: null,
      parking,
      clearanceChecklist: checklist,
      statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
    };
  }

  return {
    status: 'REZONING_REQUIRED',
    facilityType: input.facilityType,
    zoningCode: rules.code,
    zoningName: rules.name,
    applicableUseCategory: targetUseName,
    ecdScaleTier: null,
    requiredApplication: 'Section 42(a) Rezoning Application',
    policyReference: 'CoCT DMS 2015 Schedule 3',
    summary: `${targetUseName} is not permitted as a primary or consent use in ${rules.code} (${rules.name}). Establishing a ${safeConsultingRooms}-room facility here requires a formal Section 42(a) rezoning application (or relocating to CO1/CO2, LB1/LB2, GB1-GB7, or MU1-MU3).`,
    conditions: [
      'Consider Community (CO1/CO2), Local/General Business (LB1-LB2, GB1-GB7), or Mixed Use (MU1-MU3) zones where primary rights apply',
      parking.rationale,
    ],
    spaceNorms: null,
    parking,
    clearanceChecklist: checklist,
    statutoryDisclaimer: SOCIAL_FACILITY_STATUTORY_DISCLAIMER,
  };
}
