/**
 * ============================================================
 * FILE: src/services/tax/UdzTaxService.ts
 * PURPOSE:
 *   Core analytical and spatial engine for evaluating property eligibility
 *   and computing accelerated depreciation amortization schedules under
 *   Section 13quat of the South African Income Tax Act (Urban Development Zones).
 *
 * RESPONSIBILITIES:
 *   - Evaluate EPSG:4326 parcel coordinates against CoCT UDZ spatial polygons
 *   - Calculate nearest straight-line geodesic distance if outside boundary
 *   - Generate multi-year statutory amortization schedules (5-yr, 7-yr, 11-yr)
 *   - Compute corporate and individual tax cash savings and Net Present Value (NPV)
 *   - Provide compliance requirement checklists and legal citations
 *
 * ARCHITECTURE ROLE:
 *   Domain service consumed by UdzTaxSimulatorStudio, RightDetailDrawer,
 *   Agent-Core tax tools, and Dossier generation utilities.
 *
 * KEY ELEMENTS:
 *   - UdzTaxService.checkEligibility(coord)
 *   - UdzTaxService.calculateAmortization(input)
 *   - UdzTaxService.getBoundariesGeoJson()
 *   - UdzTaxService.getAllBoundaries()
 *
 * DEPENDENCIES:
 *   - @turf/turf (point, polygon, booleanPointInPolygon, distance)
 *   - @/types/tax
 *   - @/data/coctUdzBoundaries
 *
 * DATA FLOW:
 *   Input:
 *     Parcel coordinates [longitude, latitude], capital expenditure budgets (ZAR),
 *     tax rates, and development project types.
 *   Output:
 *     UdzEligibilityResult, UdzAmortizationResult with yearly schedules and NPV.
 *
 * CHANGE NOTES:
 *   - 2026-09-14: Initial creation for Antigravity Boost Product Evolution.
 *   - 2026-09-14 (Review Hardening): Replaced sparse vertex distance loop with
 *     turf.pointToPolygonDistance (fixing ~490% distance distortion along boundary edges),
 *     added support for polygon and multi-polygon parcel spatial intersection via
 *     turf.booleanIntersects, added Section 13quad(3) developer deemed cost calculation
 *     modes (55% new, 30% refurb), and clamped custom inputs safely.
 *   - 2026-11-11 (S13quat Schedule Correction): Corrected statutory amortization
 *     schedules — s13quat(3)(a) new erection now 20% year 1 + 8% x 10 succeeding years
 *     (11 years, was 20% + 5% x 16); s13quat(3A)(a) low-cost residential now 25% + 13% x 5
 *     + 10% (7 years, was 25% + 5% x 15). s13quat(3)(b) refurbishment (20% x 5) verified
 *     unchanged. Disclaimer reworded to the certificate issued by the municipality
 *     confirming the building is within an urban development zone (Form UDZ-1/2 and
 *     CoCT Occupancy Certificate references removed — certificate-of-occupancy definition
 *     deleted by TLAA 2009; form names unverified).
 *   - 2026-09-14 (UDZ Task 2): Propagate boundaryQuality ('indicative-approximate')
 *     + provenanceNote from the matched/nearest zone into every UdzEligibilityResult
 *     (eligible + outside paths) for UI, registry, and agent-evidence consumers.
 *
 * AI AGENT NOTES:
 *   - Calculations are deterministic and advisory-only per SARS rules.
 *   - Coordinate order is strictly [longitude, latitude] (WGS84).
 * ============================================================
 */

// Modular @turf imports (tree-shaken): used functions from the monolithic barrel:
// centroid, point, polygon, booleanIntersects, booleanPointInPolygon,
// pointToPolygonDistance. All @turf/* packages are individually importable in v7;
// point/polygon are factories exported from @turf/helpers.
import { centroid } from '@turf/centroid';
import { point, polygon } from '@turf/helpers';
import { booleanIntersects } from '@turf/boolean-intersects';
import { booleanPointInPolygon } from '@turf/boolean-point-in-polygon';
import { pointToPolygonDistance } from '@turf/point-to-polygon-distance';

