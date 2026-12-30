/**
 * ============================================================
 * FILE: src/services/planning/DevelopmentRightsService.ts
 * PURPOSE:
 *   Domain service implementing statutory City of Cape Town Development
 *   Management Scheme (DMS 2015) development rights, secondary dwelling
 *   feasibility (CoCT DMS Items 21(b), 26(a), and 53), coverage ceilings,
 *   building line setbacks, parking concessions, and commercial bulk rights,
 *   sourced exclusively from the schema-validated DmsScheduleRepository.
 *
 * RESPONSIBILITIES:
 *   - Normalize arbitrary zoning strings to DMS 2015 statutory codes (e.g. SR1, GB5, MU2)
 *   - Query DmsScheduleRepository for all 27 standard CoCT DMS 2015 zones and SR1 bands
 *   - Evaluate secondary dwelling feasibility under CoCT DMS Items 21(b), 26(a), and 53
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
 *   - 2026-12-29: Corrected SR1/SR2 second-dwelling math to match CoCT DMS Items 21(b),
 *     22, 26(a), 53, and 137 (main-dwelling floor space rule, 6.0m free-standing roof
 *     height, no statutory SR1 coverage cap, and 2 main dwelling bays on Standard erven >350m²).
 *   - 2026-12-29: Added DMS Item 137 per-guest-room hospitality parking schedule
 *     (calculateHospitalityParking) across Standard, PT1, and PT2 zones.
 *   - 2026-09-14: Created for Planning Scheme & Heritage Spatial Register Package (Task 2).
 *   - 2026-12-29: Deleted hardcoded COMMERCIAL_ZONES_CONFIG, GENERAL_RESIDENTIAL_CONFIG,
 *     and SR1 extent tables; all limits now resolve exclusively from DmsScheduleRepository.
 *
 * AI AGENT NOTES:
 *   - CoCT DMS Item 21(b) (SR1 additional use right) and Item 26(a) (SR2 primary right)
 *     govern second dwellings subject to DMS Item 53 conditions.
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
  permitted: boolean; // Permitted under CoCT DMS Item 21(b) (SR1) / Item 26(a) (SR2) & Item 53
  status: 'primary_right' | 'conditional_consent' | 'prohibited';
  maxFootprintSqm: number | null; // DMS Item 53(a): limited to main dwelling floor space; null when main GFA is omitted
  maxHeightWallPlateM: number; // 6.0m
  maxHeightRoofM: number; // 6.0m to top of roof for a free-standing second dwelling (DMS Item 53(b))
  parkingBaysRequired: number; // Standard: 1, PT1: 1, PT2: 0 (DMS Item 137)
  siteCoverageCeilingPct: number | null; // null for SR1 (no statutory coverage cap under DMS Item 22); envelope.coveragePct for SR2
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

export interface DevelopmentRightsResult {
  zoningCode: string;
  zoningCategory: 'Residential' | 'Commercial' | 'Industrial' | 'Mixed-Use' | 'Open Space' | 'Other';
  erfAreaSqm: number;
  maxCoverageSqm: number;
  coveragePct: number;
  hasStatutoryCoverageLimit?: boolean;
  maxGfaSqm: number;
  secondaryDwelling: SecondaryDwellingFeasibility | null;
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

    // 1. Single Residential (SR1 / SR2) — CoCT DMS Items 21(b), 26(a) & 53 Secondary Dwelling Feasibility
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
    if (code.startsWith('GI') || code === 'LI') {
      return 'Industrial';
    }
    if (code.startsWith('OS')) {
      return 'Open Space';
    }
    return 'Other';
  }

  /**
   * Evaluates SR1 / SR2 residential rights and CoCT DMS Items 21(b), 26(a), 22, 53 & 137
   * secondary dwelling feasibility from the canonical DmsScheduleRepository envelope.
   */
  private static evaluateSingleResidentialRights(
    zoningCode: string,
    zoningCategory: DevelopmentRightsResult['zoningCategory'],
    erfAreaSqm: number,
    envelope: ResolvedZoneEnvelope,
    existingGfaSqm: number | undefined,
    parkingZone: 'Standard' | 'PT1' | 'PT2'
  ): DevelopmentRightsResult {
    // DMS Item 22 prescribes no statutory site-coverage cap for SR1; keep numeric
    // coverage fields backward-compatible (100% / full erfAreaSqm) for massing callers.
    const isSr1 = zoningCode === 'SR1';
    const hasStatutoryCoverageLimit = !isSr1;
    const coveragePct = isSr1 ? 100 : envelope.coveragePct;
    const maxCoverageSqm =
      erfAreaSqm > 0
        ? isSr1
          ? Math.round(erfAreaSqm)
          : Math.round(envelope.maxCoverageSqm)
        : 0;
    const maxGfaSqm = erfAreaSqm > 0 ? Math.round(envelope.permissibleGfaSqm) : 0;

    // Secondary Dwelling Feasibility (CoCT DMS Item 53(a)):
    // Floor space may not exceed the total floor space of the main dwelling unit.
    // Returns null when existing main-dwelling GFA is omitted so callers do not fabricate a cap.
    const maxFootprintSqm =
      existingGfaSqm !== undefined && Number.isFinite(existingGfaSqm) && existingGfaSqm > 0
        ? Math.round(existingGfaSqm)
        : null;

    // Parking rules (CoCT DMS Item 137):
    // Standard area >350m²: 2 bays main dwelling + 1 bay second dwelling (3 total)
    // Standard area <=350m² or PT1: 1 bay main dwelling + 1 bay second dwelling (2 total)
    // PT2: 0 bays main dwelling + 0 bays second dwelling (0 total)
    const secondDwellingBays = parkingZone === 'PT2' ? 0 : 1;
    const mainDwellingBays =
      parkingZone === 'PT2'
        ? 0
        : parkingZone === 'Standard' && erfAreaSqm > 350
          ? 2
          : 1;
    const totalBaysRequired = mainDwellingBays + secondDwellingBays;

    const policyReference =
      zoningCode === 'SR2'
        ? 'CoCT DMS Item 26(a) & Item 53'
        : 'CoCT DMS Item 21(b) & Item 53';

    const secondaryDwelling: SecondaryDwellingFeasibility = {
      permitted: true,
      status: 'primary_right',
      maxFootprintSqm,
      maxHeightWallPlateM: 6.0,
      maxHeightRoofM: 6.0,
      parkingBaysRequired: secondDwellingBays,
      siteCoverageCeilingPct: isSr1 ? null : envelope.coveragePct,
      policyReference,
      conditions: [
        'Must comply with applicable DMS building line setbacks and floor space limits',
        'Requires 1 additional off-street parking bay for the second dwelling (0 bays in PT2 zone under DMS Item 137)',
        'Second dwelling total floor space may not exceed the main dwelling floor space (DMS Item 53(a))',
        'Free-standing second dwelling maximum height is 6.0m to top of roof (DMS Item 53(b)); building plans must be submitted to City of Cape Town',
      ],
    };

    return {
      zoningCode,
      zoningCategory,
      erfAreaSqm,
      maxCoverageSqm,
      coveragePct,
      hasStatutoryCoverageLimit,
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
      maxCoverageSqm: erfAreaSqm > 0 ? Math.round(envelope.maxCoverageSqm) : 0,
      coveragePct: envelope.coveragePct,
      maxGfaSqm: erfAreaSqm > 0 ? Math.round(envelope.permissibleGfaSqm) : 0,
      secondaryDwelling: null,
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
}
