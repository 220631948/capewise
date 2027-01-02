/**
 * ============================================================
 * FILE: src/services/planning/DevelopmentRightsService.ts
 * PURPOSE:
 *   Domain service implementing statutory City of Cape Town Development
 *   Management Scheme (DMS 2015) development rights, secondary dwelling
 *   feasibility ("granny flat" rights under MPBL §35), coverage ceilings,
 *   building line setbacks, parking concessions, and commercial bulk rights,
 *   sourced exclusively from the schema-validated DmsScheduleRepository.
 *
 * RESPONSIBILITIES:
 *   - Normalize arbitrary zoning strings to DMS 2015 statutory codes (e.g. SR1, GB5, MU2)
 *   - Query DmsScheduleRepository for all 27 standard CoCT DMS 2015 zones and SR1 bands
 *   - Evaluate secondary dwelling feasibility under Municipal Planning By-Law (MPBL §35)
 *   - Calculate statutory site coverage ceilings, maximum GFA, and building line setbacks
 *   - Apply Public Transport parking zone concessions (Standard, PT1, PT2)
 *   - Compute DMS Item 137 per-guest-room hospitality parking schedules
 *   - Stamp pinned DMS_SCHEDULE_VERSION metadata on every evaluation result
 *   - Handle zero, negative, and out-of-range erf areas safely without throwing exceptions
 *
 * ARCHITECTURE ROLE:
 *   Domain service consumed by DevelopmentRightsCard, ParcelPlanningTab,
 *   ZoningEnvelopeMassingService, Dossier PDF Export, and Property Intelligence APIs.
 *
 * KEY ELEMENTS:
 *   - DevelopmentRightsService (class)
 *   - DevelopmentRightsService.evaluateDevelopmentRights(options)
 *   - DevelopmentRightsService.calculateHospitalityParking(options)
 *   - HospitalityParkingSchedule, HospitalityParkingUseCategory (types)
 *   - SecondaryDwellingFeasibility, CommercialBulkRights, DevelopmentRightsResult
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
 *     DevelopmentRightsResult (zoning, coverage, GFA, setbacks, secondaryDwelling, commercialBulk, parkingStandard, dmsScheduleVersion)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Separated habitableRooms (BOARDING_HOUSE) from beds (INSTITUTION) in
 *     calculatePbsaParking while keeping bedsOrHabitableRooms backward compatible.
 *   - 2026-12-29: Added DMS Item 137 per-guest-room hospitality parking schedule
 *     (calculateHospitalityParking) across Standard, PT1, and PT2 zones.
 *   - 2026-09-14: Created for Planning Scheme & Heritage Spatial Register Package (Task 2).
 *   - 2026-12-29: Deleted hardcoded COMMERCIAL_ZONES_CONFIG, GENERAL_RESIDENTIAL_CONFIG,
 *     and SR1 extent tables; all limits now resolve exclusively from DmsScheduleRepository.
 *
 * AI AGENT NOTES:
 *   - MPBL §35 grants secondary dwellings as an automatic primary right for SR1 and SR2.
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

export type PbsaParkingUseCategory =
  | 'BOARDING_HOUSE'
  | 'INSTITUTION';

export interface PbsaParkingOptions {
  useCategory: PbsaParkingUseCategory;
  /** Number of habitable rooms (used for BOARDING_HOUSE DMS Item 137 parking). */
  habitableRooms?: number;
  /** Total number of student beds (used for INSTITUTION DMS Item 137 parking). */
  beds?: number;
  /**
   * Legacy combined bed/room count preserved for backward compatibility when
   * distinct `habitableRooms` and `beds` counts are not provided.
   */
  bedsOrHabitableRooms?: number;
  parkingZone: 'Standard' | 'PT1' | 'PT2';
}