const turf = {
  centroid,
  point,
  polygon,
  booleanIntersects,
  booleanPointInPolygon,
  pointToPolygonDistance,
};
import {
  UdzEligibilityResult,
  UdzAmortizationResult,
  UdzCalculationInput,
  UdzComparisonInput,
  UdzLowCostEligibilityResult,
  UdzRefurbishmentComparisonResult,
  UdzResidentialUnitType,
  UdzYearSchedule,
  assertValidWgs84Coord
} from '@/types/tax';
import {
  COCT_UDZ_BOUNDARIES,
  COCT_UDZ_GEOJSON,
  SARS_UDZ_METADATA
} from '@/data/coctUdzBoundaries';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isBringIntoUseDatePastSunset(
  bringIntoUseDate?: string | null,
  sunsetDate: string = SARS_UDZ_METADATA.lowCostStatutoryLimits.sunsetDate
): boolean {
  if (!bringIntoUseDate || typeof bringIntoUseDate !== 'string') return false;
  const trimmed = bringIntoUseDate.trim();
  if (!ISO_DATE_RE.test(trimmed)) return false;
  return trimmed > sunsetDate;
}

export class UdzTaxService {
  /**
   * Evaluates whether a given [longitude, latitude] coordinate or GeoJSON geometry/feature
   * is within a CoCT UDZ zone.
   * If outside, computes accurate geodesic distance in meters to the nearest boundary using pointToPolygonDistance.
   */
  public static checkEligibility(input: [number, number] | GeoJSON.Feature | GeoJSON.Geometry): UdzEligibilityResult {
    let matchedZone = null;
    let evalPt: GeoJSON.Feature<GeoJSON.Point>;

    if (Array.isArray(input) && input.length === 2 && typeof input[0] === 'number') {
      const coord = input as [number, number];
      assertValidWgs84Coord(coord);
      evalPt = turf.point(coord);

      // Check point-in-polygon for each designated zone
      for (const zone of COCT_UDZ_BOUNDARIES) {
        const poly = turf.polygon(zone.geometry.coordinates);
        if (turf.booleanPointInPolygon(evalPt, poly)) {
          matchedZone = zone;
          break;
        }
      }
    } else {
      // Handle GeoJSON Feature or Geometry (e.g. Polygon, MultiPolygon, Point)
      const featOrGeom = input as any;
      const geom = featOrGeom.type === 'Feature' ? featOrGeom.geometry : featOrGeom;

      if (geom.type === 'Point') {
        const coord = geom.coordinates as [number, number];
        assertValidWgs84Coord(coord);
        evalPt = turf.point(coord);
        for (const zone of COCT_UDZ_BOUNDARIES) {
          const poly = turf.polygon(zone.geometry.coordinates);
          if (turf.booleanPointInPolygon(evalPt, poly)) {
            matchedZone = zone;
            break;
          }
        }
      } else {
        // Polygon or MultiPolygon feature
        for (const zone of COCT_UDZ_BOUNDARIES) {
          const poly = turf.polygon(zone.geometry.coordinates);
          if (turf.booleanIntersects(geom, poly)) {
            matchedZone = zone;
            break;
          }
        }
        // Calculate representative point for distance computation if outside
        evalPt = turf.centroid(geom);
      }
    }

    if (matchedZone) {
      return {
        isEligible: true,
        zoneId: matchedZone.id,
        zoneName: matchedZone.name,
        distanceMeters: 0,
        nearestZoneName: matchedZone.name,
        boundaryQuality: matchedZone.boundaryQuality,
        provenanceNote: matchedZone.provenanceNote,
        statutoryAct: SARS_UDZ_METADATA.actName,
        authority: 'City of Cape Town & South African Revenue Service (SARS)',
        gazettedNotice: SARS_UDZ_METADATA.gazettedNotice,
        qualifyingPeriod: 'Section 13quat tax incentive applicable to qualifying building erections and refurbishments brought into use on or before 31 March 2030.'
      };
    }

    // If outside, calculate true minimum geodesic distance to nearest zone perimeter
    let minDistanceKm = Infinity;
    let nearestZone = COCT_UDZ_BOUNDARIES[0];

    for (const zone of COCT_UDZ_BOUNDARIES) {
      const poly = turf.polygon(zone.geometry.coordinates);
      const d = turf.pointToPolygonDistance(evalPt, poly, { units: 'kilometers' });
      if (d < minDistanceKm) {
        minDistanceKm = d;
        nearestZone = zone;
      }
    }

    return {
      isEligible: false,
      zoneId: null,
      zoneName: null,
      distanceMeters: Math.round(minDistanceKm * 1000),
      nearestZoneName: nearestZone.name,
      boundaryQuality: nearestZone.boundaryQuality,
      provenanceNote: nearestZone.provenanceNote,
      statutoryAct: SARS_UDZ_METADATA.actName,
      authority: 'City of Cape Town & South African Revenue Service (SARS)',
      gazettedNotice: SARS_UDZ_METADATA.gazettedNotice,
      qualifyingPeriod: 'Property is outside the promulgated CoCT Urban Development Zone boundary.'
    };
  }

