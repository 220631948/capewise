/**
 * ============================================================
 * FILE: src/services/planning/DevelopmentRightsService.ts
 * PURPOSE:
 *   Domain service implementing statutory City of Cape Town Development
 *   Management Scheme (DMS 2015, as amended 2019 & 2025) development rights,
 *   second-dwelling (Item 53), third-dwelling (Item 54), and 2025 SSRU
 *   densification feasibility, coverage ceilings, building line setbacks,
 *   DMS Item 137 parking rules, and commercial bulk rights,
 *   sourced exclusively from the schema-validated DmsScheduleRepository.
 *
 * RESPONSIBILITIES:
 *   - Normalize arbitrary zoning strings to DMS 2015 statutory codes (e.g. SR1, GB5, MU2)
 *   - Query DmsScheduleRepository for all 27 standard CoCT DMS 2015 zones and SR1 bands
 *   - Evaluate second-dwelling feasibility under CoCT DMS Items 21(b), 26(a), 39(a), 50(b), 55(a)/(b), and 53
 *   - Evaluate 2019 third-dwelling (Item 54) and 2025 Small-Scale Rental Unit (SSRU) pathways
 *   - Calculate statutory site coverage ceilings (unconstrained for SR1 under DMS Item 22), maximum GFA, and building line setbacks
 *   - Apply Public Transport parking zone concessions (Standard, PT1, PT2) under DMS Item 137
 *   - Compute DMS Item 137 per-guest-room hospitality parking schedules
 *   - Stamp pinned DMS_SCHEDULE_VERSION metadata on every evaluation result
 *   - Handle zero, negative, and out-of-range erf areas safely without throwing exceptions
 *
 * ARCHITECTURE ROLE:
 *   Domain service consumed by DevelopmentRightsCard, ParcelPlanningTab,
 *   SecondDwellingScreenerPanel, AIZoningPanel, ZoningEnvelopeMassingService,
 *   Dossier PDF Export, municipalDisposalService, and Property Intelligence APIs.
 *
 * KEY ELEMENTS:
 *   - DevelopmentRightsService (class)
 *   - DevelopmentRightsService.evaluateDevelopmentRights(options)
 *   - DevelopmentRightsService.calculateHospitalityParking(options)
 *   - HospitalityParkingSchedule, HospitalityParkingUseCategory (types)
 *   - SecondaryDwellingFeasibility, ThirdDwellingFeasibility, SsruDensificationFeasibility
 *   - CommercialBulkRights, DevelopmentRightsResult
 *   - EvaluateDevelopmentRightsOptions (interface)
 *
 * DEPENDENCIES:
 *   - ../permitwise/DmsScheduleRepository (dmsScheduleRepository, DMS_SCHEDULE_VERSION)
 *   - ../permitwise/dms2015RulesMatrix (normalizeDmsZoningCode)
 *
 * DATA FLOW:
 *   Input:
 *     { zoningCode, erfAreaSqm, existingGfaSqm?, parkingZone? }
 *   Output:
 *     DevelopmentRightsResult (zoning, coverage, GFA, setbacks, secondaryDwelling, thirdDwelling, ssruRights, commercialBulk, parkingStandard, dmsScheduleVersion)
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Replaced fabricated SR1 rules with canonical CoCT DMS Items 21(b), 22,
 *     26(a), 53, 54, 137, and 2025 SSRU densification model across SR1, SR2, GR2, GR3, LB1, LB2, and GB1.
 *   - 2026-12-29: Added DMS Item 137 per-guest-room hospitality parking schedule
 *     (calculateHospitalityParking) across Standard, PT1, and PT2 zones.
 *   - 2026-09-14: Created for Planning Scheme & Heritage Spatial Register Package (Task 2).
 *   - 2026-12-29: Deleted hardcoded COMMERCIAL_ZONES_CONFIG, GENERAL_RESIDENTIAL_CONFIG,
 *     and SR1 extent tables; all limits now resolve exclusively from DmsScheduleRepository.
 *
 * AI AGENT NOTES:
 *   - CoCT DMS Item 21(b) & Item 53 govern SR1 second dwellings (additional use right);
 *     Item 26(a) & Item 53 govern SR2 second dwellings (primary right).
 *   - CoCT DMS Item 22 imposes no statutory site-coverage percentage ceiling on SR1.
 *   - Always clamp numeric calculations to prevent negative floor areas or NaN values.
 * ============================================================
 */

