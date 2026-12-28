/**
 * ============================================================
 * FILE: src/services/permitwise/statutoryVersions.ts
 * PURPOSE:
 *   Authoritative temporal statutory scheme version registry and
 *   normative rule hashing engine for PBI-035 (Regulatory Scheme
 *   Amendment Detection & Reassessment Trigger / ADR-0022).
 * ============================================================
 */

import crypto from 'node:crypto';
import { getDmsZoningRules } from './dms2015RulesMatrix';

export interface StatutorySchemeVersion {
  versionId: string;
  byLawName: string;
  gazetteNotice: string;
  promulgationDate: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  summaryOfChanges: Record<string, string>;
}

export const STATUTORY_SCHEME_VERSIONS: StatutorySchemeVersion[] = [
  {
    versionId: 'DMS-2015-v1.0',
    byLawName: 'City of Cape Town Municipal Planning By-Law (DMS 2015 Initial Enactment)',
    gazetteNotice: 'Provincial Gazette Extraordinary 7414',
    promulgationDate: '2015-06-29T00:00:00.000Z',
    effectiveFrom: '2015-11-01T00:00:00.000Z',
    effectiveTo: '2019-10-31T23:59:59.999Z',
    summaryOfChanges: {
      ALL: 'Initial consolidation of 27 former municipal town planning schemes into unified DMS 2015.',
    },
  },
  {
    versionId: 'DMS-2015-v2.0',
    byLawName: 'City of Cape Town Municipal Planning Amendment By-Law 2019',
    gazetteNotice: 'Provincial Gazette Extraordinary 8143',
    promulgationDate: '2019-08-16T00:00:00.000Z',
    effectiveFrom: '2019-11-01T00:00:00.000Z',
    effectiveTo: '2024-05-31T23:59:59.999Z',
    summaryOfChanges: {
      SR1: 'Second dwelling floor area maximum standardized; street setback relaxation for security structures.',
      GB1: 'Parking ratios revised for PT1 and PT2 public transport priority areas.',
    },
  },
  {
    versionId: 'DMS-2015-v2.4',
    byLawName: 'City of Cape Town Municipal Planning Amendment By-Law 2024',
    gazetteNotice: 'Provincial Gazette Extraordinary 8920',
    promulgationDate: '2024-04-12T00:00:00.000Z',
    effectiveFrom: '2024-06-01T00:00:00.000Z',
    effectiveTo: null, // Current active statutory regime
    summaryOfChanges: {
      SR1: 'Second dwelling parking exemption in PT1/PT2 areas; wall height measuring point definitions clarified.',
      GR2: 'Inclusionary housing floor factor incentives and micro-unit density provisions.',
      GB1: 'Ground floor active frontage regulations and loading bay requirement adjustments.',
    },
  },
];

export function getCurrentSchemeVersion(): StatutorySchemeVersion {
  return STATUTORY_SCHEME_VERSIONS.find((v) => v.effectiveTo === null) || STATUTORY_SCHEME_VERSIONS[STATUTORY_SCHEME_VERSIONS.length - 1];
}

export function getStatutorySchemeVersion(versionId: string): StatutorySchemeVersion | undefined {
  return STATUTORY_SCHEME_VERSIONS.find((v) => v.versionId.toUpperCase() === versionId.toUpperCase());
}

export function listSchemeVersions(): StatutorySchemeVersion[] {
  return [...STATUTORY_SCHEME_VERSIONS];
}

/**
 * Extracts normative statutory constraints for a given zoning code and computes
 * an immutable, deterministic SHA-256 hash.
 *
 * Returns null (fail-closed) when zoningCode is missing or unrecognized in the DMS matrix.
 * Excludes cosmetic text, comments, and non-normative descriptions to prevent
 * false invalidation of historical dossiers, and never substitutes SR1 defaults for absent fields.
 */
export function computeNormativeRuleHash(zoningCode?: string, versionId?: string): string | null {
  const normZone = zoningCode?.trim().toUpperCase();
  if (!normZone) {
    return null;
  }

  const targetVersion = versionId ? getStatutorySchemeVersion(versionId) : getCurrentSchemeVersion();
  const rules = getDmsZoningRules(normZone);

  if (!rules || rules.category === 'OTHER') {
    return null;
  }

  // Canonical normative representation (no SR1 defaults injected for omitted fields)
  const canonicalNormativeState = {
    code: rules.code,
    category: rules.category,
    maxFloorFactor: rules.maxFloorFactor ?? null,
    maxCoveragePct: rules.maxCoveragePct ?? null,
    maxHeightM: rules.maxHeightM ?? null,
    streetSetbackM: rules.streetSetbackM ?? null,
    commonSetbackM: rules.commonSetbackM ?? null,
    parkingRules: rules.parkingRules
      ? {
          standardRatio: rules.parkingRules.standardRatio ?? null,
          pt1Ratio: rules.parkingRules.pt1Ratio ?? null,
          pt2Ratio: rules.parkingRules.pt2Ratio ?? null,
        }
      : null,
    primaryUses: (rules.primaryUses || []).map((u) => u.useName).sort(),
    additionalUses: (rules.additionalUses || []).map((u) => u.useName).sort(),
    consentUses: (rules.consentUses || []).map((u) => u.useName).sort(),
    // Include versionId in hash so different promulgated versions compute different digests
    schemeVersionId: targetVersion?.versionId ?? 'DMS-2015-v2.4',
  };

  const canonicalJson = JSON.stringify(canonicalNormativeState, Object.keys(canonicalNormativeState).sort());
  return crypto.createHash('sha256').update(canonicalJson).digest('hex');
}
