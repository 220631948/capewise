/**
 * ============================================================
 * FILE: src/agent-core/evidenceGuardian.ts
 * PURPOSE:
 *   Centralized EvidenceGuardian verification pipeline for agent-core.
 *   Ingests prior AgentStepResult[] and EvidenceItem[] records, strips
 *   invalid Tier 1 evidence emitted by stub, fixture, or empty-result
 *   spatial tools, and verifies every ClaimEntry in each step's ClaimLedger
 *   against surviving Tier 0 or Tier 1 EvidenceItem IDs (D9).
 *
 * RESPONSIBILITIES:
 *   - Reject/strip Tier 1 evidence from `status: 'not-executed'` stubs,
 *     fixture-backed responses (`provider === 'fixture'`), empty spatial
 *     results, and unresolved `'unknown'` zoning outputs.
 *   - Verify protected claims (`valuation`, `zoning`, `area`, `coordinate`)
 *     have at least one surviving Tier 0 or Tier 1 `evidenceId`.
 *   - Downgrade fixture-backed claims and flag unbacked protected claims
 *     so runs fail closed with `general-knowledge` and an explicit warning.
 *   - Detect Tier 2 evidence or Tier 2 advisory claims so `AI-generated insight`
 *     is rendered strictly when Tier 2 content exists.
 *
 * ARCHITECTURE ROLE:
 *   Pure TypeScript verification kernel inside src/agent-core/ (zero Express
 *   or Firebase imports). Invoked by `evidence_compile` and enforced as a
 *   fail-closed post-loop gate in `AgentEngine.run`.
 *
 * KEY ELEMENTS:
 *   - verifyRunEvidence(input): VerificationReport
 *
 * DEPENDENCIES:
 *   - ./types (AgentStepResult, EvidenceItem, VerificationReport, etc.)
 *
 * DATA FLOW:
 *   Input:
 *     { stepResults, collectedEvidence?, extraEvidence? }
 *   Output:
 *     VerificationReport with sanitized verifiedEvidence, strippedEvidence,
 *     per-claim verification outcomes, grounding flags, and warnings.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial EvidenceGuardian verification pipeline for
 *     machine-checkable D9 compliance.
 *
 * AI AGENT NOTES:
 *   - Never relax D9: protected claims without surviving Tier 0/1 evidenceId
 *     must always set generalKnowledgeRequired = true and hasVerifiedGrounding = false.
 *   - Keep pure TypeScript with no framework imports.
 * ============================================================
 */

import {
  PROTECTED_CLAIM_KINDS,
  type AgentStepResult,
  type ClaimEntry,
  type EvidenceItem,
  type StrippedEvidenceRecord,
  type ToolResult,
  type VerificationReport,
  type VerifiedClaimResult,
} from './types';

export interface EvidenceGuardianInput {
  stepResults: AgentStepResult[];
  collectedEvidence?: EvidenceItem[];
  extraEvidence?: EvidenceItem[];
}

function getJsonPayload(result?: ToolResult): Record<string, unknown> | null {
  if (!result) return null;
  const jsonBlock = result.content.find((c) => c.type === 'json');
  if (!jsonBlock || jsonBlock.type !== 'json') return null;
  if (!jsonBlock.data || typeof jsonBlock.data !== 'object' || Array.isArray(jsonBlock.data)) {
    return null;
  }
  return jsonBlock.data as Record<string, unknown>;
}

function getTextPayload(result?: ToolResult): string {
  if (!result) return '';
  return result.content
    .filter((c): c is { type: 'text'; text: string } => c.type === 'text')
    .map((c) => c.text)
    .join('\n');
}