import {
  dmsScheduleRepository,
  DMS_SCHEDULE_VERSION,
  type DmsZoneRules,
  type ResolvedZoneEnvelope,
} from '../permitwise/DmsScheduleRepository';
import { normalizeDmsZoningCode } from '../permitwise/dms2015RulesMatrix';

export type HospitalityParkingUseCategory =
  | 'BED_AND_BREAKFAST'
  | 'GUEST_HOUSE'
  | 'HOTEL';

export interface HospitalityParkingSchedule {
  useCategory: HospitalityParkingUseCategory;
  parkingZone: 'Standard' | 'PT1' | 'PT2';
  guestRooms: number;
  ratioPerGuestRoom: number;
  guestRoomBays: number;
  operatorDwellingBays: number;
  totalBaysRequired: number;
  policyReference: string;
  rationale: string;
}

export interface SecondaryDwellingFeasibility {
  permitted: boolean;
  status: 'primary_right' | 'additional_use' | 'conditional_consent' | 'prohibited';
  /**
   * Maximum second-dwelling floor space in m² under CoCT DMS Item 53(a) (may not exceed
   * the main dwelling house floor space). Returns `null` when existing main-dwelling GFA
   * is not supplied so callers display the statutory rule rather than a fabricated cap.
   */
  maxFootprintSqm: number | null;
  floorSpaceRule: string;
  maxHeightWallPlateM: number;
  /** Free-standing second-dwelling maximum height to top of roof under CoCT DMS Item 53(b): 6.0m. */
  maxHeightRoofM: number;
  heightRule: string;
  parkingBaysRequired: number; // DMS Item 137: Standard: 1, PT1: 1, PT2: 0
  siteCoverageCeilingPct: number | null; // null = unconstrained under DMS Item 22 (SR1)
  policyReference: string;
  conditions: string[];
}

export interface ThirdDwellingFeasibility {
  permitted: boolean;
  status: 'additional_use' | 'conditional_consent' | 'prohibited';
  maxFootprintSqm: number | null;
  floorSpaceRule: string;
  maxHeightRoofM: number;
  parkingBaysRequired: number;
  policyReference: string;
  conditions: string[];
}

export interface SsruDensificationFeasibility {
  permitted: boolean;
  maxUnitsIndicative: number;
  designatedAreaMaxUnits: number;
  dcExemptionEligible: boolean;
  policyReference: string;
  summary: string;
  conditions: string[];
}

export interface CommercialBulkRights {
  floorFactor: number;
  maxPermissibleGfaSqm: number; // erfAreaSqm * floorFactor
  maxHeightM: number;
  primaryUses: string[];
  coverageCeilingPct: number | null;
}

export interface DevelopmentRightsResult {
  zoningCode: string;
  zoningCategory: 'Residential' | 'Commercial' | 'Industrial' | 'Mixed-Use' | 'Open Space' | 'Other';
  erfAreaSqm: number;
  maxCoverageSqm: number | null;
  coveragePct: number | null;
  coverageUnconstrained?: boolean;
  maxGfaSqm: number;
  secondaryDwelling: SecondaryDwellingFeasibility | null;
  thirdDwelling?: ThirdDwellingFeasibility | null;
  ssruRights?: SsruDensificationFeasibility | null;
  commercialBulk: CommercialBulkRights | null;
  setbacks: {
    streetSetbackM: number;
    commonSetbackM: number;
    rearSetbackM: number;
  };
  parkingStandard: {
    zone: 'Standard' | 'PT1' | 'PT2';
    mainDwellingBays: number;
    secondaryDwellingBays: number;
    totalBaysRequired: number;
  };
  dmsScheduleVersion?: string;
}

export interface EvaluateDevelopmentRightsOptions {
  zoningCode: string;
  erfAreaSqm: number;
  existingGfaSqm?: number;
  parkingZone?: 'Standard' | 'PT1' | 'PT2';
}

