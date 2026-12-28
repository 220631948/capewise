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
import { DMS_SCHEDULE_VERSION, getDmsZoningRules } from './dms2015RulesMatrix';

export interface StatutorySchemeVersion {
  versionId: string;
  scheduleVersion?: string;
  byLawName: string;
  gazetteNotice: string;
  promulgationDate: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  summaryOfChanges: Record<string, string>;
}

export interface CanonicalNormativeParkingRules {
  standardRatio: number;
  pt1Ratio: number;
  pt2Ratio: number;
}

export interface CanonicalNormativeState {
  code: string;
  category: string;
  maxFloorFactor: number;
  maxCoveragePct: number;
  maxHeightM: number;
  streetSetbackM: number;
  commonSetbackM: number;
  parkingRules: CanonicalNormativeParkingRules;
  primaryUses: string[];
  additionalUses: string[];
  consentUses: string[];
}

interface NormativeZoneDelta {
  maxFloorFactor?: number;
  maxCoveragePct?: number;
  maxHeightM?: number;
  streetSetbackM?: number;
  commonSetbackM?: number;
  parkingRules?: Partial<CanonicalNormativeParkingRules>;
  primaryUses?: string[];
  additionalUses?: string[];
  consentUses?: string[];
}

export const STATUTORY_SCHEME_VERSIONS: StatutorySchemeVersion[] = [
  {
    versionId: 'DMS-2015-v1.0',
    byLawName: 'City of Cape Town Municipal Planning By-Law (DMS 2015 Initial Enactment)',
    gazetteNotice: 'Provincial Gazette Extraordinary 7414',
    promulgationDate: '2015-06-29T00:00:00.000Z',
    effectiveFrom: '2015-07-01T00:00:00.000Z',
    effectiveTo: '2020-02-02T23:59:59.999Z',
    summaryOfChanges: {
      ALL: 'Initial consolidation of 27 former municipal town planning schemes into unified DMS 2015.',
    },
  },
  {
    versionId: 'DMS-2015-v2.0',
    byLawName: 'City of Cape Town Municipal Planning Amendment By-Law 2019',
    gazetteNotice: 'Provincial Gazette Extraordinary 8185',
    promulgationDate: '2019-12-06T00:00:00.000Z',
    effectiveFrom: '2020-02-03T00:00:00.000Z',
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
    effectiveTo: '2025-09-30T23:59:59.999Z',
    summaryOfChanges: {
      SR1: 'Second dwelling parking exemption in PT1/PT2 areas; wall height measuring point definitions clarified.',
      GR2: 'Inclusionary housing floor factor incentives and micro-unit density provisions.',
      GB1: 'Ground floor active frontage regulations and loading bay requirement adjustments.',
    },
  },
  {
    versionId: 'DMS-2015-v2.5',
    scheduleVersion: DMS_SCHEDULE_VERSION,
    byLawName: 'City of Cape Town Municipal Planning Amendment By-Law 2025',
    gazetteNotice: 'City of Cape Town Municipal Planning Amendment By-Law, 2025 (effective 2025-10-01)',
    promulgationDate: '2025-09-01T00:00:00.000Z',
    effectiveFrom: '2025-10-01T00:00:00.000Z',
    effectiveTo: null, // Current active statutory regime
    summaryOfChanges: {
      SR1: 'Single Residential (SR to R) schedule alignment and PT2 public transport parking ratio relief.',
      SR2: 'Incremental housing (SR to R) schedule alignment and coverage cap revision.',
      GR2: 'General Residential 2 floor factor and micro-unit density provisions updated.',
      GB1: 'General Business 1 standard parking ratio and active frontage provisions updated.',
    },
  },
];

/**
 * Historical per-zone normative deltas relative to the current DMS_2015_RULES_MATRIX
 * (which represents the active 2025 MPBL amendment, DMS-2015-v2.5).
 *
 * Zones omitted from a version's delta map (e.g. GI1) were not normatively altered
 * by that amendment and therefore retain identical canonical rule hashes across versions.
 */
