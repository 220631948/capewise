/**
 * ============================================================
 * FILE: src/services/__tests__/transactionalCopilotService.unit.test.ts
 * PURPOSE:
 *   Unit test suite verifying the unified transactional AI copilot service:
 *   PII scrubbing, fail-closed unverified zoning/valuation guards, deterministic
 *   fallbacks (null, 401, 429/quota, network error), demo fixture badging,
 *   advisory disclaimers, IC Memo PDF narrative embedding, MPRA Section 49
 *   multi-point fallback, and natural-language deal pipeline filter parsing.
 *
 * RESPONSIBILITIES:
 *   - Verify scrubParcelData strips owner/ID PII before LLM serialization
 *   - Verify zero ObjectorDetails PII is ever serialized into MPRA prompts
 *   - Verify fail-closed handling when zoningEnvelope is absent or roll valuation is unverified
 *   - Verify clean deterministic fallback on null, HTTP 401, HTTP 429/quota, and thrown errors
 *   - Verify NL deal pipeline query parsing, chip generation/removal, and deal matching
 *   - Verify buildDealMemoPdfBytes embeds optional executiveSummary narrative
 *   - Verify ValuationAppealService.assembleMpraObjectionPayload uses multi-point template
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/services/transactionalCopilotService.ts,
 *   src/services/pdf/dealMemoPdfBuilder.ts, and src/services/valuationAppealService.ts.
 *
 * KEY ELEMENTS:
 *   - node:test + node:assert/strict test cases using dependency injection
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/services/transactionalCopilotService
 *   - @/services/valuationAppealService
 *   - @/services/pdf/dealMemoPdfBuilder
 *   - @/components/deals/dossier/dealDossierDerivations
 *
 * DATA FLOW:
 *   Input:  Deal/parcel fixtures and mocked geminiService dependencies
 *   Output: Assertions on prompts, provenance, disclaimers, PDF bytes, and NL filter results
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created comprehensive unit test suite for unified transactional copilot.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/services/__tests__/transactionalCopilotService.unit.test.ts`.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDealFilterChips,
  draftDealUnderwritingNarrative,
  draftMpraObjectionMotivation,
  matchesDealPipelineFilter,
  MPRA_ADVISORY_DISCLAIMER,
  parseDealPipelineQuery,
  parseLocalDealPipelineQuery,
  removeDealFilterChip,
  UNDERWRITING_ADVISORY_DISCLAIMER,
} from '@/services/transactionalCopilotService';
import { ValuationAppealService } from '@/services/valuationAppealService';
import { buildDealMemoPdfBytes } from '@/services/pdf/dealMemoPdfBuilder';
import {
  deriveDealRatesData,
  deriveDealZoningInfo,
  deriveDueDiligenceSummary,
  type DossierDealRecord,
} from '@/components/deals/dossier/dealDossierDerivations';
import type { ObjectorDetails } from '@/types/valuationAppeal';

const UNVERIFIED_DEAL: DossierDealRecord & Record<string, unknown> = {
  id: 'deal-unverified-1',
  parcelId: 'erf-9001',
  erfNumber: '9001',
  projectName: 'Woodstock Infill Site',
  address: '12 Albert Road, Woodstock',
  stage: 'due_diligence',
  priority: 'High',
  value: 12_500_000,
  netAnnualYield: 9.2,
  ownerUid: 'uid-secret-123',
  owner: 'Secret Private Owner Pty Ltd',
  ownerName: 'Jane Confidential',
  idNumber: '8501015009087',
  createdAt: '2026-12-20T00:00:00.000Z',
  updatedAt: '2026-12-20T00:00:00.000Z',
};

test('draftDealUnderwritingNarrative scrubs owner/ID PII and enforces fail-closed unverified zoning', async () => {
  let capturedPrompt = '';
  const ratesData = deriveDealRatesData(UNVERIFIED_DEAL);
  const zoningInfo = deriveDealZoningInfo(UNVERIFIED_DEAL);
  const dueDiligence = deriveDueDiligenceSummary(UNVERIFIED_DEAL.evidenceDossier);

  assert.equal(zoningInfo.isVerified, false, 'fixture deal must have unverified zoning');

  const result = await draftDealUnderwritingNarrative(
    {
      deal: UNVERIFIED_DEAL,
      ratesData,
      zoningInfo,
      dueDiligence,
      isDemoFixture: true,
    },
    {
      generateText: async (prompt) => {
        capturedPrompt = prompt;
        return 'Executive Summary: Woodstock Infill Site shows R 12,500,000 acquisition value. Zoning rights are UNVERIFIED pending official City of Cape Town certificate.';
      },
    }
  );

  // Verify PII was scrubbed from prompt
  assert.ok(!capturedPrompt.includes('Secret Private Owner Pty Ltd'), 'owner must be scrubbed');
  assert.ok(!capturedPrompt.includes('Jane Confidential'), 'ownerName must be scrubbed');
  assert.ok(!capturedPrompt.includes('8501015009087'), 'idNumber must be scrubbed');
  assert.ok(!capturedPrompt.includes('uid-secret-123'), 'ownerUid must not leak into prompt');

  // Verify fail-closed zoning instruction and demo badge
  assert.ok(capturedPrompt.includes('UNVERIFIED'), 'prompt must indicate unverified zoning');
  assert.equal(result.provenance, 'gemini');
  assert.ok(/\bDEMO\b/i.test(result.text), 'demo fixture narrative must include DEMO badge');
  assert.ok(
    result.text.includes('decision-support'),
    'narrative must include non-authoritative advisory disclaimer'
  );
  assert.ok(
    (result.redFlags?.length ?? 0) >= 2,
    'red flags must flag unverified zoning and demo fixture'
  );
});

test('draftDealUnderwritingNarrative degrades to deterministic fallback on null, HTTP 429 quota, and network error', async () => {
  const ratesData = deriveDealRatesData(UNVERIFIED_DEAL);
  const zoningInfo = deriveDealZoningInfo(UNVERIFIED_DEAL);
  const dueDiligence = deriveDueDiligenceSummary(UNVERIFIED_DEAL.evidenceDossier);

  const scenarios: Array<{
    name: string;
    generateText: () => Promise<string | null>;
  }> = [
    { name: 'null (guest/401)', generateText: async () => null },
    { name: 'HTTP 429 quota string', generateText: async () => 'AI Quota Exceeded: 429 rate limit reached' },
    { name: 'network throw', generateText: async () => { throw new Error('Failed to fetch'); } },
  ];

  for (const scenario of scenarios) {
    const result = await draftDealUnderwritingNarrative(
      {
        deal: UNVERIFIED_DEAL,
        ratesData,
        zoningInfo,
        dueDiligence,
        isDemoFixture: true,
      },
      { generateText: scenario.generateText }
    );

    assert.equal(result.provenance, 'fallback', `${scenario.name} must fall back`);
    assert.ok(result.text.includes('DEMO FIXTURE'), `${scenario.name} must preserve DEMO badge`);
    assert.ok(result.text.includes('UNVERIFIED'), `${scenario.name} must state unverified zoning`);
    assert.ok(
      result.text.includes(UNDERWRITING_ADVISORY_DISCLAIMER),
      `${scenario.name} must include advisory disclaimer`
    );
  }
});

test('draftMpraObjectionMotivation fails closed when roll valuation is unverified without calling LLM', async () => {
  let llmCalled = false;
  const result = await draftMpraObjectionMotivation(
    {
      analysis: null,
      hasVerifiedRollValuation: false,
      formType: 'FORM_A_RESIDENTIAL',
      proposedValuationZar: 0,
      selectedGroundCodes: ['OVERSTATED_MARKET_VALUE'],
      selectedComparables: [],
      parcelMeta: { erfNumber: '4410', suburb: 'Gardens' },
    },
    {
      generateText: async () => {
        llmCalled = true;
        return 'Should never be called';
      },
    }
  );

  assert.equal(llmCalled, false, 'LLM must not be called when roll valuation is unverified');
  assert.equal(result.provenance, 'fallback');
  assert.ok(/UNVERIFIED/i.test(result.text), 'must state roll valuation is unverified');
  assert.ok(result.text.includes(MPRA_ADVISORY_DISCLAIMER), 'must include statutory advisory disclaimer');
});

test('draftMpraObjectionMotivation cites roll delta, grounds, comparables, SAPOA savings, and excludes ObjectorDetails PII', async () => {
  const analysis = ValuationAppealService.analyzeParcelValuationAnomaly(
    {
      id: 'wcgp-1042',
      erfNumber: '1042',
      suburb: 'Claremont',
      address: '1042 Main Road, Claremont',
      zoning: 'SR1',
      areaSqm: 750,
      currentValuationZar: 4_850_000,
      historicValuations: { GV2022: 3_400_000 },
    },
    3_400_000,
    3_950_000
  );

  let capturedPrompt = '';
  const geminiResult = await draftMpraObjectionMotivation(
    {
      analysis,
      hasVerifiedRollValuation: true,
      formType: 'FORM_A_RESIDENTIAL',
      proposedValuationZar: 3_950_000,
      selectedGroundCodes: ['OVERSTATED_MARKET_VALUE'],
      selectedComparables: analysis.comparableEvidence.slice(0, 2),
    },
    {
      generateText: async (prompt) => {
        capturedPrompt = prompt;
        return 'Formal MPRA Section 49(1)(a) motivation for Erf 1042 Claremont citing GV2025 roll delta of +42.6% and comparable sales supporting R 3,950,000.';
      },
    }
  );

  assert.equal(geminiResult.provenance, 'gemini');
  assert.ok(geminiResult.text.includes(MPRA_ADVISORY_DISCLAIMER));
  assert.ok(!/fullName|idOrRegistrationNumber|contactPhone|emailAddress/i.test(capturedPrompt));

  // Fallback path (guest / 401)
  const fallbackResult = await draftMpraObjectionMotivation(
    {
      analysis,
      hasVerifiedRollValuation: true,
      formType: 'FORM_A_RESIDENTIAL',
      proposedValuationZar: 3_950_000,
      selectedGroundCodes: ['OVERSTATED_MARKET_VALUE'],
      selectedComparables: analysis.comparableEvidence.slice(0, 2),
    },
    { generateText: async () => null }
  );

  assert.equal(fallbackResult.provenance, 'fallback');
  assert.ok(fallbackResult.text.includes('FORM A (RESIDENTIAL)'));
  assert.ok(fallbackResult.text.includes('42.6%'));
  assert.ok(fallbackResult.text.includes('Section 49(1)(a)'));
  assert.ok(fallbackResult.text.includes('SAPOA'));
  assert.ok(fallbackResult.text.includes(MPRA_ADVISORY_DISCLAIMER));
});

test('ValuationAppealService.assembleMpraObjectionPayload uses multi-point deterministic template when motivationNarrative is omitted', () => {
  const analysis = ValuationAppealService.analyzeParcelValuationAnomaly(
    {
      erfNumber: '5501',
      suburb: 'Foreshore',
      zoning: 'GB5',
      areaSqm: 2000,
      currentValuationZar: 25_000_000,
      historicValuations: { GV2022: 18_000_000 },
    },
    18_000_000,
    20_000_000
  );

  const objector: ObjectorDetails = {
    fullName: 'Sipho Ndlovu',
    idOrRegistrationNumber: '7805125009081',
    role: 'OWNER',
    contactPhone: '+27 21 555 0100',
    emailAddress: 'sipho@example.co.za',
    postalAddress: 'PO Box 42, Cape Town',
  };

  const payload = ValuationAppealService.assembleMpraObjectionPayload(analysis, objector);
  assert.equal(payload.formType, 'FORM_B_COMMERCIAL');
  assert.ok(payload.motivationNarrative.includes('FORM B (COMMERCIAL / NON-RESIDENTIAL)'));
  assert.ok(payload.motivationNarrative.includes('1. VALUATION ROLL DELTA'));
  assert.ok(payload.motivationNarrative.includes('2. SELECTED MPRA SECTION 49 STATUTORY GROUNDS'));
  assert.ok(payload.motivationNarrative.includes('3. COMPARABLE SALES EVIDENCE SCHEDULE'));
  assert.ok(payload.motivationNarrative.includes('4. DUAL-MODEL SAPOA RATES IMPACT'));
  assert.ok(payload.motivationNarrative.includes(MPRA_ADVISORY_DISCLAIMER));
});

test('buildDealMemoPdfBytes embeds optional executiveSummary narrative without error', async () => {
  const baseBytes = await buildDealMemoPdfBytes({ deal: UNVERIFIED_DEAL });
  const withSummaryBytes = await buildDealMemoPdfBytes({
    deal: UNVERIFIED_DEAL,
    executiveSummary:
      'Investment Thesis: Strategic Woodstock infill opportunity.\n\n' +
      UNDERWRITING_ADVISORY_DISCLAIMER,
    executiveSummaryProvenance: 'fallback',
    isDemoFixture: true,
  });

  assert.equal(new TextDecoder().decode(withSummaryBytes.slice(0, 5)), '%PDF-');
  assert.ok(
    withSummaryBytes.length > baseBytes.length,
    'PDF with executive summary should include additional narrative content'
  );
});

test('parseLocalDealPipelineQuery parses stage, priority, zoning, location, and ZAR bounds and filters deals accurately', () => {
  const parsed = parseLocalDealPipelineQuery(
    'high-priority MU2 or GB5 deals in valuation under R15M'
  );

  assert.equal(parsed.provenance, 'fallback');
  assert.deepEqual(parsed.priorities, ['High']);
  assert.deepEqual(parsed.zoningCodes.sort(), ['GB5', 'MU2']);
  assert.deepEqual(parsed.stages, ['valuation']);
  assert.equal(parsed.valueMaxZar, 15_000_000);
  assert.equal(parsed.keyword, undefined);

  const chips = buildDealFilterChips(parsed);
  assert.equal(chips.length, 5); // stage + priority + 2 zonings + valueMax

  // Matching deal
  assert.equal(
    matchesDealPipelineFilter(
      {
        stage: 'valuation',
        priority: 'High',
        zoningCode: 'MU2',
        address: '14 Kloof Street, Gardens',
        projectName: 'Kloof Mixed-Use',
        parcelId: 'wcgp-4410',
        value: 14_800_000,
      },
      parsed
    ),
    true
  );

  // Over value cap
  assert.equal(
    matchesDealPipelineFilter(
      {
        stage: 'valuation',
        priority: 'High',
        zoningCode: 'MU2',
        address: '14 Kloof Street, Gardens',
        projectName: 'Kloof Mixed-Use',
        parcelId: 'wcgp-4410',
        value: 18_000_000,
      },
      parsed
    ),
    false
  );

  // Removing stage chip relaxes stage filter
  const withoutStage = removeDealFilterChip(parsed, 'stage:valuation');
  assert.ok(withoutStage);
  assert.deepEqual(withoutStage.stages, []);
  assert.equal(
    matchesDealPipelineFilter(
      {
        stage: 'offer',
        priority: 'High',
        zoningCode: 'GB5',
        address: '80 Buitengracht Street, Cape Town CBD',
        projectName: 'Buitengracht Hub',
        parcelId: 'wcgp-6721',
        value: 8_500_000,
      },
      withoutStage
    ),
    true
  );
});

test('parseDealPipelineQuery distinguishes Gemini AI provenance from local fallback', async () => {
  // Remote throws -> fallback
  const fallbackParsed = await parseDealPipelineQuery('MU2 deals in Camps Bay between R5M and R20M', {
    parseSpatialQuery: async () => {
      throw new Error('offline');
    },
  });
  assert.equal(fallbackParsed.provenance, 'fallback');
  assert.equal(fallbackParsed.location, 'Camps Bay');
  assert.equal(fallbackParsed.valueMinZar, 5_000_000);
  assert.equal(fallbackParsed.valueMaxZar, 20_000_000);

  // Remote enriches result -> gemini
  const geminiParsed = await parseDealPipelineQuery('mixed use near city bowl under R15M', {
    parseSpatialQuery: async () => ({
      municipality: 'Gardens',
      zoning: ['MU2'],
      priceMax: 15_000_000,
    }),
  });
  assert.equal(geminiParsed.provenance, 'gemini');
  assert.equal(geminiParsed.location, 'Gardens');
  assert.deepEqual(geminiParsed.zoningCodes, ['MU2']);
  assert.equal(geminiParsed.valueMaxZar, 15_000_000);
});
