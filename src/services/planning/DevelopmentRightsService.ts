/**
 * ============================================================
 * FILE: src/services/planning/DevelopmentRightsService.ts
 * PURPOSE:
 *   Domain service implementing statutory City of Cape Town Development
 *   Management Scheme (DMS 2015) development rights, secondary dwelling
 *   feasibility ("granny flat" rights under MPBL §35), coverage ceilings,
 *   building line setbacks, parking concessions, and commercial bulk rights.
 *
 * RESPONSIBILITIES:
 *   - Normalize arbitrary zoning strings to DMS 2015 statutory codes (e.g. SR1, GB5, MU2)
 *   - Evaluate secondary dwelling feasibility under Municipal Planning By-Law (MPBL §35)
 *   - Calculate statutory site coverage ceilings and maximum permissible coverage footprints
 *   - Calculate maximum permissible Gross Floor Area (GFA) and floor factor bulk rights
 *   - Apply statutory building line setback schedules (street, common, rear) based on erf extent
 *   - Apply Public Transport parking zone concessions (Standard, PT1, PT2)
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
 *   - SecondaryDwellingFeasibility (interface)
 *   - CommercialBulkRights (interface)
 *   - DevelopmentRightsResult (interface)
 *   - EvaluateDevelopmentRightsOptions (interface)
 *
 * DEPENDENCIES:
 *   - Pure TypeScript domain logic (hermetic, zero external runtime dependencies)
 *
 * DATA FLOW:
 *   Input:
 *     { zoningCode, erfAreaSqm, existingGfaSqm?, parkingZone? }
 *   Output:
 *     DevelopmentRightsResult (zoning, coverage, GFA, setbacks, secondaryDwelling, commercialBulk, parkingStandard)
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Added DMS Item 137 per-guest-room hospitality parking schedule
 *     (calculateHospitalityParking) across Standard, PT1, and PT2 zones.
 *   - 2026-09-14: Created for Planning Scheme & Heritage Spatial Register Package (Task 2).
 *
 * AI AGENT NOTES:
 *   - MPBL §35 grants secondary dwellings as an automatic primary right for SR1 and SR2.
 *   - Always clamp numeric calculations to prevent negative floor areas or NaN values.
 * ============================================================
 */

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
  permitted: boolean; // Primary right for SR1/SR2 under MPBL §35
  status: 'primary_right' | 'conditional_consent' | 'prohibited';
  maxFootprintSqm: number; // Math.min(120, existingGfaSqm ? Math.round(existingGfaSqm * 0.5) : 120)
  maxHeightWallPlateM: number; // 6.0m
  maxHeightRoofM: number; // 8.0m
  parkingBaysRequired: number; // Standard: 1, PT1: 0.5 (or 1), PT2: 0
  siteCoverageCeilingPct: number; // e.g. <200m²: 80%, 200-350m²: 65%, 350-500m²: 60%, 500-1000m²: 50%, >1000m²: 40%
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
}

export interface EvaluateDevelopmentRightsOptions {
  zoningCode: string;
  erfAreaSqm: number;
  existingGfaSqm?: number;
  parkingZone?: 'Standard' | 'PT1' | 'PT2';
}

export type HospitalityAccommodationType =
  | 'bed_and_breakfast'
  | 'guest_house'
  | 'hotel';

export interface HospitalityParkingOptions {
  accommodationType: HospitalityAccommodationType;
  guestRooms: number;
  parkingZone?: 'Standard' | 'PT1' | 'PT2';
  residentOperator?: boolean;
}

export interface HospitalityParkingResult {
  accommodationType: HospitalityAccommodationType;
  parkingZone: 'Standard' | 'PT1' | 'PT2';
  guestRooms: number;
  guestRoomRatio: number;
  requiredGuestBays: number;
  residentOrManagerBays: number;
  totalBaysRequired: number;
  statutoryCitation: string;
  notes: string[];
}

import {
  DMS_2015_RULES_MATRIX,
  normalizeDmsZoningCode,
  resolveSr1Envelope,
  type DmsZoneRules,
} from '../permitwise/dms2015RulesMatrix';

