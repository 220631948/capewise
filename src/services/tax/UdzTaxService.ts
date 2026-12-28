/**
 * ============================================================
 * FILE: src/services/tax/UdzTaxService.ts
 * PURPOSE:
 *   Core analytical and spatial engine for evaluating property eligibility
 *   and computing accelerated depreciation amortization schedules under
 *   Section 13quad of the South African Income Tax Act (Urban Development Zones).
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
 *   - 2026-12-28 (S13quat Compliance Hardening): Enforced s13quat(3B) projectType /
 *     acquisitionMode compatibility guard, added 4-year 25% low_cost_residential_refurbishment
 *     schedule (s13quat(3A)(b)), propagated sunsetDate (2030-03-31) on eligibility and
 *     amortization outputs, and updated disclaimer to cite sunset date and UDZ 1–4 forms.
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
  UdzAcquisitionMode,
  UdzEligibilityResult,
  UdzAmortizationResult,
  UdzCalculationInput,
  UdzProjectType,
  UdzYearSchedule,
  assertValidWgs84Coord
} from '@/types/tax';
import {
  COCT_UDZ_BOUNDARIES,
  COCT_UDZ_GEOJSON,
  SARS_UDZ_METADATA
} from '@/data/coctUdzBoundaries';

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
        qualifyingPeriod: 'Section 13quad tax incentive applicable to qualifying building erections and refurbishments brought into use on or before 31 March 2030.',
        sunsetDate: SARS_UDZ_METADATA.sunsetDate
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
      qualifyingPeriod: 'Property is outside the promulgated CoCT Urban Development Zone boundary.',
      sunsetDate: SARS_UDZ_METADATA.sunsetDate
    };
  }

  /**
   * Checks whether an acquisitionMode is statutorily compatible with projectType
   * under Income Tax Act s13quat(3B).
   * - direct_cost: compatible with all project types.
   * - developer_new (55% deemed): only new_erection and low_cost_residential.
   * - developer_refurb (30% deemed): only refurbishment and low_cost_residential_refurbishment.
   */
  public static isAcquisitionModeCompatible(
    projectType: UdzProjectType,
    acquisitionMode: UdzAcquisitionMode
  ): boolean {
    if (acquisitionMode === 'direct_cost') {
      return true;
    }
    if (acquisitionMode === 'developer_new') {
      return projectType === 'new_erection' || projectType === 'low_cost_residential';
    }
    if (acquisitionMode === 'developer_refurb') {
      return projectType === 'refurbishment' || projectType === 'low_cost_residential_refurbishment';
    }
    return false;
  }

  /**
   * Calculates the full multi-year accelerated depreciation amortization schedule,
   * annual tax write-offs, cash tax savings, and Net Present Value (NPV),
   * accounting for Section 13quad(3) developer deemed acquisition costs.
   */
  public static calculateAmortization(input: UdzCalculationInput): UdzAmortizationResult {
    const projectType = input.projectType;
    const mode = input.acquisitionMode ?? 'direct_cost';

    if (!UdzTaxService.isAcquisitionModeCompatible(projectType, mode)) {
      throw new Error(
        `Incompatible UDZ s13quat(3B) pairing: acquisitionMode '${mode}' cannot be combined with projectType '${projectType}'. ` +
        `Use 'developer_new' (55% deemed) only with 'new_erection' or 'low_cost_residential', ` +
        `and 'developer_refurb' (30% deemed) only with 'refurbishment' or 'low_cost_residential_refurbishment'.`
      );
    }

    const rawCapex = Math.max(0, Number(input.capexZar) || 0);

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
    } else if (projectType === 'low_cost_residential_refurbishment') {
      // s13quat(3A)(b): 25% straight-line per annum for 4 years (100% total).
      yearsCount = 4;
      for (let i = 0; i < 4; i++) {
        rates.push(0.25); // 25% each year for 4 years
      }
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

    return {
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
      sunsetDate: SARS_UDZ_METADATA.sunsetDate,
      disclaimer: 'Advisory tax simulation under SARS Section 13quad (s13quat). Qualifying buildings must be brought into use on or before the 31 March 2030 (2030-03-31) sunset date. Final claims require formal documentation — including a municipal UDZ location certificate, exclusion of land cost from qualifying expenditure, mandatory SARS UDZ 1 to UDZ 4 forms retained for 5 years — and verification by a registered tax practitioner.'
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
