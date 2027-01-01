/**
 * ============================================================
 * FILE: src/services/planning/SharedParkingService.ts
 * PURPOSE:
 *   Deterministic City of Cape Town DMS Item 137 off-street parking and
 *   DMS Item 138 combined/shared parking optimization engine. Computes
 *   weekday and weekend time-of-day occupancy matrices across mixed land uses
 *   and quantifies bay savings versus unshared DMS Item 137 totals.
 *
 * RESPONSIBILITIES:
 *   - Compute unshared DMS Item 137 off-street parking bay requirements across
 *     Standard, PT1, and PT2 zones for residential, office, retail, restaurant,
 *     hotel, PBSA, and industrial land uses.
 *   - Fail closed when live PT1/PT2 coverage is UNKNOWN_COVERAGE: disable
 *     unverified PT1/PT2 reductions and evaluate at Standard baseline unless
 *     the user explicitly enables a labeled manual override.
 *   - Compute Weekday and Weekend time-of-day occupancy matrices (6 slots each)
 *     under DMS Item 138 and compare simultaneous peak demand against unshared
 *     DMS Item 137 totals to derive bay savings and percentage reduction.
 *   - Attach primary-source statutory citations from statutoryCitationRegistry.
 *
 * ARCHITECTURE ROLE:
 *   Pure-TypeScript domain service consumed by transportImpactRoutes.ts,
 *   TransportImpactWorkbench.tsx, and sealed PDF brief generation.
 *
 * KEY ELEMENTS:
 *   - DMS_ITEM_137_PARKING_RATIOS
 *   - DMS_ITEM_138_TIME_SLOTS
 *   - DMS_ITEM_138_OCCUPANCY_FACTORS
 *   - SharedParkingService.evaluateSharedParking()
 *
 * DEPENDENCIES:
 *   - ./TrafficImpactService (TransportLandUseInput, TransportLandUseType, TMH17_TRIP_RATES)
 *   - ./transportSpatialAdapter (ParkingZoneClassification, TransportCoverageStatus)
 *   - ../permitwise/statutoryCitationRegistry
 *   - ../dossierStatutoryConstants
 *
 * DATA FLOW:
 *   Input:  Mixed-use land-use list + parking zone coverage & optional manual override
 *   Output: SharedParkingResult with unshared totals, Weekday/Weekend matrices, and bay savings
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial implementation for TMH 16/17 transport workbench.
 * ============================================================
 */

import {
  TMH17_TRIP_RATES,
  type TransportLandUseInput,
  type TransportLandUseType,
} from './TrafficImpactService';
import type {
  ParkingZoneClassification,
  TransportCoverageStatus,
} from './transportSpatialAdapter';
import {
  getStatutoryCitation,
  type StatutoryCitationEntry,
} from '../permitwise/statutoryCitationRegistry';
import { TRANSPORT_IMPACT_STATUTORY_DISCLAIMER } from '../dossierStatutoryConstants';

export interface DmsItem137RatioSpec {
  /** Bays per unit (or per 100 m2 GLA when rateBasisDivisor === 100). */
  Standard: number;
  PT1: number;
  PT2: number;
  rateBasisDivisor: 1 | 100;
  ratioBasisLabel: string;
}

/**
 * Indicative City of Cape Town DMS Item 137 / Table 13 off-street parking
 * ratios across Standard, PT1, and PT2 public transport areas.
 */
export const DMS_ITEM_137_PARKING_RATIOS: Readonly<
  Record<TransportLandUseType, DmsItem137RatioSpec>
> = Object.freeze({
  residential: {
    Standard: 1.75,
    PT1: 1.0,
    PT2: 0,
    rateBasisDivisor: 1,
    ratioBasisLabel: 'bays / unit',
  },
  office: {
    Standard: 4.0,
    PT1: 2.5,
    PT2: 0,
    rateBasisDivisor: 100,
    ratioBasisLabel: 'bays / 100 m² GLA',
  },
  retail: {
    Standard: 4.0,
    PT1: 2.0,
    PT2: 0,
    rateBasisDivisor: 100,
    ratioBasisLabel: 'bays / 100 m² GLA',
  },
  restaurant: {
    Standard: 6.0,
    PT1: 3.0,
    PT2: 0,
    rateBasisDivisor: 100,
    ratioBasisLabel: 'bays / 100 m² GLA',
  },
  hotel: {
    Standard: 1.0,
    PT1: 0.5,
    PT2: 0,
    rateBasisDivisor: 1,
    ratioBasisLabel: 'bays / room',
  },
  pbsa: {
    Standard: 0.35,
    PT1: 0.2,
    PT2: 0,
    rateBasisDivisor: 1,
    ratioBasisLabel: 'bays / bed',
  },
  industrial: {
    Standard: 2.0,
    PT1: 1.0,
    PT2: 0,
    rateBasisDivisor: 100,
    ratioBasisLabel: 'bays / 100 m² GLA',
  },
});