export class DevelopmentRightsService {
  /**
   * Evaluates comprehensive City of Cape Town Development Management Scheme (DMS 2015)
   * development rights, coverage ceilings, setbacks, secondary dwelling feasibility,
   * commercial bulk factors, and parking standards.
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

    // 1. Single Residential (SR1 / SR2) — MPBL §35 Secondary Dwelling Feasibility
    if (normalizedCode === 'SR1' || normalizedCode === 'SR2') {
      return this.evaluateSingleResidentialRights(
        normalizedCode,
        category,
        safeErfArea,
        options.existingGfaSqm,
        parkingZone
      );
    }

    const rules = Object.prototype.hasOwnProperty.call(DMS_2015_RULES_MATRIX, normalizedCode)
      ? DMS_2015_RULES_MATRIX[normalizedCode]
      : null;

    if (rules) {
      // 2. Commercial / Mixed-Use (GB1-GB7, MU1-MU3, LB1-LB2) — Commercial Bulk Rights
      if (rules.category === 'COMMERCIAL' || rules.category === 'MIXED_USE') {
        return this.evaluateCommercialRights(
          normalizedCode,
          rules,
          category,
          safeErfArea,
          parkingZone
        );
      }

      // 3. General Residential (GR1-GR6)
      if (rules.category === 'RESIDENTIAL') {
        return this.evaluateGeneralResidentialRights(
          normalizedCode,
          rules,
          category,
          safeErfArea,
          parkingZone
        );
      }

      // 4. Industrial / Open Space / Community (GI1-2, OS1-3, CO1-2) from canonical registry
      return this.evaluateRegistryZoneRights(
        normalizedCode,
        rules,
        category,
        safeErfArea,
        parkingZone
      );
    }

    // 5. Fallback for unlisted zones
    return this.evaluateFallbackRights(
      normalizedCode,
      category,
      safeErfArea,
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
   * Evaluates SR1 / SR2 residential rights and MPBL §35 secondary dwelling feasibility
   * using the canonical DMS 2015 registry.
   */
  private static evaluateSingleResidentialRights(
    zoningCode: string,
    zoningCategory: DevelopmentRightsResult['zoningCategory'],
    erfAreaSqm: number,
    existingGfaSqm: number | undefined,
    parkingZone: 'Standard' | 'PT1' | 'PT2'
  ): DevelopmentRightsResult {
    let coveragePct: number;
    let streetSetbackM: number;
    let commonSetbackM: number;
    let rearSetbackM: number;
    let maxCoverageSqm: number;
    let maxGfaSqm: number;

    if (zoningCode === 'SR2') {
      const sr2Rules = DMS_2015_RULES_MATRIX.SR2;
      coveragePct = sr2Rules.maxCoveragePct ?? 80;
      streetSetbackM = sr2Rules.streetSetbackM ?? 1.0;
      commonSetbackM = sr2Rules.commonSetbackM ?? 0.0;
      rearSetbackM = commonSetbackM;
      maxCoverageSqm = erfAreaSqm > 0 ? Math.round((erfAreaSqm * coveragePct) / 100) : 0;
      maxGfaSqm = erfAreaSqm > 0 ? Math.round(erfAreaSqm * (sr2Rules.maxFloorFactor ?? 1.0)) : 0;
    } else {
      const sr1Envelope = resolveSr1Envelope(erfAreaSqm);
      coveragePct = sr1Envelope.coveragePct;
      streetSetbackM = sr1Envelope.streetSetbackM;
      commonSetbackM = sr1Envelope.commonSetbackM;
      rearSetbackM = sr1Envelope.commonSetbackM;
      maxCoverageSqm = erfAreaSqm > 0 ? Math.round((erfAreaSqm * coveragePct) / 100) : 0;
      maxGfaSqm = erfAreaSqm > 0 ? Math.round(sr1Envelope.permissibleGfaSqm) : 0;
    }

    // 2. Secondary Dwelling Feasibility (MPBL §35)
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
      siteCoverageCeilingPct: coveragePct,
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
      coveragePct,
      maxGfaSqm,
      secondaryDwelling,
      commercialBulk: null,
      setbacks: {
        streetSetbackM,
        commonSetbackM,
        rearSetbackM,
      },
      parkingStandard: {
        zone: parkingZone,
        mainDwellingBays,
        secondaryDwellingBays: secondDwellingBays,
        totalBaysRequired,
      },
    };
  }

  /**
   * Evaluates Commercial / Mixed-Use rights (GB1-GB7, MU1-MU3, LB1-LB2)
   * from the canonical DMS 2015 registry.
   */
  private static evaluateCommercialRights(
    zoningCode: string,
    rules: DmsZoneRules,
    zoningCategory: DevelopmentRightsResult['zoningCategory'],
    erfAreaSqm: number,
    parkingZone: 'Standard' | 'PT1' | 'PT2'
  ): DevelopmentRightsResult {
    const floorFactor = rules.maxFloorFactor ?? 1.5;
    const maxHeightM = rules.maxHeightM ?? 15.0;
    const coverageCeilingPct = rules.maxCoveragePct ?? 100;
    const maxPermissibleGfaSqm = erfAreaSqm > 0 ? Math.round(erfAreaSqm * floorFactor) : 0;
    const maxCoverageSqm =
      erfAreaSqm > 0 ? Math.round((erfAreaSqm * coverageCeilingPct) / 100) : 0;

    const commercialBulk: CommercialBulkRights = {
      floorFactor,
      maxPermissibleGfaSqm,
      maxHeightM,
      primaryUses: rules.primaryUses.map((u) => u.useName),
      coverageCeilingPct,
    };

    const streetSetbackM = rules.streetSetbackM ?? 0.0;
    const commonSetbackM = rules.commonSetbackM ?? 0.0;

    return {
      zoningCode,
      zoningCategory,
      erfAreaSqm,
      maxCoverageSqm,
      coveragePct: coverageCeilingPct,
      maxGfaSqm: maxPermissibleGfaSqm,
      secondaryDwelling: null,
      commercialBulk,
      setbacks: {
        streetSetbackM,
        commonSetbackM,
        rearSetbackM: commonSetbackM,
      },
      parkingStandard: {
        zone: parkingZone,
        mainDwellingBays: 0,
        secondaryDwellingBays: 0,
        totalBaysRequired: 0,
      },
    };
  }

  /**
   * Evaluates General Residential rights (GR1-GR6) from the canonical DMS 2015 registry.
   */
  private static evaluateGeneralResidentialRights(
    zoningCode: string,
    rules: DmsZoneRules,
    zoningCategory: DevelopmentRightsResult['zoningCategory'],
    erfAreaSqm: number,
    parkingZone: 'Standard' | 'PT1' | 'PT2'
  ): DevelopmentRightsResult {
    const floorFactor = rules.maxFloorFactor ?? 1.0;
    const coveragePct = rules.maxCoveragePct ?? 60;
    const streetSetbackM = rules.streetSetbackM ?? 4.5;
    const commonSetbackM = rules.commonSetbackM ?? 4.5;
    const maxGfaSqm = erfAreaSqm > 0 ? Math.round(erfAreaSqm * floorFactor) : 0;
    const maxCoverageSqm = erfAreaSqm > 0 ? Math.round((erfAreaSqm * coveragePct) / 100) : 0;
    const dwellingBays = parkingZone === 'PT2' ? 0 : 1;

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
        streetSetbackM,
        commonSetbackM,
        rearSetbackM: commonSetbackM,
      },
      parkingStandard: {
        zone: parkingZone,
        mainDwellingBays: dwellingBays,
        secondaryDwellingBays: 0,
        totalBaysRequired: dwellingBays,
      },
    };
  }

  /**
   * Evaluates Industrial, Open Space, and Community zones (GI1-2, OS1-3, CO1-2)
   * directly from the canonical DMS 2015 registry.
   */
  private static evaluateRegistryZoneRights(
    zoningCode: string,
    rules: DmsZoneRules,
    zoningCategory: DevelopmentRightsResult['zoningCategory'],
    erfAreaSqm: number,
    parkingZone: 'Standard' | 'PT1' | 'PT2'
  ): DevelopmentRightsResult {
    const coveragePct = rules.maxCoveragePct ?? 50;
    const floorFactor = rules.maxFloorFactor ?? 1.0;
    const streetSetbackM = rules.streetSetbackM ?? 5.0;
    const commonSetbackM = rules.commonSetbackM ?? 3.0;
    const maxCoverageSqm = erfAreaSqm > 0 ? Math.round((erfAreaSqm * coveragePct) / 100) : 0;
    const maxGfaSqm = erfAreaSqm > 0 ? Math.round(erfAreaSqm * floorFactor) : 0;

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
        streetSetbackM,
        commonSetbackM,
        rearSetbackM: commonSetbackM,
      },
      parkingStandard: {
        zone: parkingZone,
        mainDwellingBays: 0,
        secondaryDwellingBays: 0,
        totalBaysRequired: 0,
      },
    };
  }

  /**
   * Fallback evaluation for other or unlisted zones.
   */
  private static evaluateFallbackRights(
    zoningCode: string,
    zoningCategory: DevelopmentRightsResult['zoningCategory'],
    erfAreaSqm: number,
    parkingZone: 'Standard' | 'PT1' | 'PT2'
  ): DevelopmentRightsResult {
    const coveragePct = zoningCategory === 'Open Space' ? 5 : 50;
    const floorFactor = zoningCategory === 'Open Space' ? 0.05 : 1.0;
    const maxCoverageSqm = erfAreaSqm > 0 ? Math.round((erfAreaSqm * coveragePct) / 100) : 0;
    const maxGfaSqm = erfAreaSqm > 0 ? Math.round(erfAreaSqm * floorFactor) : 0;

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
        streetSetbackM: 3.5,
        commonSetbackM: 1.5,
        rearSetbackM: 1.5,
      },
      parkingStandard: {
        zone: parkingZone,
        mainDwellingBays: 0,
        secondaryDwellingBays: 0,
        totalBaysRequired: 0,
      },
    };
  }

  /**
   * Computes CoCT DMS Schedule 3 Item 137 off-street parking bays for transient
   * lodging (Bed and breakfast establishment, Guest house, and Hotel / Boutique hotel)
   * across Standard, PT1, and PT2 public transport parking zones.
   */
  public static calculateHospitalityParkingBays(
    options: HospitalityParkingOptions
  ): HospitalityParkingResult {
    const parkingZone = options.parkingZone ?? 'Standard';
    const guestRooms = Math.max(0, Math.floor(Number.isFinite(options.guestRooms) ? options.guestRooms : 0));
    const residentOperator = options.residentOperator ?? (options.accommodationType === 'bed_and_breakfast');

    if (parkingZone === 'PT2') {
      return {
        accommodationType: options.accommodationType,
        parkingZone,
        guestRooms,
        guestRoomRatio: 0,
        requiredGuestBays: 0,
        residentOrManagerBays: 0,
        totalBaysRequired: 0,
        statutoryCitation: 'CoCT MPBL Schedule 3 Item 137 (PT2 Area)',
        notes: [
          'PT2 public transport zone grants 0 minimum off-street parking bays under Item 137.',
        ],
      };
    }

    if (options.accommodationType === 'bed_and_breakfast') {
      const ratio = parkingZone === 'PT1' ? 0.75 : 1.0;
      const requiredGuestBays = Math.ceil(guestRooms * ratio);
      const residentOrManagerBays = residentOperator ? 1 : 0;
      return {
        accommodationType: options.accommodationType,
        parkingZone,
        guestRooms,
        guestRoomRatio: ratio,
        requiredGuestBays,
        residentOrManagerBays,
        totalBaysRequired: requiredGuestBays + residentOrManagerBays,
        statutoryCitation: `CoCT MPBL Schedule 3 Item 137 (${parkingZone} Area)`,
        notes: [
          `${ratio} bay per guest bedroom (${requiredGuestBays} guest bays) plus ${residentOrManagerBays} resident operator bay.`,
        ],
      };
    }

    if (options.accommodationType === 'guest_house') {
      const ratio = parkingZone === 'PT1' ? 0.75 : 1.25;
      const requiredGuestBays = Math.ceil(guestRooms * ratio);
      const residentOrManagerBays = parkingZone === 'PT1' ? 0 : 1;
      return {
        accommodationType: options.accommodationType,
        parkingZone,
        guestRooms,
        guestRoomRatio: ratio,
        requiredGuestBays,
        residentOrManagerBays,
        totalBaysRequired: requiredGuestBays + residentOrManagerBays,
        statutoryCitation: `CoCT MPBL Schedule 3 Item 137 (${parkingZone} Area)`,
        notes: [
          `${ratio} bays per guest bedroom (${requiredGuestBays} guest bays)${residentOrManagerBays > 0 ? ' plus 1 manager/service bay' : ''}.`,
        ],
      };
    }

    // Hotel / Boutique Hotel
    const ratio = parkingZone === 'PT1' ? 0.5 : 0.75;
    const requiredGuestBays = Math.ceil(guestRooms * ratio);
    return {
      accommodationType: 'hotel',
      parkingZone,
      guestRooms,
      guestRoomRatio: ratio,
      requiredGuestBays,
      residentOrManagerBays: 0,
      totalBaysRequired: requiredGuestBays,
      statutoryCitation: `CoCT MPBL Schedule 3 Item 137 (${parkingZone} Area)`,
      notes: [
        `${ratio} bays per hotel bedroom (${requiredGuestBays} bays total; excludes ancillary conference/restaurant bays).`,
      ],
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