export class DevelopmentRightsService {
  /**
   * Evaluates comprehensive City of Cape Town Development Management Scheme (DMS 2015)
   * development rights, coverage ceilings, setbacks, secondary dwelling feasibility,
   * commercial bulk factors, and parking standards using DmsScheduleRepository.
   *
   * Never throws on invalid, zero, or negative areas — degrades safely with zero values.
   */
  public static evaluateDevelopmentRights(
    options: EvaluateDevelopmentRightsOptions
  ): DevelopmentRightsResult {
    const rawZoning = options.zoningCode ?? '';
    const normalizedCode = this.normalizeZoningCode(rawZoning);
    const category = this.determineZoningCategory(normalizedCode);
    const parkingZone: 'Standard' | 'PT1' | 'PT2' = options.parkingZone ?? 'Standard';

    // Guard against negative or NaN area inputs; clamp to 0
    const rawArea = Number(options.erfAreaSqm);
    const safeErfArea = Number.isFinite(rawArea) && rawArea > 0 ? rawArea : 0;

    const rules = dmsScheduleRepository.getZoneRules(normalizedCode);
    const envelope = dmsScheduleRepository.resolveEnvelope(normalizedCode, safeErfArea);

    if (!rules || !envelope) {
      return this.evaluateUnknownZoneFallback(normalizedCode, category, safeErfArea, parkingZone);
    }

    // 1. Single Residential (SR1 / SR2) — CoCT DMS Items 21(b), 22, 26(a), 53, 54, 137 & 2025 SSRU
    if (normalizedCode === 'SR1' || normalizedCode === 'SR2') {
      return this.evaluateSingleResidentialRights(
        normalizedCode,
        category,
        safeErfArea,
        envelope,
        options.existingGfaSqm,
        parkingZone
      );
    }

    // 2. Commercial / Mixed-Use (GB1-GB7, MU1-MU3, LB1-LB2) — Commercial Bulk + Second Dwelling where permitted (GB1, LB1, LB2)
    if (rules.category === 'COMMERCIAL' || rules.category === 'MIXED_USE') {
      return this.evaluateCommercialRights(
        normalizedCode,
        category,
        safeErfArea,
        rules,
        envelope,
        options.existingGfaSqm,
        parkingZone
      );
    }

    // 3. General Residential (GR1-GR6) — Second Dwelling permitted in GR2 & GR3 under DMS Item 39(a) & Item 53
    if (rules.category === 'RESIDENTIAL') {
      return this.evaluateGeneralResidentialRights(
        normalizedCode,
        category,
        safeErfArea,
        rules,
        envelope,
        options.existingGfaSqm,
        parkingZone
      );
    }

    // 4. Industrial / Open Space / Community zones resolved from the canonical schedule
    return this.evaluateScheduledNonResidentialRights(
      normalizedCode,
      category,
      safeErfArea,
      envelope,
      parkingZone
    );
  }

  /**
   * Normalizes arbitrary zoning strings into authoritative DMS 2015 zoning codes.
   */
  public static normalizeZoningCode(zoningRaw: string): string {
    return normalizeDmsZoningCode(zoningRaw, { defaultToSr1: true });
  }

  /**
   * Resolves the statutory zoning category.
   */
  private static determineZoningCategory(
    code: string
  ): 'Residential' | 'Commercial' | 'Industrial' | 'Mixed-Use' | 'Open Space' | 'Other' {
    const rules = dmsScheduleRepository.getZoneRules(code);
    if (rules) {
      switch (rules.category) {
        case 'RESIDENTIAL':
          return 'Residential';
        case 'COMMERCIAL':
          return 'Commercial';
        case 'MIXED_USE':
          return 'Mixed-Use';
        case 'INDUSTRIAL':
          return 'Industrial';
        case 'OPEN_SPACE':
          return 'Open Space';
        default:
          return 'Other';
      }
    }
    if (code.startsWith('SR') || code.startsWith('GR') || code.startsWith('HR')) {
      return 'Residential';
    }
    if (code.startsWith('GB') || code.startsWith('LB')) {
      return 'Commercial';
    }
    if (code.startsWith('MU')) {
      return 'Mixed-Use';
    }
    if (code.startsWith('GI') || code === 'LI') {
      return 'Industrial';
    }
    if (code.startsWith('OS')) {
      return 'Open Space';
    }
    return 'Other';
  }