export type SharedParkingTimeSlotKey =
  | '06:00-08:00'
  | '08:00-12:00'
  | '12:00-14:00'
  | '14:00-17:00'
  | '17:00-22:00'
  | '22:00-06:00';

export const DMS_ITEM_138_TIME_SLOTS: ReadonlyArray<{
  key: SharedParkingTimeSlotKey;
  label: string;
}> = Object.freeze([
  { key: '06:00-08:00', label: 'Early Morning (06:00–08:00)' },
  { key: '08:00-12:00', label: 'Morning (08:00–12:00)' },
  { key: '12:00-14:00', label: 'Midday (12:00–14:00)' },
  { key: '14:00-17:00', label: 'Afternoon (14:00–17:00)' },
  { key: '17:00-22:00', label: 'Evening (17:00–22:00)' },
  { key: '22:00-06:00', label: 'Overnight (22:00–06:00)' },
]);

export interface OccupancySchedule {
  weekday: Readonly<Record<SharedParkingTimeSlotKey, number>>;
  weekend: Readonly<Record<SharedParkingTimeSlotKey, number>>;
}

/**
 * Diurnal parking occupancy percentages (0..100) for DMS Item 138 combined
 * shared-parking modelling across Weekday and Weekend time periods.
 */
export const DMS_ITEM_138_OCCUPANCY_FACTORS: Readonly<
  Record<TransportLandUseType, OccupancySchedule>
> = Object.freeze({
  residential: {
    weekday: {
      '06:00-08:00': 85,
      '08:00-12:00': 55,
      '12:00-14:00': 55,
      '14:00-17:00': 60,
      '17:00-22:00': 90,
      '22:00-06:00': 100,
    },
    weekend: {
      '06:00-08:00': 90,
      '08:00-12:00': 75,
      '12:00-14:00': 70,
      '14:00-17:00': 75,
      '17:00-22:00': 90,
      '22:00-06:00': 100,
    },
  },
  office: {
    weekday: {
      '06:00-08:00': 35,
      '08:00-12:00': 100,
      '12:00-14:00': 90,
      '14:00-17:00': 95,
      '17:00-22:00': 15,
      '22:00-06:00': 5,
    },
    weekend: {
      '06:00-08:00': 5,
      '08:00-12:00': 15,
      '12:00-14:00': 15,
      '14:00-17:00': 10,
      '17:00-22:00': 5,
      '22:00-06:00': 5,
    },
  },
  retail: {
    weekday: {
      '06:00-08:00': 15,
      '08:00-12:00': 75,
      '12:00-14:00': 95,
      '14:00-17:00': 90,
      '17:00-22:00': 65,
      '22:00-06:00': 5,
    },
    weekend: {
      '06:00-08:00': 15,
      '08:00-12:00': 95,
      '12:00-14:00': 100,
      '14:00-17:00': 95,
      '17:00-22:00': 55,
      '22:00-06:00': 5,
    },
  },
  restaurant: {
    weekday: {
      '06:00-08:00': 10,
      '08:00-12:00': 25,
      '12:00-14:00': 75,
      '14:00-17:00': 45,
      '17:00-22:00': 100,
      '22:00-06:00': 15,
    },
    weekend: {
      '06:00-08:00': 10,
      '08:00-12:00': 40,
      '12:00-14:00': 85,
      '14:00-17:00': 65,
      '17:00-22:00': 100,
      '22:00-06:00': 20,
    },
  },
  hotel: {
    weekday: {
      '06:00-08:00': 85,
      '08:00-12:00': 60,
      '12:00-14:00': 60,
      '14:00-17:00': 65,
      '17:00-22:00': 90,
      '22:00-06:00': 100,
    },
    weekend: {
      '06:00-08:00': 90,
      '08:00-12:00': 70,
      '12:00-14:00': 65,
      '14:00-17:00': 75,
      '17:00-22:00': 95,
      '22:00-06:00': 100,
    },
  },
  pbsa: {
    weekday: {
      '06:00-08:00': 80,
      '08:00-12:00': 50,
      '12:00-14:00': 55,
      '14:00-17:00': 60,
      '17:00-22:00': 95,
      '22:00-06:00': 100,
    },
    weekend: {
      '06:00-08:00': 90,
      '08:00-12:00': 75,
      '12:00-14:00': 70,
      '14:00-17:00': 75,
      '17:00-22:00': 90,
      '22:00-06:00': 100,
    },
  },
  industrial: {
    weekday: {
      '06:00-08:00': 60,
      '08:00-12:00': 100,
      '12:00-14:00': 90,
      '14:00-17:00': 95,
      '17:00-22:00': 15,
      '22:00-06:00': 10,
    },
    weekend: {
      '06:00-08:00': 10,
      '08:00-12:00': 25,
      '12:00-14:00': 20,
      '14:00-17:00': 15,
      '17:00-22:00': 5,
      '22:00-06:00': 5,
    },
  },
});

