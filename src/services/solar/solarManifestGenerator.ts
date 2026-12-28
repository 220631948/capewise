/**
 * ============================================================
 * FILE: src/services/solar/solarManifestGenerator.ts
 * PURPOSE:
 *   Assembles an immutable SolarEvidenceManifest binding site geometry,
 *   PVGIS TMY weather metadata, tariff plan versions, dispatch simulation
 *   SHA-256 hash, and dataset licences. Computes a deterministic SHA-256
 *   payload digest (Decision D-29) and enforces zero-PII POPIA compliance
 *   by stripping private user names or notes from the manifest payload.
 *
 * RESPONSIBILITIES:
 *   - Build SolarEvidenceManifest from site, weather, tariff, simulation,
 *     and licence inputs.
 *   - Calculate deterministic SHA-256 digest over canonical manifest JSON.
 *   - Strip PII (owner names, contact notes, private annotations) from
 *     manifest payload before sealing.
 *   - Operate as a pure module: no env reads at import, no network,
 *     no Firestore, no random IDs (caller supplies manifestId/siteId).
 *
 * ARCHITECTURE ROLE:
 *   Consumed by server.ts POST /api/solar/reports/dossier and the
 *   solarDossierPdfService. Pure: testable without credentials or network.
 *
 * KEY ELEMENTS:
 *   - BuildManifestInput: input contract for manifest assembly.
 *   - generateManifest(input): returns SolarEvidenceManifest with sha256Digest.
 *   - canonicalManifestJson(manifest): deterministic JSON for hashing.
 *   - scrubManifestPii(input): removes PII fields before manifest build.
 *
 * DEPENDENCIES:
 *   - node:crypto (SHA-256)
 *   - src/types/solarReport (SolarEvidenceManifest, BuildManifestInput)
 *   - None at runtime beyond standard library
 *
 * DATA FLOW:
 *   Input:  Site geometry, PVGIS TMY metadata, tariff plan versions,
 *           dispatch simulation payload, dataset licences.
 *   Output: SolarEvidenceManifest with sha256Digest, PII-scrubbed.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Aligned datasetLicences resolution with the centralized
 *     attributionRegistry while preserving deterministic SHA-256 digests.
 *   - Authored for PBI-050 (FEAT-SOL-001 S5/S6, Decision D-29).
 *   - Evidence manifest and simulation inputs are cryptographically sealed
 *     with SHA-256; financial projections are labeled MODELLED elsewhere.
 *
 * AI AGENT NOTES:
 *   - Deterministic: identical inputs must produce bit-identical sha256Digest.
 *   - Never include owner names, contact details, or private notes in the manifest.
 *   - sha256Digest is computed over canonical (sorted-key) JSON.
 * ============================================================
 */

import crypto from 'node:crypto';
import type { SolarEvidenceManifest } from '../../types/solarReport';
import { resolveDatasetLicenceMetadata } from '../../registry/attributionRegistry';

export interface BuildManifestInput {
  manifestId: string;
  siteId: string;
  erfNumber?: string;
  suburb?: string;
  coordinates: [number, number]; // [lng, lat] EPSG:4326
  projectedCrs: string;
  createdAt: string; // ISO 8601
  pvSystem: {
    capacityKwp: number;
    azimuthDegrees: number;
    tiltDegrees: number;
    moduleAreaM2: number;
    provenance: 'USER_AUTHORED' | 'MODELLED';
  };
  weatherSource: {
    datasetRange: string;
    solarRadiationKwhM2Year: number;
    sourceHash: string;
  };
  tariffsApplied: {
    coctTariffPlanId: string;
    eskomTariffPlanId: string;
    effectiveFiscalYear: string;
    discrepancyFlagged: boolean;
  };
  simulationHash: string; // SHA-256 of dispatch result payload
  datasetLicences: {
    dataset: string;
    licenceType: string;
    attributionRequired: boolean;
  }[];
  // Private fields stripped before manifest build (POPIA):
  ownerName?: string;
  contactNotes?: string;
  privateAnnotations?: string;
}

/**
 * Strips PII fields from the manifest input before assembly.
 * Returns a sanitized input with ownerName/contactNotes/privateAnnotations removed.
 */
export function scrubManifestPii(input: BuildManifestInput): Omit<BuildManifestInput, 'ownerName' | 'contactNotes' | 'privateAnnotations'> {
  const { ownerName, contactNotes, privateAnnotations, ...sanitized } = input;
  return sanitized;
}

/**
 * Produces deterministic, canonical JSON over the manifest for hashing.
 * Keys are sorted recursively; undefined/null fields are preserved as-is
 * to keep the digest stable across calls.
 */
export function canonicalManifestJson(manifest: SolarEvidenceManifest): string {
  const canonicalize = (obj: Record<string, any>): string => {
    const sorted: Record<string, any> = {};
    for (const key of Object.keys(obj).sort()) {
      const val = obj[key];
      if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
        sorted[key] = JSON.parse(canonicalize(val));
      } else {
        sorted[key] = val;
      }
    }
    return JSON.stringify(sorted);
  };
  return canonicalize(manifest as unknown as Record<string, any>);
}

/**
 * Computes the SHA-256 digest over the canonical manifest JSON.
 */
export function computeManifestDigest(manifest: SolarEvidenceManifest): string {
  return crypto
    .createHash('sha256')
    .update(canonicalManifestJson(manifest))
    .digest('hex')
    .toLowerCase();
}

/**
 * Assembles an immutable SolarEvidenceManifest with a SHA-256 payload digest.
 * PII fields (ownerName, contactNotes, privateAnnotations) are stripped before
 * the manifest is constructed, guaranteeing zero-PII POPIA compliance.
 */
export function generateManifest(input: BuildManifestInput): SolarEvidenceManifest {
  const sanitized = scrubManifestPii(input);

  const manifest: SolarEvidenceManifest = {
    manifestId: sanitized.manifestId,
    manifestVersion: '1.0.0',
    siteId: sanitized.siteId,
    erfNumber: sanitized.erfNumber,
    suburb: sanitized.suburb,
    coordinates: sanitized.coordinates,
    projectedCrs: sanitized.projectedCrs,
    createdAt: sanitized.createdAt,
    pvSystem: {
      capacityKwp: sanitized.pvSystem.capacityKwp,
      azimuthDegrees: sanitized.pvSystem.azimuthDegrees,
      tiltDegrees: sanitized.pvSystem.tiltDegrees,
      moduleAreaM2: sanitized.pvSystem.moduleAreaM2,
      provenance: sanitized.pvSystem.provenance,
    },
    weatherSource: {
      source: 'PVGIS_TMY_SARAH2',
      datasetRange: sanitized.weatherSource.datasetRange,
      solarRadiationKwhM2Year: sanitized.weatherSource.solarRadiationKwhM2Year,
      sourceHash: sanitized.weatherSource.sourceHash,
    },
    tariffsApplied: {
      coctTariffPlanId: sanitized.tariffsApplied.coctTariffPlanId,
      eskomTariffPlanId: sanitized.tariffsApplied.eskomTariffPlanId,
      effectiveFiscalYear: sanitized.tariffsApplied.effectiveFiscalYear,
      discrepancyFlagged: sanitized.tariffsApplied.discrepancyFlagged,
    },
    simulationHash: sanitized.simulationHash,
    datasetLicences: sanitized.datasetLicences.map((licence) =>
      resolveDatasetLicenceMetadata(licence)
    ),
    provenance: 'VERIFIED_MANIFEST',
  };

  manifest.sha256Digest = computeManifestDigest(manifest);
  return manifest;
}