const VERSION_NORMATIVE_DELTAS: Record<string, Record<string, NormativeZoneDelta>> = {
  'DMS-2015-v1.0': {
    SR1: {
      maxHeightM: 9.0,
      streetSetbackM: 4.5,
      parkingRules: { standardRatio: 2.0, pt1Ratio: 1.0, pt2Ratio: 0.5 },
    },
    SR2: {
      maxCoveragePct: 75,
    },
    GR2: {
      maxFloorFactor: 0.85,
      maxHeightM: 12.0,
    },
    GB1: {
      parkingRules: { standardRatio: 2.0, pt1Ratio: 1.5, pt2Ratio: 1.0 },
    },
  },
  'DMS-2015-v2.0': {
    SR1: {
      maxHeightM: 9.5,
      streetSetbackM: 3.5,
      parkingRules: { standardRatio: 1.5, pt1Ratio: 1.0, pt2Ratio: 0.5 },
    },
    SR2: {
      maxCoveragePct: 75,
    },
    GR2: {
      maxFloorFactor: 0.85,
      maxHeightM: 13.5,
    },
    GB1: {
      parkingRules: { standardRatio: 1.5, pt1Ratio: 0.75, pt2Ratio: 0.25 },
    },
  },
  'DMS-2015-v2.4': {
    SR1: {
      parkingRules: { pt2Ratio: 0.25 },
    },
    SR2: {
      maxCoveragePct: 75,
    },
    GR2: {
      maxFloorFactor: 0.95,
    },
    GB1: {
      parkingRules: { standardRatio: 1.25 },
    },
  },
  'DMS-2015-v2.5': {},
};

export function getCurrentSchemeVersion(): StatutorySchemeVersion {
  return STATUTORY_SCHEME_VERSIONS.find((v) => v.effectiveTo === null) || STATUTORY_SCHEME_VERSIONS[STATUTORY_SCHEME_VERSIONS.length - 1];
}

export function getStatutorySchemeVersion(versionId: string): StatutorySchemeVersion | undefined {
  if (!versionId || typeof versionId !== 'string') {
    return undefined;
  }
  const normalized = versionId.trim().toUpperCase();
  if (!normalized) {
    return undefined;
  }
  return STATUTORY_SCHEME_VERSIONS.find(
    (v) =>
      v.versionId.toUpperCase() === normalized ||
      (typeof v.scheduleVersion === 'string' && v.scheduleVersion.toUpperCase() === normalized),
  );
}

export function listSchemeVersions(): StatutorySchemeVersion[] {
  return [...STATUTORY_SCHEME_VERSIONS];
}

/**
 * Recursively sorts all object keys so nested structures (such as parkingRules)
 * serialize deterministically and participate in canonical digests.
 */
export function canonicalizeJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeJsonValue(item));
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      sorted[key] = canonicalizeJsonValue(record[key]);
    }
    return sorted;
  }
  return value;
}

export function serializeCanonicalNormativeState(state: CanonicalNormativeState): string {
  return JSON.stringify(canonicalizeJsonValue(state));
}

/**
 * Resolves the canonical normative rule state for a zoning code under a specific
 * statutory scheme version, applying per-version historical deltas without
 * embedding the scheme version identifier in the state.
 */