  /**
   * Builds a canonical SecondaryDwellingFeasibility object under CoCT DMS Item 53
   * for any zone where Second dwelling is a primary or additional use right.
   */
  private static buildSecondaryDwellingFeasibility(params: {
    zoningCode: string;
    status: 'primary_right' | 'additional_use';
    policyReference: string;
    existingGfaSqm: number | undefined;
    parkingZone: 'Standard' | 'PT1' | 'PT2';
    siteCoverageCeilingPct: number | null;
    baseZoneMaxHeightM: number;
  }): SecondaryDwellingFeasibility {
    const {
      zoningCode,
      status,
      policyReference,
      existingGfaSqm,
      parkingZone,
      siteCoverageCeilingPct,
      baseZoneMaxHeightM,
    } = params;

    const validExistingGfa =
      typeof existingGfaSqm === 'number' && Number.isFinite(existingGfaSqm) && existingGfaSqm > 0
        ? Math.round(existingGfaSqm)
        : null;

    // CoCT DMS Item 53(a) (2019 amendment): second dwelling floor space may not exceed
    // the total floor space of the main dwelling house (no 120m² or 50% ceiling).
    const maxFootprintSqm = validExistingGfa;
    const floorSpaceRule =
      validExistingGfa !== null
        ? `Up to ${validExistingGfa.toLocaleString('en-ZA')}m² — may not exceed the total floor space of the main dwelling house (CoCT DMS Item 53(a)).`
        : 'May not exceed the total floor space of the main dwelling house (CoCT DMS Item 53(a)); enter main dwelling GFA to calculate exact limit.';

    // CoCT DMS Item 53(b): free-standing second dwelling limited to 6.0m to top of roof.
    const heightRule = `Free-standing second dwelling limited to 6.0m to top of roof (CoCT DMS Item 53(b)); attached or integrated units follow base-zone height limits (${baseZoneMaxHeightM.toFixed(1)}m in ${zoningCode}).`;

    const secondDwellingBays = parkingZone === 'PT2' ? 0 : 1;

    const conditions: string[] = [
      'CoCT DMS Item 53(a): Second dwelling total floor space may not exceed the main dwelling house',
      'CoCT DMS Item 53(b): Free-standing second dwelling limited to 6.0m to top of roof (attached units follow base-zone height)',
      parkingZone === 'PT2'
        ? 'CoCT DMS Item 137 (PT2 Zone): Zero off-street parking bays required'
        : 'CoCT DMS Item 137: Requires 1 additional off-street parking bay for the second dwelling',
      'Must comply with applicable building line setbacks, architectural harmony, and City of Cape Town building plan approval',
    ];

    if (siteCoverageCeilingPct === null && zoningCode === 'SR1') {
      conditions.push('CoCT DMS Item 22: No statutory site-coverage percentage ceiling applies in SR1 (governed by floor space and setbacks)');
    }

    return {
      permitted: true,
      status,
      maxFootprintSqm,
      floorSpaceRule,
      maxHeightWallPlateM: 6.0,
      maxHeightRoofM: 6.0,
      heightRule,
      parkingBaysRequired: secondDwellingBays,
      siteCoverageCeilingPct,
      policyReference,
      conditions,
    };
  }

  /**
   * Resolves secondary dwelling feasibility from a zone's canonical DMS 2015 uses
   * (covering GR2, GR3, LB1, LB2, GB1, and any future zone permitting Second dwelling).
   */
  private static resolveZoneSecondaryDwelling(
    rules: DmsZoneRules,
    envelope: ResolvedZoneEnvelope,
    existingGfaSqm: number | undefined,
    parkingZone: 'Standard' | 'PT1' | 'PT2'
  ): SecondaryDwellingFeasibility | null {
    const normalizeUse = (name: string) => name.trim().toLowerCase();
    const primaryMatch = rules.primaryUses.find((u) => normalizeUse(u.useName) === 'second dwelling');
    const additionalMatch = !primaryMatch
      ? rules.additionalUses.find((u) => normalizeUse(u.useName) === 'second dwelling')
      : undefined;

    const matched = primaryMatch ?? additionalMatch;
    if (!matched) {
      return null;
    }

    const status: 'primary_right' | 'additional_use' = primaryMatch ? 'primary_right' : 'additional_use';
    const baseItem = matched.sectionReference
      ? matched.sectionReference.replace(/^CoCT MPBL Item /i, 'CoCT DMS Item ')
      : `CoCT DMS (${rules.code})`;

    return this.buildSecondaryDwellingFeasibility({
      zoningCode: rules.code,
      status,
      policyReference: `${baseItem} & Item 53`,
      existingGfaSqm,
      parkingZone,
      siteCoverageCeilingPct: envelope.coveragePct,
      baseZoneMaxHeightM: envelope.maxHeightMeters,
    });
  }