  /**
   * Evaluates Income Tax Act No. 58 of 1962 Section 1(1) low-cost residential unit
   * statutory caps (R350,000 apartment / R300,000 standalone, 1% monthly rental cap
   * confirmation) and Section 13quat(5) sunset date (31 March 2030).
   */
  public static evaluateLowCostResidentialEligibility(input: {
    unitType?: UdzResidentialUnitType;
    unitCostZar?: number | null;
    lowCostRentalCapConfirmed?: boolean;
    bringIntoUseDate?: string | null;
  }): UdzLowCostEligibilityResult {
    const unitType: UdzResidentialUnitType = input.unitType ?? 'apartment';
    const limits = SARS_UDZ_METADATA.lowCostStatutoryLimits;
    const costCapZar =
      unitType === 'standalone' ? limits.standaloneCostCapZar : limits.apartmentCostCapZar;
    const numericCost =
      input.unitCostZar !== undefined && input.unitCostZar !== null
        ? Number(input.unitCostZar)
        : null;
    const unitCostZar =
      numericCost !== null && Number.isFinite(numericCost) ? Math.round(numericCost) : null;
    const lowCostRentalCapConfirmed = input.lowCostRentalCapConfirmed === true;
    const bringIntoUseDate =
      typeof input.bringIntoUseDate === 'string' && input.bringIntoUseDate.trim()
        ? input.bringIntoUseDate.trim()
        : null;

    const ineligibleReasons: string[] = [];

    if (unitCostZar === null || unitCostZar <= 0) {
      ineligibleReasons.push(
        `Unit construction cost is required to verify the Income Tax Act Section 1(1) low-cost ${unitType} cap (R ${costCapZar.toLocaleString('en-ZA')}).`
      );
    } else if (unitCostZar > costCapZar) {
      ineligibleReasons.push(
        `Unit cost of R ${unitCostZar.toLocaleString('en-ZA')} exceeds the Income Tax Act Section 1(1) low-cost ${unitType} cap of R ${costCapZar.toLocaleString('en-ZA')}.`
      );
    }

    if (!lowCostRentalCapConfirmed) {
      ineligibleReasons.push(
        'Monthly rental cap of 1% of unit cost under Income Tax Act Section 1(1) is not confirmed.'
      );
    }

    if (bringIntoUseDate && !ISO_DATE_RE.test(bringIntoUseDate)) {
      ineligibleReasons.push(
        'Bring-into-use date must be a valid ISO date (YYYY-MM-DD) on or before the 31 March 2030 Section 13quat(5) sunset.'
      );
    } else if (isBringIntoUseDatePastSunset(bringIntoUseDate, limits.sunsetDate)) {
      ineligibleReasons.push(
        `Projected bring-into-use date (${bringIntoUseDate}) is past the 31 March 2030 Section 13quat(5) statutory sunset date.`
      );
    }

    return {
      eligible: ineligibleReasons.length === 0,
      unitType,
      costCapZar,
      unitCostZar,
      lowCostRentalCapConfirmed,
      bringIntoUseDate,
      sunsetDate: limits.sunsetDate,
      ineligibleReasons,
    };
  }

