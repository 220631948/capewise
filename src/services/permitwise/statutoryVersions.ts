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
import {
  InMemoryDmsScheduleRepository,
  type DmsAreaEnvelopeBand,
} from './DmsScheduleRepository';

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
 * Excludes cosmetic text, comments, and non-normative descriptions to prevent
 * false invalidation of historical dossiers.
 */
export function computeNormativeRuleHash(
  zoningCode: string,
  versionId?: string,
  areaBandsOverride?: readonly DmsAreaEnvelopeBand[],
): string {
  const normZone = zoningCode?.trim().toUpperCase() || 'SR1';
  const targetVersion = versionId ? getStatutorySchemeVersion(versionId) : getCurrentSchemeVersion();
  const rules = getDmsZoningRules(normZone);
  const repository = new InMemoryDmsScheduleRepository();
  const areaBands = areaBandsOverride ?? repository.getAreaBands(rules.code);

  // Canonical normative representation including promulgated area-banded envelopes
  const canonicalNormativeState = {
    code: rules.code,
    category: rules.category,
    maxFloorFactor: rules.maxFloorFactor ?? 1.0,
    maxCoveragePct: rules.maxCoveragePct === undefined ? null : rules.maxCoveragePct,
    maxHeightM: rules.maxHeightM ?? 10.0,
    streetSetbackM: rules.streetSetbackM ?? 3.5,
    commonSetbackM: rules.commonSetbackM ?? 3.0,
    areaBands: areaBands.map((band) => ({
      bandId: band.bandId,
      minAreaExclusiveSqm: band.minAreaExclusiveSqm,
      maxAreaInclusiveSqm: band.maxAreaInclusiveSqm,
      floorFactor: band.floorFactor,
      maxFloorSpaceSqm: band.maxFloorSpaceSqm,
      maxCoveragePct: band.maxCoveragePct,
      wallplateHeightM: band.wallplateHeightM,
      topOfRoofHeightM: band.topOfRoofHeightM,
      streetSetbackM: band.streetSetbackM,
      commonSetbackM: band.commonSetbackM,
    })),
    parkingRules: {
      standardRatio: rules.parkingRules?.standardRatio ?? 1.0,
      pt1Ratio: rules.parkingRules?.pt1Ratio ?? 0.5,
      pt2Ratio: rules.parkingRules?.pt2Ratio ?? 0.0,
    },
    primaryUses: (rules.primaryUses || []).map((u) => u.useName).sort(),
    additionalUses: (rules.additionalUses || []).map((u) => u.useName).sort(),
    consentUses: (rules.consentUses || []).map((u) => u.useName).sort(),
    // Include versionId in hash so different promulgated versions compute different digests
    schemeVersionId: targetVersion?.versionId ?? 'DMS-2015-v2.4',
  };

  const canonicalJson = JSON.stringify(canonicalNormativeState, Object.keys(canonicalNormativeState).sort());
  return crypto.createHash('sha256').update(canonicalJson).digest('hex');
}