export function getCanonicalNormativeState(zoningCode: string, versionId?: string): CanonicalNormativeState {
  const normZone = typeof zoningCode === 'string' ? zoningCode.trim().toUpperCase() : '';
  if (!normZone) {
    throw new Error('INVALID_ZONING_CODE: A non-empty zoningCode is required to resolve canonical normative rules.');
  }

  let targetVersion: StatutorySchemeVersion | undefined;
  if (versionId !== undefined) {
    targetVersion = getStatutorySchemeVersion(versionId);
    if (!targetVersion) {
      throw new Error(`UNKNOWN_SCHEME_VERSION: Unrecognized statutory scheme version "${versionId}".`);
    }
  } else {
    targetVersion = getCurrentSchemeVersion();
  }

  const rules = getDmsZoningRules(normZone);
  const delta = VERSION_NORMATIVE_DELTAS[targetVersion.versionId]?.[rules.code];

  const baseParking: CanonicalNormativeParkingRules = {
    standardRatio: rules.parkingRules?.standardRatio ?? 1.0,
    pt1Ratio: rules.parkingRules?.pt1Ratio ?? 0.5,
    pt2Ratio: rules.parkingRules?.pt2Ratio ?? 0.0,
  };

  return {
    code: rules.code,
    category: rules.category,
    maxFloorFactor: delta?.maxFloorFactor ?? rules.maxFloorFactor ?? 1.0,
    maxCoveragePct: delta?.maxCoveragePct ?? rules.maxCoveragePct ?? 50,
    maxHeightM: delta?.maxHeightM ?? rules.maxHeightM ?? 10.0,
    streetSetbackM: delta?.streetSetbackM ?? rules.streetSetbackM ?? 3.5,
    commonSetbackM: delta?.commonSetbackM ?? rules.commonSetbackM ?? 3.0,
    parkingRules: {
      standardRatio: delta?.parkingRules?.standardRatio ?? baseParking.standardRatio,
      pt1Ratio: delta?.parkingRules?.pt1Ratio ?? baseParking.pt1Ratio,
      pt2Ratio: delta?.parkingRules?.pt2Ratio ?? baseParking.pt2Ratio,
    },
    primaryUses: [...(delta?.primaryUses ?? (rules.primaryUses || []).map((u) => u.useName))].sort(),
    additionalUses: [...(delta?.additionalUses ?? (rules.additionalUses || []).map((u) => u.useName))].sort(),
    consentUses: [...(delta?.consentUses ?? (rules.consentUses || []).map((u) => u.useName))].sort(),
  };
}

/**
 * Computes the list of canonical normative field paths that differ between two
 * statutory scheme versions for a given zoning code.
 */
export function diffNormativeRuleFields(
  zoningCode: string,
  fromVersionId: string,
  toVersionId: string,
): string[] {
  const fromState = getCanonicalNormativeState(zoningCode, fromVersionId);
  const toState = getCanonicalNormativeState(zoningCode, toVersionId);
  const changed: string[] = [];

  const scalarFields: Array<
    keyof Pick<
      CanonicalNormativeState,
      | 'code'
      | 'category'
      | 'maxFloorFactor'
      | 'maxCoveragePct'
      | 'maxHeightM'
      | 'streetSetbackM'
      | 'commonSetbackM'
    >
  > = [
    'code',
    'category',
    'maxFloorFactor',
    'maxCoveragePct',
    'maxHeightM',
    'streetSetbackM',
    'commonSetbackM',
  ];

  for (const field of scalarFields) {
    if (fromState[field] !== toState[field]) {
      changed.push(field);
    }
  }

  const parkingFields: Array<keyof CanonicalNormativeParkingRules> = [
    'standardRatio',
    'pt1Ratio',
    'pt2Ratio',
  ];
  for (const pField of parkingFields) {
    if (fromState.parkingRules[pField] !== toState.parkingRules[pField]) {
      changed.push(`parkingRules.${pField}`);
    }
  }

  const arrayFields: Array<keyof Pick<CanonicalNormativeState, 'primaryUses' | 'additionalUses' | 'consentUses'>> = [
    'primaryUses',
    'additionalUses',
    'consentUses',
  ];
  for (const aField of arrayFields) {
    if (JSON.stringify(fromState[aField]) !== JSON.stringify(toState[aField])) {
      changed.push(aField);
    }
  }

  return changed.sort();
}

/**
 * Extracts normative statutory constraints for a given zoning code and computes
 * an immutable, deterministic SHA-256 hash.
 *
 * Excludes cosmetic text, comments, and non-normative descriptions to prevent
 * false invalidation of historical dossiers, and hashes nested structures
 * recursively without salting by schemeVersionId.
 */
export function computeNormativeRuleHash(zoningCode: string, versionId?: string): string {
  const canonicalNormativeState = getCanonicalNormativeState(zoningCode, versionId);
  const canonicalJson = serializeCanonicalNormativeState(canonicalNormativeState);
  return crypto.createHash('sha256').update(canonicalJson).digest('hex');
}