function getInvalidTier1Reason(
  item: EvidenceItem,
  step?: AgentStepResult
): string | null {
  if (item.tier !== 1) return null;

  const normalizedSource = item.source.toLowerCase();
  if (normalizedSource === 'fixture' || normalizedSource.includes('fixture')) {
    return 'fixture-backed source cannot emit Tier 1 evidence';
  }

  if (
    item.assertions.some((a) =>
      /zone code resolved:\s*unknown\b/i.test(a)
    )
  ) {
    return 'unresolved unknown zoning cannot emit Tier 1 evidence';
  }

  if (!step?.result) return null;

  const data = getJsonPayload(step.result);
  const annotations = step.result.annotations ?? {};
  const text = getTextPayload(step.result);

  if (data?.status === 'not-executed') {
    return 'not-executed stub tool cannot emit Tier 1 evidence';
  }

  if (
    data?.provider === 'fixture' ||
    annotations.fixtureBacked === true ||
    annotations.provider === 'fixture'
  ) {
    return 'fixture-backed tool output cannot emit Tier 1 evidence';
  }

  // Empty spatial result detection
  if (
    data?.featureCount === 0 ||
    data?.count === 0 ||
    (Array.isArray(data?.features) && data.features.length === 0) ||
    (Array.isArray(data?.comparables) && data.comparables.length === 0)
  ) {
    return 'empty spatial result cannot emit Tier 1 evidence';
  }

  // Array JSON payload (e.g. cct_valuations returns array of feature properties)
  const jsonBlock = step.result.content.find((c) => c.type === 'json');
  if (
    jsonBlock &&
    jsonBlock.type === 'json' &&
    Array.isArray(jsonBlock.data) &&
    jsonBlock.data.length === 0
  ) {
    return 'empty spatial result cannot emit Tier 1 evidence';
  }

  if (/zoning code at point:\s*unknown\b/i.test(text)) {
    return 'unresolved unknown zoning cannot emit Tier 1 evidence';
  }

  return null;
}

function isStepFixtureBacked(step: AgentStepResult): boolean {
  const data = getJsonPayload(step.result);
  const annotations = step.result?.annotations ?? {};
  return (
    data?.provider === 'fixture' ||
    annotations.fixtureBacked === true ||
    annotations.provider === 'fixture'
  );
}

