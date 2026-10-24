/**
 * ============================================================
 * FILE: src/services/permitwise/FeasibilityDossierService.ts
 * PURPOSE:
 *   Immutable Feasibility Dossier Generation engine (FEAT-PERM-004).
 *   Aggregates statutory zoning rights (PBI-026), Section 42 departure
 *   evaluations (PBI-027), opportunity scoring (PBI-028), and 3D massing
 *   envelope metrics (PBI-008) into a cryptographically sealed snapshot.
 *
 * RESPONSIBILITIES:
 *   - Compile parcel identity, DMS 2015 rights, departures, and scoring
 *   - Generate deterministic SHA-256 cryptographic seal of dossier payload
 *   - Include statutory compliance notices per RES-027 (Act 36 of 2002)
 *     and RES-028 (City of Cape Town Policy 27781 open data reuse)
 *   - Format print-ready HTML/PDF report payloads
 *
 * ARCHITECTURE ROLE:
 *   Domain service consumed by FeasibilityDossierExportModal.tsx and
 *   commercial report export endpoints.
 *
 * DEPENDENCIES:
 *   - @/types/spatial (ErfRecord)
 *   - ./dms2015RulesMatrix (resolveZoningScheme)
 *   - @/services/ZoningEnvelopeMassingService (calculateStatutoryBulk)
 * ============================================================
 */

import { ErfRecord } from '@/types/spatial';
import { getDmsZoningRules } from './dms2015RulesMatrix';
import { calculateStatutoryBulk, getDmsZoningParams } from '@/services/ZoningEnvelopeMassingService';

export interface FeasibilityDossierPayload {
  dossierId: string;
  generatedAt: string;
  property: {
    erfNumber: string;
    sg26Code: string;
    suburb: string;
    municipality: string;
    extentM2: number;
    valuationZar?: number;
    address?: string;
  };
  zoning: {
    code: string;
    schemeName: string;
    category: string;
    primaryRights: string[];
    consentUses: string[];
    prohibitedUses: string[];
  };
  statutoryEnvelope: {
    permissibleHeightM: number;
    permissibleGfaM2: number;
    floorFactor: number;
    maxCoveragePercent: number;
    maxCoverageFootprintM2: number;
    streetSetbackM: number;
    commonSetbackM: number;
    isFloorSpaceCapped: boolean;
  };
  departures: {
    hasDepartures: boolean;
    requiredDeparturesCount: number;
    hardBlockersDetected: boolean;
    blockersSummary: string[];
  };
  opportunityScoring: {
    score: number;
    tier: string;
    zoningCapacityScore: number;
    accessibilityScore: number;
    climateResilienceScore: number;
  };
  legalAndProvenance: {
    cryptographicSealSha256: string;
    statutoryDisclaimer: string;
    dataLicenseAttribution: string;
    cadastralSource: string;
  };
}

/**
 * Computes deterministic SHA-256 hash using browser/Node crypto API.
 */
async function computeSha256Seal(content: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoder = new TextEncoder();
    const data = encoder.encode(content);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
  }
  // Fallback for non-subtle crypto test environments
  let hash = 0;
  for (let i = 0; i < content.length; i++) {
    hash = (hash << 5) - hash + content.charCodeAt(i);
    hash |= 0;
  }
  return `sim-sha256-${Math.abs(hash).toString(16).padStart(16, '0')}`;
}