export interface PbsaParkingSchedule {
  useCategory: PbsaParkingUseCategory;
  parkingZone: 'Standard' | 'PT1' | 'PT2';
  /** Active unit count used for parking calculation (habitableRooms for BOARDING_HOUSE, beds for INSTITUTION). */
  activeUnitCount: number;
  /** Resolved habitable room count (or legacy fallback). */
  habitableRooms: number;
  /** Resolved total student bed count (or legacy fallback). */
  beds: number;
  /** Backward-compatible alias equal to `activeUnitCount`. */
  bedsOrHabitableRooms: number;
  ratioPerUnit: number;
  unitBasis: 'habitable room' | 'bed';
  totalBaysRequired: number;
  policyReference: string;
  rationale: string;
}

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

export type SocialFacilityParkingUseCategory =
  | 'HOME_CHILD_CARE'
  | 'PLACE_OF_INSTRUCTION'
  | 'CLINIC'
  | 'MEDICAL_CONSULTING_ROOMS';

export interface SocialFacilityParkingOptions {
  useCategory: SocialFacilityParkingUseCategory;
  parkingZone: 'Standard' | 'PT1' | 'PT2';
  /** Number of learners / children (for Home child care and Place of instruction). */
  learners?: number;
  /** Number of classrooms (for Place of instruction). */
  classrooms?: number;
  /** Number of administrative offices (for Place of instruction). */
  offices?: number;
  /** Number of consulting rooms (for Clinic and Medical consulting rooms). */
  consultingRooms?: number;
}

export interface SocialFacilityParkingSchedule {
  useCategory: SocialFacilityParkingUseCategory;
  parkingZone: 'Standard' | 'PT1' | 'PT2';
  stopAndDropBays: number;
  classroomBays: number;
  officeBays: number;
  consultingRoomBays: number;
  ratioPerConsultingRoom: number | null;
  baseDwellingBays: number;
  totalBaysRequired: number;
  policyReference: string;
  rationale: string;
}

export type SocialUseParkingCategory =
  | 'PLACE_OF_INSTRUCTION'
  | 'CLINIC'
  | 'MEDICAL_CONSULTING_ROOMS';

export interface SocialUseParkingSchedule {
  useCategory: SocialUseParkingCategory;
  parkingZone: 'Standard' | 'PT1' | 'PT2';
  unitCount: number;
  unitLabel: 'learners' | 'consulting rooms';
  stopAndDropBays: number;
  staffOrPractitionerBays: number;
  totalBaysRequired: number;
  ratioSummary: string;
  policyReference: string;
  rationale: string;
}

export interface SecondaryDwellingFeasibility {
  permitted: boolean; // Primary right for SR1/SR2 under MPBL §35
  status: 'primary_right' | 'conditional_consent' | 'prohibited';
  maxFootprintSqm: number; // Math.min(120, existingGfaSqm ? Math.round(existingGfaSqm * 0.5) : 120)
  maxHeightWallPlateM: number; // 6.0m
  maxHeightRoofM: number; // 8.0m
  parkingBaysRequired: number; // Standard: 1, PT1: 0.5 (or 1), PT2: 0
  siteCoverageCeilingPct: number;
  policyReference: string;
  conditions: string[];
}

export interface CommercialBulkRights {
  floorFactor: number;
  maxPermissibleGfaSqm: number; // erfAreaSqm * floorFactor
  maxHeightM: number;
  primaryUses: string[];
  coverageCeilingPct: number;
}

export type HeavyVehicleTurningStatus = 'adequate' | 'tight' | 'insufficient';

export interface IndustrialYardRights {
  maxFootprintSqm: number;
  remainingOpenYardSqm: number;
  minOpenYardRatio: number; // (100 - coveragePct) / 100
  openYardAreaRatio: number; // remainingOpenYardSqm / erfAreaSqm (0 when erfAreaSqm === 0)
  heavyVehicleTurningEnvelope: {
    standardArticulatedRadiusM: number;
    minTurningApronSqm: number;
    canFitArticulatedTurningCircle: boolean;
    status: HeavyVehicleTurningStatus;
    note: string;
  };
}

export interface DevelopmentRightsResult {
  zoningCode: string;
  zoningCategory: 'Residential' | 'Commercial' | 'Industrial' | 'Mixed-Use' | 'Open Space' | 'Other';
  erfAreaSqm: number;
  maxCoverageSqm: number;
  coveragePct: number;
  maxGfaSqm: number;
  secondaryDwelling: SecondaryDwellingFeasibility | null;
  commercialBulk: CommercialBulkRights | null;
  industrialYard?: IndustrialYardRights | null;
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