export function verifyRunEvidence(
  input: EvidenceGuardianInput
): VerificationReport {
  const stepResults = input.stepResults ?? [];
  const collectedEvidence = input.collectedEvidence ?? [];
  const extraEvidence = input.extraEvidence ?? [];

  const strippedEvidence: StrippedEvidenceRecord[] = [];
  const strippedIds = new Set<string>();
  const verifiedEvidence: EvidenceItem[] = [];
  const seenIds = new Set<string>();

  const registerEvidence = (item: EvidenceItem, step?: AgentStepResult) => {
    const invalidReason = getInvalidTier1Reason(item, step);
    if (invalidReason) {
      strippedIds.add(item.id);
      strippedEvidence.push({
        stepId: step?.stepId,
        toolName: step?.toolName ?? item.toolName,
        evidenceId: item.id,
        reason: invalidReason,
      });
      return;
    }
    if (seenIds.has(item.id)) return;
    seenIds.add(item.id);
    verifiedEvidence.push(item);
  };

  // 1. Ingest evidence from prior non-compiler steps first so step context is preserved.
  for (const step of stepResults) {
    if (!step.ok || !step.result || step.toolName === 'evidence_compile') {
      continue;
    }
    for (const item of step.result.evidence ?? []) {
      registerEvidence(item, step);
    }
  }

  // 2. Ingest any collectedEvidence or extraEvidence not already seen or stripped.
  for (const item of [...collectedEvidence, ...extraEvidence]) {
    if (strippedIds.has(item.id)) continue;
    registerEvidence(item);
  }

  const evidenceById = new Map<string, EvidenceItem>(
    verifiedEvidence.map((item) => [item.id, item])
  );

  // 3. Verify every claim in each step's ClaimLedger.
  const claims: VerifiedClaimResult[] = [];
  const unbackedProtectedClaims: VerifiedClaimResult[] = [];
  const fixtureClaims: VerifiedClaimResult[] = [];
  const tier2Claims: VerifiedClaimResult[] = [];
  let verifiedProtectedClaimsCount = 0;

  for (const step of stepResults) {
    if (!step.ok || !step.result || step.toolName === 'evidence_compile') {
      continue;
    }
    const stepFixtureBacked = isStepFixtureBacked(step);
    const stepClaims: ClaimEntry[] = step.result.claims ?? [];

    for (const claim of stepClaims) {
      const linkedItems = (claim.evidenceIds ?? [])
        .map((id) => evidenceById.get(id))
        .filter((ev): ev is EvidenceItem => ev !== undefined);

      const groundedIds = linkedItems
        .filter((ev) => ev.tier === 0 || ev.tier === 1)
        .map((ev) => ev.id);

      const hasTier2Link = linkedItems.some((ev) => ev.tier === 2);

      if (claim.fixtureBacked || stepFixtureBacked) {
        const record: VerifiedClaimResult = {
          stepId: step.stepId,
          toolName: step.toolName,
          claim,
          status: 'fixture-downgraded',
          reason: 'Claim is backed by static fixture data rather than verified municipal/open data.',
          verifiedEvidenceIds: [],
        };
        claims.push(record);
        fixtureClaims.push(record);
        continue;
      }

      if (claim.kind === 'advisory') {
        const record: VerifiedClaimResult = {
          stepId: step.stepId,
          toolName: step.toolName,
          claim,
          status: 'advisory',
          verifiedEvidenceIds: groundedIds,
        };
        claims.push(record);
        if (hasTier2Link || groundedIds.length === 0) {
          tier2Claims.push(record);
        }
        continue;
      }

      if (PROTECTED_CLAIM_KINDS.has(claim.kind)) {
        if (groundedIds.length > 0) {
          verifiedProtectedClaimsCount += 1;
          claims.push({
            stepId: step.stepId,
            toolName: step.toolName,
            claim,
            status: 'verified',
            verifiedEvidenceIds: groundedIds,
          });
        } else {
          const record: VerifiedClaimResult = {
            stepId: step.stepId,
            toolName: step.toolName,
            claim,
            status: 'unbacked',
            reason: `Protected ${claim.kind} claim "${claim.summary}" lacks a verified Tier 0 or Tier 1 evidenceId.`,
            verifiedEvidenceIds: [],
          };
          claims.push(record);
          unbackedProtectedClaims.push(record);
        }
      }
    }
  }

  const groundedEvidence = verifiedEvidence.filter(
    (e) => e.tier === 0 || e.tier === 1
  );
  const tier2Evidence = verifiedEvidence.filter((e) => e.tier === 2);

  const hasFixtureProtectedClaims = fixtureClaims.some((c) =>
    PROTECTED_CLAIM_KINDS.has(c.claim.kind)
  );
  const failClosed =
    groundedEvidence.length === 0 ||
    unbackedProtectedClaims.length > 0 ||
    hasFixtureProtectedClaims;

  const warnings: string[] = [];
  for (const stripped of strippedEvidence) {
    warnings.push(
      `Stripped invalid Tier 1 evidence ${stripped.evidenceId} from ${stripped.toolName}: ${stripped.reason}.`
    );
  }
  for (const unbacked of unbackedProtectedClaims) {
    warnings.push(
      unbacked.reason ??
        `Unbacked ${unbacked.claim.kind} claim from ${unbacked.toolName}.`
    );
  }
  for (const fixture of fixtureClaims) {
    warnings.push(
      `Fixture-backed ${fixture.claim.kind} claim from ${fixture.toolName} downgraded to unverified.`
    );
  }

  return {
    verifiedEvidence,
    strippedEvidence,
    groundedEvidenceCount: groundedEvidence.length,
    tier2EvidenceCount: tier2Evidence.length,
    claims,
    verifiedProtectedClaimsCount,
    unbackedProtectedClaims,
    fixtureClaims,
    tier2Claims,
    hasVerifiedGrounding: !failClosed,
    hasTier2Content: tier2Evidence.length > 0 || tier2Claims.length > 0,
    generalKnowledgeRequired: failClosed,
    warnings,
  };
}