  /**
   * Calculates the full multi-year accelerated depreciation amortization schedule,
   * annual tax write-offs, cash tax savings, and Net Present Value (NPV),
   * accounting for Section 13quat(3) developer deemed acquisition costs and
   * Section 1(1) / Section 13quat(3A)(a) / Section 13quat(5) statutory limits.
   */
  public static calculateAmortization(input: UdzCalculationInput): UdzAmortizationResult {
    const rawCapex = Math.max(0, Number(input.capexZar) || 0);
    const mode = input.acquisitionMode ?? 'direct_cost';

    let deemedRate = 1.0;
    if (mode === 'developer_new') {
      deemedRate = SARS_UDZ_METADATA.deemedCosts.developerNewErectionPercent; // 55%
    } else if (mode === 'developer_refurb') {
      deemedRate = SARS_UDZ_METADATA.deemedCosts.developerRefurbishmentPercent; // 30%
    }
    const capex = Math.round(rawCapex * deemedRate);

    const rawTax = Number(input.marginalTaxRatePercent);
    const taxRatePercent = Number.isFinite(rawTax)
      ? Math.min(100, Math.max(0, rawTax))
      : (SARS_UDZ_METADATA.corporateTaxRate * 100);
    const taxRate = taxRatePercent / 100;

    const rawDiscount = Number(input.discountRatePercent);
    const discountRatePercent = Number.isFinite(rawDiscount)
      ? Math.min(100, Math.max(0, rawDiscount))
      : (SARS_UDZ_METADATA.defaultDiscountRate * 100);
    const discountRate = discountRatePercent / 100;

    const projectType = input.projectType;
    const baseDisclaimer =
      'Advisory tax simulation under SARS Section 13quat. Final claims require formal documentation — including a certificate issued by the municipality confirming that the building is located within an urban development zone, and the exclusion of land cost from qualifying expenditure — and verification by a registered tax practitioner.';

    const sunsetDate = SARS_UDZ_METADATA.lowCostStatutoryLimits.sunsetDate;
    const isPastSunset = isBringIntoUseDatePastSunset(input.bringIntoUseDate, sunsetDate);

    if (projectType === 'low_cost_residential') {
      const lowCostEligibility = UdzTaxService.evaluateLowCostResidentialEligibility({
        unitType: input.unitType,
        unitCostZar: input.unitCostZar,
        lowCostRentalCapConfirmed: input.lowCostRentalCapConfirmed,
        bringIntoUseDate: input.bringIntoUseDate,
      });

      if (!lowCostEligibility.eligible) {
        return {
          projectType,
          acquisitionMode: mode,
          deemedQualifyingPercent: Math.round(deemedRate * 100),
          rawExpenditureZar: rawCapex,
          totalQualifyingCapexZar: 0,
          marginalTaxRatePercent: taxRatePercent,
          discountRatePercent: discountRatePercent,
          totalWriteOffZar: 0,
          totalTaxSavingsZar: 0,
          npvTaxSavingsZar: 0,
          annualSchedule: [],
          sarsRequirements: SARS_UDZ_METADATA.complianceChecklist.map(r => ({
            ...r,
            completed: false
          })),
          statutoryReference: SARS_UDZ_METADATA.actName,
          disclaimer: baseDisclaimer,
          lowCostEligibility,
          ineligibleReasons: lowCostEligibility.ineligibleReasons,
        };
      }
    } else if (isPastSunset) {
      const sunsetReason = `Projected bring-into-use date (${input.bringIntoUseDate}) is past the 31 March 2030 Section 13quat(5) statutory sunset date.`;
      return {
        projectType,
        acquisitionMode: mode,
        deemedQualifyingPercent: Math.round(deemedRate * 100),
        rawExpenditureZar: rawCapex,
        totalQualifyingCapexZar: 0,
        marginalTaxRatePercent: taxRatePercent,
        discountRatePercent: discountRatePercent,
        totalWriteOffZar: 0,
        totalTaxSavingsZar: 0,
        npvTaxSavingsZar: 0,
        annualSchedule: [],
        sarsRequirements: SARS_UDZ_METADATA.complianceChecklist.map(r => ({
          ...r,
          completed: false
        })),
        statutoryReference: SARS_UDZ_METADATA.actName,
        disclaimer: baseDisclaimer,
        ineligibleReasons: [sunsetReason],
      };
    }

    let yearsCount = 5;
    const rates: number[] = [];

    if (projectType === 'refurbishment') {
      yearsCount = 5;
      for (let i = 0; i < 5; i++) {
        rates.push(0.20); // 20% each year for 5 years
      }
    } else if (projectType === 'new_erection') {
      // s13quat(3)(a): 20% in the year brought into use + 8% in each of the 10 succeeding years (11-year total).
      yearsCount = 11;
      rates.push(0.20); // Year 1: 20%
      for (let i = 1; i < 11; i++) {
        rates.push(0.08); // Years 2-11: 8% each year
      }
    } else if (projectType === 'low_cost_residential') {
      // s13quat(3A)(a): 25% in year 1 + 13% in each of the 5 succeeding years + 10% in the following year (7-year total).
      yearsCount = 7;
      rates.push(0.25); // Year 1: 25%
      for (let i = 1; i < 6; i++) {
        rates.push(0.13); // Years 2-6: 13% each year
      }
      rates.push(0.10); // Year 7: 10%
    }

    const schedule: UdzYearSchedule[] = [];
    let cumWriteOff = 0;
    let cumTaxSavings = 0;
    let npvSavings = 0;

    for (let yr = 1; yr <= yearsCount; yr++) {
      const rate = rates[yr - 1];
      const writeOff = Math.round(capex * rate);
      const savings = Math.round(writeOff * taxRate);
      cumWriteOff += writeOff;
      cumTaxSavings += savings;

      // NPV Discounting: PV = CashFlow / (1 + r)^t
      const discountedSavings = Math.round(savings / Math.pow(1 + discountRate, yr));
      npvSavings += discountedSavings;

      schedule.push({
        year: yr,
        ratePercent: Math.round(rate * 100),
        writeOffZar: writeOff,
        taxSavingsZar: savings,
        cumulativeWriteOffZar: cumWriteOff,
        cumulativeTaxSavingsZar: cumTaxSavings,
        discountedSavingsZar: discountedSavings
      });
    }

    const result: UdzAmortizationResult = {
      projectType,
      acquisitionMode: mode,
      deemedQualifyingPercent: Math.round(deemedRate * 100),
      rawExpenditureZar: rawCapex,
      totalQualifyingCapexZar: capex,
      marginalTaxRatePercent: taxRatePercent,
      discountRatePercent: discountRatePercent,
      totalWriteOffZar: cumWriteOff,
      totalTaxSavingsZar: cumTaxSavings,
      npvTaxSavingsZar: npvSavings,
      annualSchedule: schedule,
      sarsRequirements: SARS_UDZ_METADATA.complianceChecklist.map(r => ({
        ...r,
        completed: false
      })),
      statutoryReference: SARS_UDZ_METADATA.actName,
      disclaimer: baseDisclaimer
    };

    if (projectType === 'low_cost_residential') {
      result.lowCostEligibility = UdzTaxService.evaluateLowCostResidentialEligibility({
        unitType: input.unitType,
        unitCostZar: input.unitCostZar,
        lowCostRentalCapConfirmed: input.lowCostRentalCapConfirmed,
        bringIntoUseDate: input.bringIntoUseDate,
      });
    }

    return result;
  }