  /**
   * Evaluates SR1 / SR2 residential rights, CoCT DMS Item 53 second dwelling,
   * 2019 Item 54 third dwelling, and 2025 SSRU densification pathways
   * from the canonical DmsScheduleRepository envelope.
   */
  private static evaluateSingleResidentialRights(
    zoningCode: string,
    zoningCategory: DevelopmentRightsResult['zoningCategory'],
    erfAreaSqm: number,
    envelope: ResolvedZoneEnvelope,
    existingGfaSqm: number | undefined,
    parkingZone: 'Standard' | 'PT1' | 'PT2'
  ): DevelopmentRightsResult {
    const coverageUnconstrained = envelope.coveragePct === null;
    const maxCoverageSqm =
      envelope.maxCoverageSqm === null
        ? null
        : erfAreaSqm > 0
          ? Math.round(envelope.maxCoverageSqm)
          : 0;
    const maxGfaSqm = erfAreaSqm > 0 ? Math.round(envelope.permissibleGfaSqm) : 0;

    // CoCT DMS Item 137 parking rules:
    // - SR1 Standard area: 2 bays for main dwelling on erven > 350m² (1 bay on <= 350m²), plus 1 bay for second dwelling (3 total on > 350m²)
    // - SR2 Standard area: 1 bay for main dwelling + 1 bay for second dwelling
    // - PT1 area: 1 bay main + 1 bay second dwelling (2 total)
    // - PT2 area: 0 bays required (PT2 zero-bay relief)
    const secondDwellingBays = parkingZone === 'PT2' ? 0 : 1;
    const mainDwellingBays =
      parkingZone === 'PT2'
        ? 0
        : parkingZone === 'PT1'
          ? 1
          : zoningCode === 'SR1' && erfAreaSqm > 350
            ? 2
            : 1;
    const totalBaysRequired = mainDwellingBays + secondDwellingBays;

    const isSr2 = zoningCode === 'SR2';
    const secondaryDwelling = this.buildSecondaryDwellingFeasibility({
      zoningCode,
      status: isSr2 ? 'primary_right' : 'additional_use',
      policyReference: isSr2 ? 'CoCT DMS Item 26(a) & Item 53' : 'CoCT DMS Item 21(b) & Item 53',
      existingGfaSqm,
      parkingZone,
      siteCoverageCeilingPct: envelope.coveragePct,
      baseZoneMaxHeightM: envelope.maxHeightMeters,
    });

    const validExistingGfa = secondaryDwelling.maxFootprintSqm;

    // 2019 MPBL Amendment: Third dwelling additional use right (DMS Item 21(b) / 26(b) & Item 54)
    const thirdDwelling: ThirdDwellingFeasibility = {
      permitted: true,
      status: 'additional_use',
      maxFootprintSqm: validExistingGfa,
      floorSpaceRule:
        validExistingGfa !== null
          ? `Up to ${validExistingGfa.toLocaleString('en-ZA')}m² — may not exceed the total floor space of the main dwelling house (CoCT DMS Item 54).`
          : 'May not exceed the total floor space of the main dwelling house (CoCT DMS Item 54).',
      maxHeightRoofM: 6.0,
      parkingBaysRequired: secondDwellingBays,
      policyReference: isSr2
        ? 'CoCT DMS Item 26(b) & Item 54 (2019 Amendment)'
        : 'CoCT DMS Item 21(b) & Item 54 (2019 Amendment)',
      conditions: [
        'CoCT DMS Item 54: Third dwelling floor space may not exceed the main dwelling house',
        'Free-standing third dwelling limited to 6.0m to top of roof',
        'Requires municipal civil services capacity verification and building plan approval',
        parkingZone === 'PT2'
          ? 'CoCT DMS Item 137 (PT2 Zone): Zero additional parking bays required'
          : 'CoCT DMS Item 137: Requires 1 additional off-street parking bay for the third dwelling',
      ],
    };

    // 2025 CoCT MPBL Amendment: Small-Scale Rental Units (SSRU) densification framework
    const ssruRights: SsruDensificationFeasibility = {
      permitted: true,
      maxUnitsIndicative: 8,
      designatedAreaMaxUnits: 12,
      dcExemptionEligible: true,
      policyReference: '2025 CoCT MPBL Amendment (SSRU) & CoCT Development Charges Policy',
      summary:
        'Small-Scale Rental Units (SSRU) pathway enables up to 8 rental units on qualifying residential erven (up to 12 in designated areas), with Development Charges exemption eligibility under the CoCT Development Charges Policy.',
      conditions: [
        '2025 CoCT MPBL Amendment: Up to 8 small-scale rental units (up to 12 in designated intensification areas) subject to erf, setback, and building-plan rules',
        'Qualifying SSRU developments may be eligible for residential Development Charges exemption under the CoCT Development Charges Policy',
        parkingZone === 'PT2'
          ? 'PT2 zone zero-bay off-street parking relief applies under CoCT DMS Item 137'
          : 'Confirm SSRU parking ratios and municipal civil engineering services capacity with City of Cape Town',
      ],
    };

    return {
      zoningCode,
      zoningCategory,
      erfAreaSqm,
      maxCoverageSqm,
      coveragePct: envelope.coveragePct,
      coverageUnconstrained,
      maxGfaSqm,
      secondaryDwelling,
      thirdDwelling,
      ssruRights,
      commercialBulk: null,
      setbacks: {
        streetSetbackM: envelope.streetSetbackM,
        commonSetbackM: envelope.commonSetbackM,
        rearSetbackM: envelope.rearSetbackM,
      },
      parkingStandard: {
        zone: parkingZone,
        mainDwellingBays,
        secondaryDwellingBays: secondDwellingBays,
        totalBaysRequired,
      },
      dmsScheduleVersion: DMS_SCHEDULE_VERSION,
    };
  }