export interface SharedParkingOptions {
  /** Coverage status from live CoCT parkingPt1 query. */
  parkingZoneCoverage: TransportCoverageStatus;
  /** Resolved live parking zone (null when coverage is UNKNOWN_COVERAGE). */
  liveParkingZone: ParkingZoneClassification | null;
  /** Explicit user opt-in for sensitivity testing when live coverage is unavailable. */
  manualOverrideEnabled?: boolean;
  /** Explicit manual parking zone override (only honored when manualOverrideEnabled is true). */
  manualParkingZone?: ParkingZoneClassification | null;
}

export interface UnsharedLandUseParkingRow {
  useType: TransportLandUseType;
  displayName: string;
  quantity: number;
  unitLabel: string;
  ratioApplied: number;
  ratioBasisLabel: string;
  unsharedBays: number;
}

export interface TimeSlotOccupancyRow {
  slotKey: SharedParkingTimeSlotKey;
  slotLabel: string;
  demandByUse: Partial<Record<TransportLandUseType, number>>;
  totalSimultaneousBays: number;
}

export interface SharedParkingResult {
  parkingZoneCoverage: TransportCoverageStatus;
  effectiveParkingZone: ParkingZoneClassification;
  isManualOverride: boolean;
  ptReductionDisabled: boolean;
  unsharedRows: UnsharedLandUseParkingRow[];
  unsharedTotalBays: number;
  sharedPeakBays: number;
  baySavings: number;
  baySavingsPct: number;
  criticalDayType: 'WEEKDAY' | 'WEEKEND';
  criticalSlotKey: SharedParkingTimeSlotKey;
  criticalSlotLabel: string;
  weekdayMatrix: TimeSlotOccupancyRow[];
  weekendMatrix: TimeSlotOccupancyRow[];
  warnings: string[];
  citations: {
    dmsItem137: StatutoryCitationEntry;
    dmsItem138: StatutoryCitationEntry;
  };
  statutoryDisclaimer: string;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export class SharedParkingService {
  /**
   * Computes unshared DMS Item 137 bay totals and DMS Item 138 Weekday/Weekend
   * shared-parking occupancy matrices with fail-closed PT1/PT2 protection.
   */
  public static evaluateSharedParking(
    landUses: ReadonlyArray<TransportLandUseInput>,
    options: SharedParkingOptions,
  ): SharedParkingResult {
    const warnings: string[] = [];
    const manualOverrideEnabled = Boolean(options.manualOverrideEnabled && options.manualParkingZone);

    let effectiveParkingZone: ParkingZoneClassification = 'Standard';
    let isManualOverride = false;
    let ptReductionDisabled = false;

    if (manualOverrideEnabled && options.manualParkingZone) {
      effectiveParkingZone = options.manualParkingZone;
      isManualOverride = true;
      warnings.push(
        `Manual parking zone override active (${effectiveParkingZone}). Confirm official PT1/PT2 boundary status against City of Cape Town GIS before submission.`,
      );
    } else if (options.parkingZoneCoverage === 'UNKNOWN_COVERAGE' || options.liveParkingZone === null) {
      effectiveParkingZone = 'Standard';
      ptReductionDisabled = true;
      warnings.push(
        'Live PT1/PT2 coverage is UNKNOWN_COVERAGE. Unverified PT1/PT2 parking reductions are disabled and conservative Standard DMS Item 137 ratios are applied until an explicit manual override is enabled.',
      );
    } else {
      effectiveParkingZone = options.liveParkingZone;
    }

    // Aggregate duplicate use types deterministically
    const aggregated = new Map<TransportLandUseType, number>();
    for (const item of landUses) {
      if (!(item.useType in DMS_ITEM_137_PARKING_RATIOS)) continue;
      const safeQty = Number.isFinite(item.quantity) && item.quantity > 0 ? item.quantity : 0;
      if (safeQty <= 0) continue;
      aggregated.set(item.useType, (aggregated.get(item.useType) ?? 0) + safeQty);
    }

    const unsharedRows: UnsharedLandUseParkingRow[] = [];
    let unsharedTotalBays = 0;

    for (const [useType, quantity] of aggregated.entries()) {
      const ratioSpec = DMS_ITEM_137_PARKING_RATIOS[useType];
      const profile = TMH17_TRIP_RATES[useType];
      const ratioApplied = ratioSpec[effectiveParkingZone];
      const rawBays = (quantity / ratioSpec.rateBasisDivisor) * ratioApplied;
      const unsharedBays = ratioApplied === 0 ? 0 : Math.ceil(rawBays);

      unsharedRows.push({
        useType,
        displayName: profile.displayName,
        quantity: round1(quantity),
        unitLabel: profile.unitLabel,
        ratioApplied,
        ratioBasisLabel: ratioSpec.ratioBasisLabel,
        unsharedBays,
      });
      unsharedTotalBays += unsharedBays;
    }

    const buildMatrix = (dayType: 'weekday' | 'weekend'): TimeSlotOccupancyRow[] => {
      return DMS_ITEM_138_TIME_SLOTS.map(({ key, label }) => {
        const demandByUse: Partial<Record<TransportLandUseType, number>> = {};
        let rawSimultaneous = 0;

        for (const row of unsharedRows) {
          const pct = DMS_ITEM_138_OCCUPANCY_FACTORS[row.useType][dayType][key];
          const slotDemand = round1((row.unsharedBays * pct) / 100);
          demandByUse[row.useType] = slotDemand;
          rawSimultaneous += (row.unsharedBays * pct) / 100;
        }

        return {
          slotKey: key,
          slotLabel: label,
          demandByUse,
          totalSimultaneousBays: Math.ceil(rawSimultaneous),
        };
      });
    };

    const weekdayMatrix = buildMatrix('weekday');
    const weekendMatrix = buildMatrix('weekend');

    let sharedPeakBays = 0;
    let criticalDayType: 'WEEKDAY' | 'WEEKEND' = 'WEEKDAY';
    let criticalSlotKey: SharedParkingTimeSlotKey = DMS_ITEM_138_TIME_SLOTS[0].key;
    let criticalSlotLabel: string = DMS_ITEM_138_TIME_SLOTS[0].label;

    for (const row of weekdayMatrix) {
      if (row.totalSimultaneousBays > sharedPeakBays) {
        sharedPeakBays = row.totalSimultaneousBays;
        criticalDayType = 'WEEKDAY';
        criticalSlotKey = row.slotKey;
        criticalSlotLabel = row.slotLabel;
      }
    }
    for (const row of weekendMatrix) {
      if (row.totalSimultaneousBays > sharedPeakBays) {
        sharedPeakBays = row.totalSimultaneousBays;
        criticalDayType = 'WEEKEND';
        criticalSlotKey = row.slotKey;
        criticalSlotLabel = row.slotLabel;
      }
    }

    // Shared peak can never exceed unshared total due to rounding
    sharedPeakBays = Math.min(sharedPeakBays, unsharedTotalBays);
    const baySavings = Math.max(0, unsharedTotalBays - sharedPeakBays);
    const baySavingsPct =
      unsharedTotalBays > 0 ? round1((baySavings / unsharedTotalBays) * 100) : 0;

    return {
      parkingZoneCoverage: options.parkingZoneCoverage,
      effectiveParkingZone,
      isManualOverride,
      ptReductionDisabled,
      unsharedRows,
      unsharedTotalBays,
      sharedPeakBays,
      baySavings,
      baySavingsPct,
      criticalDayType,
      criticalSlotKey,
      criticalSlotLabel,
      weekdayMatrix,
      weekendMatrix,
      warnings,
      citations: {
        dmsItem137: getStatutoryCitation('DMS_ITEM_137_PARKING'),
        dmsItem138: getStatutoryCitation('DMS_ITEM_138_SHARED_PARKING'),
      },
      statutoryDisclaimer: TRANSPORT_IMPACT_STATUTORY_DISCLAIMER,
    };
  }
}