    // 1. Single Residential (SR1 / SR2) — MPBL §35 Secondary Dwelling Feasibility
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

    // 2. Commercial / Mixed-Use (GB1-GB7, MU1-MU3, LB1-LB2) — Commercial Bulk Rights
    if (rules.category === 'COMMERCIAL' || rules.category === 'MIXED_USE') {
      return this.evaluateCommercialRights(
        normalizedCode,
        category,
        safeErfArea,
        rules,
        envelope,
        parkingZone
      );
    }

    // 3. General Residential (GR1-GR6)
    if (rules.category === 'RESIDENTIAL') {
      return this.evaluateGeneralResidentialRights(
        normalizedCode,
        category,
        safeErfArea,
        envelope,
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
    if (code.startsWith('GI') || code === 'LI' || code === 'RI') {
      return 'Industrial';
    }
    if (code.startsWith('OS')) {
      return 'Open Space';
    }
    return 'Other';
  }

  /**
   * Evaluates SR1 / SR2 residential rights and MPBL §35 secondary dwelling feasibility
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
    const maxCoverageSqm = erfAreaSqm > 0 ? Math.round(envelope.maxCoverageSqm) : 0;
    const maxGfaSqm = erfAreaSqm > 0 ? Math.round(envelope.permissibleGfaSqm) : 0;

    // Secondary Dwelling Feasibility (MPBL §35)
    // Floor space cap: Math.min(120, existingGfaSqm ? Math.round(existingGfaSqm * 0.5) : 120)
    const maxFootprintSqm =
      existingGfaSqm !== undefined && existingGfaSqm > 0
        ? Math.min(120, Math.round(existingGfaSqm * 0.5))
        : 120;

    // Parking rules: Standard: 1 bay, PT1: 1 bay (0.5 bay rounded to 1), PT2: 0 bays
    const secondDwellingBays = parkingZone === 'PT2' ? 0 : 1;
    const mainDwellingBays = parkingZone === 'PT2' ? 0 : 1;
    const totalBaysRequired = mainDwellingBays + secondDwellingBays;

    const secondaryDwelling: SecondaryDwellingFeasibility = {
      permitted: true,
      status: 'primary_right',
      maxFootprintSqm,
      maxHeightWallPlateM: 6.0,
      maxHeightRoofM: 8.0,
      parkingBaysRequired: secondDwellingBays,
      siteCoverageCeilingPct: envelope.coveragePct,
      policyReference: 'City of Cape Town Municipal Planning By-Law (MPBL §35)',
      conditions: [
        'Must maintain building line setbacks',
        'Requires 1 additional parking bay (unless in PT2 parking zone)',
        'Second dwelling cannot exceed 120m² floor space',
        'Building plans must be submitted to City of Cape Town',
      ],
    };

    return {
      zoningCode,
      zoningCategory,
      erfAreaSqm,
      maxCoverageSqm,
      coveragePct: envelope.coveragePct,
      maxGfaSqm,
      secondaryDwelling,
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
   * Evaluates Commercial / Mixed-Use rights (GB1-GB7, MU1-MU3, LB1-LB2) from DmsScheduleRepository.
   */
  private static evaluateCommercialRights(
    zoningCode: string,
    zoningCategory: DevelopmentRightsResult['zoningCategory'],
    erfAreaSqm: number,
    rules: DmsZoneRules,
    envelope: ResolvedZoneEnvelope,
    parkingZone: 'Standard' | 'PT1' | 'PT2'
  ): DevelopmentRightsResult {
    const maxPermissibleGfaSqm = erfAreaSqm > 0 ? Math.round(envelope.permissibleGfaSqm) : 0;
    const maxCoverageSqm = erfAreaSqm > 0 ? Math.round(envelope.maxCoverageSqm) : 0;

    const commercialBulk: CommercialBulkRights = {
      floorFactor: envelope.floorFactor,
      maxPermissibleGfaSqm,
      maxHeightM: envelope.maxHeightMeters,
      primaryUses: rules.primaryUses.map((u) => u.useName),
      coverageCeilingPct: envelope.coveragePct,
    };

    return {
      zoningCode,
      zoningCategory,
      erfAreaSqm,
      maxCoverageSqm,
      coveragePct: envelope.coveragePct,
      maxGfaSqm: maxPermissibleGfaSqm,
      secondaryDwelling: null,
      commercialBulk,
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
   * Evaluates General Residential rights (GR1-GR6) from DmsScheduleRepository.
   */
  private static evaluateGeneralResidentialRights(
    zoningCode: string,
    zoningCategory: DevelopmentRightsResult['zoningCategory'],
    erfAreaSqm: number,
    envelope: ResolvedZoneEnvelope,
    parkingZone: 'Standard' | 'PT1' | 'PT2'
  ): DevelopmentRightsResult {
    const maxGfaSqm = erfAreaSqm > 0 ? Math.round(envelope.permissibleGfaSqm) : 0;
    const maxCoverageSqm = erfAreaSqm > 0 ? Math.round(envelope.maxCoverageSqm) : 0;
    const dwellingBays = parkingZone === 'PT2' ? 0 : 1;

    return {
      zoningCode,
      zoningCategory,
      erfAreaSqm,
      maxCoverageSqm,
      coveragePct: envelope.coveragePct,
      maxGfaSqm,
      secondaryDwelling: null,
      commercialBulk: null,
      setbacks: {
        streetSetbackM: envelope.streetSetbackM,
        commonSetbackM: envelope.commonSetbackM,
        rearSetbackM: envelope.rearSetbackM,
      },
      parkingStandard: {
        zone: parkingZone,
        mainDwellingBays: dwellingBays,
        secondaryDwellingBays: 0,
        totalBaysRequired: dwellingBays,
      },
      dmsScheduleVersion: DMS_SCHEDULE_VERSION,
    };
  }

  /**
   * Evaluates Industrial (GI1, GI2, RI), Open Space (OS1-3), and Community (CO1-2) zones
   * directly from DmsScheduleRepository. For industrial zones, also computes maximum
   * footprint, minimum open yard ratio, and heavy-vehicle (WB-15 articulated) turning checks.
   */
  private static evaluateScheduledNonResidentialRights(
    zoningCode: string,
    zoningCategory: DevelopmentRightsResult['zoningCategory'],
    erfAreaSqm: number,
    envelope: ResolvedZoneEnvelope,
    parkingZone: 'Standard' | 'PT1' | 'PT2'
  ): DevelopmentRightsResult {
    const maxCoverageSqm = erfAreaSqm > 0 ? Math.round(envelope.maxCoverageSqm) : 0;
    const maxGfaSqm = erfAreaSqm > 0 ? Math.round(envelope.permissibleGfaSqm) : 0;

    const isIndustrialZone =
      zoningCategory === 'Industrial' ||
      zoningCode === 'GI1' ||
      zoningCode === 'GI2' ||
      zoningCode === 'RI';

    let industrialYard: IndustrialYardRights | null = null;
    if (isIndustrialZone) {
      const remainingOpenYardSqm = erfAreaSqm > 0 ? Math.max(0, Math.round(erfAreaSqm - maxCoverageSqm)) : 0;
      const minOpenYardRatio = Math.round(((100 - envelope.coveragePct) / 100) * 1000) / 1000;
      const openYardAreaRatio =
        erfAreaSqm > 0 ? Math.round((remainingOpenYardSqm / erfAreaSqm) * 1000) / 1000 : 0;

      // WB-15 / interlink articulated truck outer turning radius = 15.0m (turning circle ~707 m², full apron ~900 m²)
      const standardArticulatedRadiusM = 15.0;
      const minTurningApronSqm = Math.round(Math.PI * standardArticulatedRadiusM * standardArticulatedRadiusM);
      const comfortableApronSqm = 900;

      let status: HeavyVehicleTurningStatus = 'insufficient';
      let canFitArticulatedTurningCircle = false;
      let note =
        'Parcel area or remaining open yard at maximum coverage is below the 707 m² turning circle required for a 15 m-radius articulated truck; reduce building footprint below maximum coverage to provide a turning apron.';

      if (erfAreaSqm > 0 && remainingOpenYardSqm >= comfortableApronSqm) {
        status = 'adequate';
        canFitArticulatedTurningCircle = true;
        note =
          'Remaining open yard at maximum coverage comfortably accommodates a 15 m-radius articulated truck turning apron and dock staging.';
      } else if (erfAreaSqm > 0 && remainingOpenYardSqm >= minTurningApronSqm) {
        status = 'tight';
        canFitArticulatedTurningCircle = true;
        note =
          'Remaining open yard meets the minimum 707 m² turning circle for a 15 m-radius articulated truck, but leaves limited dock staging unless coverage is reduced.';
      }

      industrialYard = {
        maxFootprintSqm: maxCoverageSqm,
        remainingOpenYardSqm,
        minOpenYardRatio,
        openYardAreaRatio,
        heavyVehicleTurningEnvelope: {
          standardArticulatedRadiusM,
          minTurningApronSqm,
          canFitArticulatedTurningCircle,
          status,
          note,
        },
      };
    }

    return {
      zoningCode,
      zoningCategory,
      erfAreaSqm,
      maxCoverageSqm,
      coveragePct: envelope.coveragePct,
      maxGfaSqm,
      secondaryDwelling: null,
      commercialBulk: null,
      industrialYard,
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
    const coveragePct = baselineEnvelope?.coveragePct ?? 50;
    const maxCoverageSqm = erfAreaSqm > 0 ? Math.round((erfAreaSqm * coveragePct) / 100) : 0;
    const maxGfaSqm = erfAreaSqm > 0 ? Math.round(baselineEnvelope?.permissibleGfaSqm ?? 0) : 0;

    return {
      zoningCode,
      zoningCategory,
      erfAreaSqm,
      maxCoverageSqm,
      coveragePct,
      maxGfaSqm,
      secondaryDwelling: null,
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

  /**
   * Computes City of Cape Town DMS Item 137 off-street parking and stop-and-drop
   * bay requirements for social-infrastructure facilities:
   * - Home child care (<= 6 children): residential base bays + drop-off consideration
   * - Place of instruction (ECD / crèche / school): 1 stop-and-drop bay per 20 learners
   *   plus 1 bay per classroom and 1 bay per office (Standard); reduced in PT1; 0 in PT2
   * - Clinic & Medical consulting rooms: 2.5 to 5 bays per consulting room by PT zone
   *   (Standard: 4 bays/room for Clinic, 5 bays/room for Medical consulting rooms;
   *   PT1: 2.5 bays/room; PT2: 0 minimum bays).
   */
  public static calculateSocialFacilityParking(
    options: SocialFacilityParkingOptions
  ): SocialFacilityParkingSchedule {
    const { useCategory, parkingZone } = options;
    const safeLearners = Number.isFinite(options.learners)
      ? Math.max(0, Math.floor(options.learners ?? 0))
      : 0;
    const safeClassrooms = Number.isFinite(options.classrooms)
      ? Math.max(0, Math.floor(options.classrooms ?? 0))
      : 0;
    const safeOffices = Number.isFinite(options.offices)
      ? Math.max(0, Math.floor(options.offices ?? 0))
      : 0;
    const safeConsultingRooms = Number.isFinite(options.consultingRooms)
      ? Math.max(0, Math.floor(options.consultingRooms ?? 0))
      : 0;

    if (parkingZone === 'PT2') {
      return {
        useCategory,
        parkingZone,
        stopAndDropBays: 0,
        classroomBays: 0,
        officeBays: 0,
        consultingRoomBays: 0,
        ratioPerConsultingRoom:
          useCategory === 'CLINIC' || useCategory === 'MEDICAL_CONSULTING_ROOMS' ? 0 : null,
        baseDwellingBays: 0,
        totalBaysRequired: 0,
        policyReference: 'CoCT DMS Item 137 (PT2 Zone — zero off-street minimum)',
        rationale:
          'PT2 Public Transport Zone carries zero minimum off-street parking bays under DMS Item 137; safe pedestrian drop-off management remains advisable.',
      };
    }

    if (useCategory === 'HOME_CHILD_CARE') {
      const baseDwellingBays = parkingZone === 'Standard' ? 2 : 1;
      const stopAndDropBays = parkingZone === 'Standard' && safeLearners > 0 ? 1 : 0;
      const totalBaysRequired = baseDwellingBays + stopAndDropBays;
      return {
        useCategory,
        parkingZone,
        stopAndDropBays,
        classroomBays: 0,
        officeBays: 0,
        consultingRoomBays: 0,
        ratioPerConsultingRoom: null,
        baseDwellingBays,
        totalBaysRequired,
        policyReference: `CoCT DMS Item 137 (${parkingZone} Area — Home child care)`,
        rationale: `Home child care in ${parkingZone} area: ${baseDwellingBays} base dwelling bay${baseDwellingBays === 1 ? '' : 's'}${stopAndDropBays > 0 ? ' plus 1 visitor stop-and-drop bay' : ''}.`,
      };
    }

    if (useCategory === 'PLACE_OF_INSTRUCTION') {
      const rawStopAndDrop = safeLearners > 0 ? Math.ceil(safeLearners / 20) : 0;
      const stopAndDropBays =
        parkingZone === 'Standard'
          ? rawStopAndDrop
          : Math.ceil(rawStopAndDrop * 0.5);
      const classroomFactor = parkingZone === 'Standard' ? 1.0 : 0.5;
      const officeFactor = parkingZone === 'Standard' ? 1.0 : 0.5;
      const classroomBays = Math.ceil(safeClassrooms * classroomFactor);
      const officeBays = Math.ceil(safeOffices * officeFactor);
      const totalBaysRequired = stopAndDropBays + classroomBays + officeBays;

      return {
        useCategory,
        parkingZone,
        stopAndDropBays,
        classroomBays,
        officeBays,
        consultingRoomBays: 0,
        ratioPerConsultingRoom: null,
        baseDwellingBays: 0,
        totalBaysRequired,
        policyReference: `CoCT DMS Item 137 (${parkingZone} Area — Place of instruction)`,
        rationale: `Place of instruction in ${parkingZone} area: ${stopAndDropBays} stop-and-drop bay${stopAndDropBays === 1 ? '' : 's'} (1 per 20 learners${parkingZone === 'PT1' ? ', PT1 reduced' : ''}), ${classroomBays} classroom bay${classroomBays === 1 ? '' : 's'} (${safeClassrooms} classroom${safeClassrooms === 1 ? '' : 's'}), and ${officeBays} office bay${officeBays === 1 ? '' : 's'} (${safeOffices} office${safeOffices === 1 ? '' : 's'}).`,
      };
    }

    // Clinic or Medical consulting rooms (2.5 to 5 bays per consulting room by PT zone)
    const ratioPerConsultingRoom =
      parkingZone === 'PT1'
        ? 2.5
        : useCategory === 'MEDICAL_CONSULTING_ROOMS'
          ? 5.0
          : 4.0;
    const consultingRoomBays = Math.ceil(safeConsultingRooms * ratioPerConsultingRoom);
    const label =
      useCategory === 'MEDICAL_CONSULTING_ROOMS' ? 'Medical consulting rooms' : 'Clinic';

    return {
      useCategory,
      parkingZone,
      stopAndDropBays: 0,
      classroomBays: 0,
      officeBays: 0,
      consultingRoomBays,
      ratioPerConsultingRoom,
      baseDwellingBays: 0,
      totalBaysRequired: consultingRoomBays,
      policyReference: `CoCT DMS Item 137 (${parkingZone} Area — ${label})`,
      rationale: `${label} in ${parkingZone} area: ${ratioPerConsultingRoom} bays per consulting room across ${safeConsultingRooms} consulting room${safeConsultingRooms === 1 ? '' : 's'} (${consultingRoomBays} off-street bay${consultingRoomBays === 1 ? '' : 's'}).`,
    };
  }

  /**
   * Computes City of Cape Town DMS Item 137 off-street parking bay requirements
   * for Purpose-Built Student Accommodation (PBSA) under Boarding house
   * (per habitable room) and Institution (per bed) use classifications across
   * Standard, PT1, and PT2 zones.
   */
  public static calculatePbsaParking(options: PbsaParkingOptions): PbsaParkingSchedule {
    const sanitizeCount = (value: number | undefined): number | null =>
      typeof value === 'number' && Number.isFinite(value)
        ? Math.max(0, Math.floor(value))
        : null;

    const legacyCount = sanitizeCount(options.bedsOrHabitableRooms);
    const habitableRooms = sanitizeCount(options.habitableRooms) ?? legacyCount ?? 0;
    const beds = sanitizeCount(options.beds) ?? legacyCount ?? 0;
    const { useCategory, parkingZone } = options;
    const unitBasis: 'habitable room' | 'bed' =
      useCategory === 'BOARDING_HOUSE' ? 'habitable room' : 'bed';
    const activeUnitCount = useCategory === 'BOARDING_HOUSE' ? habitableRooms : beds;

    if (parkingZone === 'PT2') {
      return {
        useCategory,
        parkingZone,
        activeUnitCount,
        habitableRooms,
        beds,
        bedsOrHabitableRooms: activeUnitCount,
        ratioPerUnit: 0,
        unitBasis,
        totalBaysRequired: 0,
        policyReference: 'CoCT DMS Item 137 (PT2 Zone — zero off-street minimum)',
        rationale: `PT2 Public Transport Zone carries zero minimum off-street parking bays under CoCT DMS Item 137 (${activeUnitCount} ${unitBasis}${activeUnitCount === 1 ? '' : 's'} assessed).`,
      };
    }

    const ratioTable: Record<PbsaParkingUseCategory, { Standard: number; PT1: number }> = {
      BOARDING_HOUSE: { Standard: 1.25, PT1: 0.75 },
      INSTITUTION: { Standard: 0.5, PT1: 0.25 },
    };

    const ratioPerUnit = ratioTable[useCategory][parkingZone];
    const totalBaysRequired = Math.ceil(activeUnitCount * ratioPerUnit);
    const categoryLabel =
      useCategory === 'BOARDING_HOUSE' ? 'Boarding house' : 'Institution (student residence)';

    return {
      useCategory,
      parkingZone,
      activeUnitCount,
      habitableRooms,
      beds,
      bedsOrHabitableRooms: activeUnitCount,
      ratioPerUnit,
      unitBasis,
      totalBaysRequired,
      policyReference: `CoCT DMS Item 137 (${parkingZone} Area)`,
      rationale: `${categoryLabel} in ${parkingZone} area: ${ratioPerUnit} bay(s) per ${unitBasis} across ${activeUnitCount} ${unitBasis}${activeUnitCount === 1 ? '' : 's'} (${totalBaysRequired} bay${totalBaysRequired === 1 ? '' : 's'} required).`,
    };
  }

  /**
   * Computes City of Cape Town DMS Item 137 off-street parking bay requirements
   * for social-facility uses:
   *  - Place of instruction (ECD / Crèche / School): stop-and-drop bays (1 per 20 learners)
   *    plus classroom/staff bays across Standard, PT1, and PT2 zones.
   *  - Clinic & Medical consulting rooms: 2.5 to 5 bays per consulting room / practitioner
   *    across Standard, PT1, and PT2 zones.
   */
  public static calculateSocialUseParking(options: {
    useCategory: SocialUseParkingCategory;
    unitCount: number;
    parkingZone?: 'Standard' | 'PT1' | 'PT2';
  }): SocialUseParkingSchedule {
    const safeUnits = Number.isFinite(options.unitCount)
      ? Math.max(0, Math.floor(options.unitCount))
      : 0;
    const parkingZone: 'Standard' | 'PT1' | 'PT2' = options.parkingZone ?? 'Standard';
    const { useCategory } = options;

    if (useCategory === 'PLACE_OF_INSTRUCTION') {
      if (parkingZone === 'PT2') {
        return {
          useCategory,
          parkingZone,
          unitCount: safeUnits,
          unitLabel: 'learners',
          stopAndDropBays: 0,
          staffOrPractitionerBays: 0,
          totalBaysRequired: 0,
          ratioSummary: '0 bays (PT2 Public Transport Zone exemption)',
          policyReference: 'CoCT DMS Item 137 (PT2 Zone — zero off-street minimum)',
          rationale:
            'PT2 Public Transport Zone carries zero minimum off-street parking bays under DMS Item 137 (safe drop-off access remains subject to municipal transport sign-off).',
        };
      }

      const stopAndDropBays = safeUnits > 0 ? Math.ceil(safeUnits / 20) : 0;
      const staffOrPractitionerBays =
        safeUnits > 0
          ? parkingZone === 'Standard'
            ? Math.ceil(safeUnits / 20)
            : Math.ceil(safeUnits / 30)
          : 0;
      const totalBaysRequired = stopAndDropBays + staffOrPractitionerBays;
      const ratioSummary =
        parkingZone === 'Standard'
          ? '1 stop-and-drop bay / 20 learners + 1 staff/classroom bay / 20 learners'
          : '1 stop-and-drop bay / 20 learners + 1 staff bay / 30 learners (PT1)';

      return {
        useCategory,
        parkingZone,
        unitCount: safeUnits,
        unitLabel: 'learners',
        stopAndDropBays,
        staffOrPractitionerBays,
        totalBaysRequired,
        ratioSummary,
        policyReference: `CoCT DMS Item 137 (${parkingZone} Area — Place of instruction)`,
        rationale: `Place of instruction (${safeUnits} learner${safeUnits === 1 ? '' : 's'}) in ${parkingZone} area: ${stopAndDropBays} stop-and-drop bay${stopAndDropBays === 1 ? '' : 's'} (1 per 20 learners) plus ${staffOrPractitionerBays} staff/classroom bay${staffOrPractitionerBays === 1 ? '' : 's'}.`,
      };
    }

    // CLINIC or MEDICAL_CONSULTING_ROOMS (DMS Item 137: 2.5 to 5 bays per consulting room)
    if (parkingZone === 'PT2') {
      return {
        useCategory,
        parkingZone,
        unitCount: safeUnits,
        unitLabel: 'consulting rooms',
        stopAndDropBays: 0,
        staffOrPractitionerBays: 0,
        totalBaysRequired: 0,
        ratioSummary: '0 bays (PT2 Public Transport Zone exemption)',
        policyReference: 'CoCT DMS Item 137 (PT2 Zone — zero off-street minimum)',
        rationale:
          'PT2 Public Transport Zone carries zero minimum off-street parking bays under DMS Item 137.',
      };
    }

    const ratioPerRoom =
      useCategory === 'MEDICAL_CONSULTING_ROOMS'
        ? parkingZone === 'Standard'
          ? 5.0
          : 2.5
        : parkingZone === 'Standard'
          ? 4.0
          : 2.5;

    const practitionerBays = safeUnits > 0 ? Math.ceil(safeUnits * ratioPerRoom) : 0;
    const label =
      useCategory === 'MEDICAL_CONSULTING_ROOMS' ? 'Medical consulting rooms' : 'Clinic';

    return {
      useCategory,
      parkingZone,
      unitCount: safeUnits,
      unitLabel: 'consulting rooms',
      stopAndDropBays: 0,
      staffOrPractitionerBays: practitionerBays,
      totalBaysRequired: practitionerBays,
      ratioSummary: `${ratioPerRoom} bays / consulting room (${parkingZone})`,
      policyReference: `CoCT DMS Item 137 (${parkingZone} Area — ${label})`,
      rationale: `${label} (${safeUnits} consulting room${safeUnits === 1 ? '' : 's'}) in ${parkingZone} area: ${ratioPerRoom} bays per consulting room (${practitionerBays} bay${practitionerBays === 1 ? '' : 's'} required).`,
    };
  }
}