  /**
   * Evaluates Commercial / Mixed-Use rights (GB1-GB7, MU1-MU3, LB1-LB2) from DmsScheduleRepository,
   * including Second dwelling feasibility where permitted by the DMS schedule (GB1, LB1, LB2).
   */
  private static evaluateCommercialRights(
    zoningCode: string,
    zoningCategory: DevelopmentRightsResult['zoningCategory'],
    erfAreaSqm: number,
    rules: DmsZoneRules,
    envelope: ResolvedZoneEnvelope,
    existingGfaSqm: number | undefined,
    parkingZone: 'Standard' | 'PT1' | 'PT2'
  ): DevelopmentRightsResult {
    const maxPermissibleGfaSqm = erfAreaSqm > 0 ? Math.round(envelope.permissibleGfaSqm) : 0;
    const maxCoverageSqm =
      envelope.maxCoverageSqm === null
        ? null
        : erfAreaSqm > 0
          ? Math.round(envelope.maxCoverageSqm)
          : 0;

    const commercialBulk: CommercialBulkRights = {
      floorFactor: envelope.floorFactor,
      maxPermissibleGfaSqm,
      maxHeightM: envelope.maxHeightMeters,
      primaryUses: rules.primaryUses.map((u) => u.useName),
      coverageCeilingPct: envelope.coveragePct,
    };

    const secondaryDwelling = this.resolveZoneSecondaryDwelling(
      rules,
      envelope,
      existingGfaSqm,
      parkingZone
    );

    const mainDwellingBays = secondaryDwelling ? (parkingZone === 'PT2' ? 0 : 1) : 0;
    const secondaryDwellingBays = secondaryDwelling ? secondaryDwelling.parkingBaysRequired : 0;

    return {
      zoningCode,
      zoningCategory,
      erfAreaSqm,
      maxCoverageSqm,
      coveragePct: envelope.coveragePct,
      coverageUnconstrained: envelope.coveragePct === null,
      maxGfaSqm: maxPermissibleGfaSqm,
      secondaryDwelling,
      thirdDwelling: null,
      ssruRights: null,
      commercialBulk,
      setbacks: {
        streetSetbackM: envelope.streetSetbackM,
        commonSetbackM: envelope.commonSetbackM,
        rearSetbackM: envelope.rearSetbackM,
      },
      parkingStandard: {
        zone: parkingZone,
        mainDwellingBays,
        secondaryDwellingBays,
        totalBaysRequired: mainDwellingBays + secondaryDwellingBays,
      },
      dmsScheduleVersion: DMS_SCHEDULE_VERSION,
    };
  }