  /**
   * Evaluates SARS Section 13quat refurbishment (20% over 5 years; 30% developer deemed capex)
   * side-by-side against new erection (20% + 8% over 11 years; 55% developer deemed capex)
   * using SARS_UDZ_METADATA statutory rates.
   */
  public static compareRefurbishmentVsNewErection(
    input: UdzComparisonInput
  ): UdzRefurbishmentComparisonResult {
    const purchaseMode = input.purchaseMode ?? 'direct_cost';
    const refurbCapex = Math.max(0, Number(input.refurbishmentCapexZar) || 0);
    const newErectionCapex =
      input.newErectionCapexZar !== undefined
        ? Math.max(0, Number(input.newErectionCapexZar) || 0)
        : refurbCapex;

    const refurbishment = UdzTaxService.calculateAmortization({
      capexZar: refurbCapex,
      projectType: 'refurbishment',
      acquisitionMode: purchaseMode === 'developer_purchase' ? 'developer_refurb' : 'direct_cost',
      marginalTaxRatePercent: input.marginalTaxRatePercent,
      discountRatePercent: input.discountRatePercent,
    });

    const newErection = UdzTaxService.calculateAmortization({
      capexZar: newErectionCapex,
      projectType: 'new_erection',
      acquisitionMode: purchaseMode === 'developer_purchase' ? 'developer_new' : 'direct_cost',
      marginalTaxRatePercent: input.marginalTaxRatePercent,
      discountRatePercent: input.discountRatePercent,
    });

    const npvDeltaZar = refurbishment.npvTaxSavingsZar - newErection.npvTaxSavingsZar;
    const totalTaxSavingsDeltaZar = refurbishment.totalTaxSavingsZar - newErection.totalTaxSavingsZar;
    const paybackAdvantageYears =
      SARS_UDZ_METADATA.rates.newErection.periodYears -
      SARS_UDZ_METADATA.rates.refurbishment.periodYears;

    const preferredStrategy: 'refurbishment' | 'new_erection' | 'neutral' =
      npvDeltaZar > 0 ? 'refurbishment' : npvDeltaZar < 0 ? 'new_erection' : 'neutral';

    const summary =
      preferredStrategy === 'refurbishment'
        ? `Refurbishment delivers higher NPV tax shield by R ${npvDeltaZar.toLocaleString('en-ZA')} over ${SARS_UDZ_METADATA.rates.refurbishment.periodYears} years (${paybackAdvantageYears} years faster than new erection).`
        : preferredStrategy === 'new_erection'
          ? `New erection delivers higher NPV tax shield by R ${Math.abs(npvDeltaZar).toLocaleString('en-ZA')} (reflecting ${newErection.deemedQualifyingPercent}% vs ${refurbishment.deemedQualifyingPercent}% qualifying capex).`
          : 'Refurbishment and new erection yield equal NPV tax savings under the entered assumptions.';

    return {
      purchaseMode,
      refurbishment,
      newErection,
      npvDeltaZar,
      totalTaxSavingsDeltaZar,
      paybackAdvantageYears,
      preferredStrategy,
      summary,
      statutoryReference: SARS_UDZ_METADATA.actName,
      disclaimer: refurbishment.disclaimer,
    };
  }

  /**
   * Returns the canonical CoCT UDZ FeatureCollection for map rendering.
   */
  public static getBoundariesGeoJson(): GeoJSON.FeatureCollection {
    return COCT_UDZ_GEOJSON;
  }

  /**
   * Returns the list of defined UDZ zone boundaries.
   */
  public static getAllBoundaries() {
    return COCT_UDZ_BOUNDARIES;
  }
}