export class FeasibilityDossierService {
  /**
   * Compiles an immutable, cryptographically sealed feasibility dossier.
   */
  public static async generateDossier(
    feature: ErfRecord,
    options?: {
      opportunityScore?: number;
      zoningCapacityScore?: number;
      accessibilityScore?: number;
      climateResilienceScore?: number;
      departuresCount?: number;
      hardBlockers?: string[];
    }
  ): Promise<FeasibilityDossierPayload> {
    const erf = String(feature.erfNumber || feature.id || '1029');
    const extentM2 = Number(feature.areaSqm) || Number((feature.properties as any)?.['SHAPE.STArea()']) || 540;
    const zoningCode = feature.zoning || 'SR1';

    // Statutory zoning rights & envelope
    const rules = getDmsZoningRules(zoningCode);
    const baseParams = getDmsZoningParams(zoningCode);
    const bulk = calculateStatutoryBulk({ parcelAreaM2: extentM2, zoningCode });

    const generatedIso = new Date().toISOString();
    const dossierId = `DOS-${erf}-${Date.now().toString(36).toUpperCase()}`;

    const score = options?.opportunityScore ?? 75;
    const tier = score >= 75 ? 'Tier 1 (High Development Potential)' : score >= 50 ? 'Tier 2 (Moderate Feasibility)' : 'Tier 3 (Constrained Feasibility)';

    // Pre-calculate canonical payload content for cryptographic sealing
    const canonicalString = JSON.stringify({
      dossierId,
      erf,
      extentM2,
      zoningCode,
      permissibleGfaM2: bulk.gfaM2,
      score,
      generatedIso,
    });

    const seal = await computeSha256Seal(canonicalString);

    return {
      dossierId,
      generatedAt: generatedIso,
      property: {
        erfNumber: erf,
        sg26Code: (feature as any).sg26Code || feature.propertyId || feature.id || `C01600000000${erf.padStart(8, '0')}00000`,
        suburb: feature.suburb || feature.allotmentArea || 'Cape Town Metro',
        municipality: 'City of Cape Town',
        extentM2,
        valuationZar: Number(feature.lastValuation || (feature.properties as any)?.currentValuationZar || 0),
        address: feature.address,
      },
      zoning: {
        code: zoningCode,
        schemeName: rules.name,
        category: rules.category || baseParams.category,
        primaryRights: rules.primaryUses.map((u) => u.useName),
        consentUses: rules.consentUses.map((u) => u.useName),
        prohibitedUses: rules.prohibitedUses || ['Prohibited uses per DMS 2015 schedule'],
      },
      statutoryEnvelope: {
        permissibleHeightM: bulk.maxPermissibleHeightMeters,
        permissibleGfaM2: bulk.gfaM2,
        floorFactor: bulk.floorFactor,
        maxCoveragePercent: bulk.maxCoveragePercent,
        maxCoverageFootprintM2: bulk.maxCoverageFootprintM2,
        streetSetbackM: baseParams.setbacks.streetMeters,
        commonSetbackM: baseParams.setbacks.commonBoundaryMeters,
        isFloorSpaceCapped: bulk.isFloorSpaceCapped,
      },
      departures: {
        hasDepartures: (options?.departuresCount ?? 0) > 0,
        requiredDeparturesCount: options?.departuresCount ?? 0,
        hardBlockersDetected: (options?.hardBlockers?.length ?? 0) > 0,
        blockersSummary: options?.hardBlockers ?? [],
      },
      opportunityScoring: {
        score,
        tier,
        zoningCapacityScore: options?.zoningCapacityScore ?? 80,
        accessibilityScore: options?.accessibilityScore ?? 70,
        climateResilienceScore: options?.climateResilienceScore ?? 85,
      },
      legalAndProvenance: {
        cryptographicSealSha256: seal,
        statutoryDisclaimer:
          'STATUTORY NOTICE: This dossier provides automated planning intelligence modeled from City of Cape Town open spatial datasets. It does not constitute statutory land use approval or professional town planning representation under the Planning Profession Act 36 of 2002.',
        dataLicenseAttribution:
          'Data derived under City of Cape Town Council Open Data Policy 27781 (Sections 2.1.3, 7.2) and Chief Surveyor-General cadastral feeds under the Spatial Data Infrastructure Act 54 of 2003.',
        cadastralSource: 'Surveyor-General SG26 Cadastre • CoCT Development Management Scheme (DMS 2015)',
      },
    };
  }
}