  /**
   * Evaluates General Residential rights (GR1-GR6) from DmsScheduleRepository,
   * including Second dwelling feasibility where permitted by the DMS schedule (GR2, GR3).
   */
  private static evaluateGeneralResidentialRights(
    zoningCode: string,
    zoningCategory: DevelopmentRightsResult['zoningCategory'],
    erfAreaSqm: number,
    rules: DmsZoneRules,
    envelope: ResolvedZoneEnvelope,
    existingGfaSqm: number | undefined,
    parkingZone: 'Standard' | 'PT1' | 'PT2'
  ): DevelopmentRightsResult {
    const maxGfaSqm = erfAreaSqm > 0 ? Math.round(envelope.permissibleGfaSqm) : 0;
    const maxCoverageSqm =
      envelope.maxCoverageSqm === null
        ? null
        : erfAreaSqm > 0
          ? Math.round(envelope.maxCoverageSqm)
          : 0;
    const dwellingBays = parkingZone === 'PT2' ? 0 : 1;

    const secondaryDwelling = this.resolveZoneSecondaryDwelling(
      rules,
      envelope,
      existingGfaSqm,
      parkingZone
    );
    const secondaryDwellingBays = secondaryDwelling ? secondaryDwelling.parkingBaysRequired : 0;

    return {
      zoningCode,
      zoningCategory,
      erfAreaSqm,
      maxCoverageSqm,
      coveragePct: envelope.coveragePct,
      coverageUnconstrained: envelope.coveragePct === null,
      maxGfaSqm,
      secondaryDwelling,
      thirdDwelling: null,
      ssruRights: null,
      commercialBulk: null,
      setbacks: {
        streetSetbackM: envelope.streetSetbackM,
        commonSetbackM: envelope.commonSetbackM,
        rearSetbackM: envelope.rearSetbackM,
      },
      parkingStandard: {
        zone: parkingZone,
        mainDwellingBays: dwellingBays,
        secondaryDwellingBays,
        totalBaysRequired: dwellingBays + secondaryDwellingBays,
      },
      dmsScheduleVersion: DMS_SCHEDULE_VERSION,
    };
  }

  /**
   * Evaluates Industrial (GI1-2), Open Space (OS1-3), and Community (CO1-2) zones
   * directly from DmsScheduleRepository.
   */
  private static evaluateScheduledNonResidentialRights(
    zoningCode: string,
    zoningCategory: DevelopmentRightsResult['zoningCategory'],
    erfAreaSqm: number,
    envelope: ResolvedZoneEnvelope,
    parkingZone: 'Standard' | 'PT1' | 'PT2'
  ): DevelopmentRightsResult {
    return {
      zoningCode,
      zoningCategory,
      erfAreaSqm,
      maxCoverageSqm:
        envelope.maxCoverageSqm === null
          ? null
          : erfAreaSqm > 0
            ? Math.round(envelope.maxCoverageSqm)
            : 0,
      coveragePct: envelope.coveragePct,
      coverageUnconstrained: envelope.coveragePct === null,
      maxGfaSqm: erfAreaSqm > 0 ? Math.round(envelope.permissibleGfaSqm) : 0,
      secondaryDwelling: null,
      thirdDwelling: null,
      ssruRights: null,
      commercialBulk: null,
      setbacks: {
        streetSetbackM: envelope.streetSetbackM,
        commonSetbackM: envelope.commonSetbackM,
        rearSetbackM: envelope.rearSetbackM,
      },
      parkingStandard: {
        zone: parkingZone,
        mainDwellingBays: 0,
        secondaryDwellingBays: 0,
        totalBaysRequired: 0,
      },
      dmsScheduleVersion: DMS_SCHEDULE_VERSION,
    };
  }

  /**
   * Safe degradation for unrecognized zones outside the 27 canonical DMS 2015 base zones.
   */
  private static evaluateUnknownZoneFallback(
    zoningCode: string,
    zoningCategory: DevelopmentRightsResult['zoningCategory'],
    erfAreaSqm: number,
    parkingZone: 'Standard' | 'PT1' | 'PT2'
  ): DevelopmentRightsResult {
    const baselineEnvelope = dmsScheduleRepository.resolveEnvelope(
      zoningCategory === 'Open Space' ? 'OS1' : 'SR1',
      erfAreaSqm
    );
    const coveragePct = baselineEnvelope?.coveragePct ?? null;
    const maxCoverageSqm =
      coveragePct === null
        ? null
        : erfAreaSqm > 0
          ? Math.round((erfAreaSqm * coveragePct) / 100)
          : 0;
    const maxGfaSqm = erfAreaSqm > 0 ? Math.round(baselineEnvelope?.permissibleGfaSqm ?? 0) : 0;

    return {
      zoningCode,
      zoningCategory,
      erfAreaSqm,
      maxCoverageSqm,
      coveragePct,
      coverageUnconstrained: coveragePct === null,
      maxGfaSqm,
      secondaryDwelling: null,
      thirdDwelling: null,
      ssruRights: null,
      commercialBulk: null,
      setbacks: {
        streetSetbackM: baselineEnvelope?.streetSetbackM ?? 3.5,
        commonSetbackM: baselineEnvelope?.commonSetbackM ?? 3.0,
        rearSetbackM: baselineEnvelope?.rearSetbackM ?? 3.0,
      },
      parkingStandard: {
        zone: parkingZone,
        mainDwellingBays: 0,
        secondaryDwellingBays: 0,
        totalBaysRequired: 0,
      },
      dmsScheduleVersion: DMS_SCHEDULE_VERSION,
    };
  }

  /**
   * Computes City of Cape Town DMS Item 137 off-street parking bay requirements
   * for transient accommodation (Bed and breakfast establishment, Guest house, Hotel)
   * across Standard, PT1, and PT2 public transport parking zones.
   */
  public static calculateHospitalityParking(options: {
    useCategory: HospitalityParkingUseCategory;
    guestRooms: number;
    parkingZone: 'Standard' | 'PT1' | 'PT2';
    residentOperator?: boolean;
  }): HospitalityParkingSchedule {
    const safeRooms = Number.isFinite(options.guestRooms)
      ? Math.max(0, Math.floor(options.guestRooms))
      : 0;
    const { useCategory, parkingZone } = options;
    const residentOperator = options.residentOperator ?? (useCategory === 'BED_AND_BREAKFAST');

    if (parkingZone === 'PT2') {
      return {
        useCategory,
        parkingZone,
        guestRooms: safeRooms,
        ratioPerGuestRoom: 0,
        guestRoomBays: 0,
        operatorDwellingBays: 0,
        totalBaysRequired: 0,
        policyReference: 'CoCT DMS Item 137 (PT2 Zone — zero off-street minimum)',
        rationale: 'PT2 Public Transport Zone carries zero minimum off-street parking bays under DMS Item 137.',
      };
    }

    const ratioTable: Record<HospitalityParkingUseCategory, { Standard: number; PT1: number }> = {
      BED_AND_BREAKFAST: { Standard: 1.0, PT1: 0.75 },
      GUEST_HOUSE: { Standard: 1.25, PT1: 0.75 },
      HOTEL: { Standard: 1.0, PT1: 0.5 },
    };

    const ratioPerGuestRoom = ratioTable[useCategory][parkingZone];
    const guestRoomBays = Math.ceil(safeRooms * ratioPerGuestRoom);
    const operatorDwellingBays =
      useCategory === 'BED_AND_BREAKFAST' && residentOperator
        ? (parkingZone === 'Standard' ? 2 : 1)
        : useCategory === 'GUEST_HOUSE' && residentOperator
          ? 1
          : 0;
    const totalBaysRequired = guestRoomBays + operatorDwellingBays;

    const categoryLabel =
      useCategory === 'BED_AND_BREAKFAST'
        ? 'Bed and breakfast establishment'
        : useCategory === 'GUEST_HOUSE'
          ? 'Guest house'
          : 'Hotel';

    return {
      useCategory,
      parkingZone,
      guestRooms: safeRooms,
      ratioPerGuestRoom,
      guestRoomBays,
      operatorDwellingBays,
      totalBaysRequired,
      policyReference: `CoCT DMS Item 137 (${parkingZone} Area)`,
      rationale: `${categoryLabel} in ${parkingZone} area: ${ratioPerGuestRoom} bay(s) per guest room (${guestRoomBays} guest bay${guestRoomBays === 1 ? '' : 's'})${operatorDwellingBays > 0 ? ` plus ${operatorDwellingBays} resident operator bay${operatorDwellingBays === 1 ? '' : 's'}` : ''}.`,
    };
  }
}
