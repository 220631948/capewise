/**
 * ============================================================
 * FILE: src/services/__tests__/aiDrafters.unit.test.ts
 * PURPOSE:
 *   Unit test suite verifying the targeted AI drafters for:
 *   - MPRA Section 49 objection motivation (ValuationAppealService)
 *   - Investment Committee (IC) Memo executive summary (dealExecutiveSummaryDrafter)
 *   - Reviewed executive summary rendering in DealMemoPdfBuilder
 *
 * RESPONSIBILITIES:
 *   - Verify Form A (Residential) and Form B (Commercial) deterministic MPRA motivations
 *   - Verify assembleMpraObjectionPayload uses the deterministic builder by default
 *   - Verify zero ObjectorDetails or parcel owner PII enters prompt strings
 *   - Verify fail-closed zoning behavior when zoningEnvelope is absent
 *   - Verify clean fallback to deterministic templates on null, HTTP 401, HTTP 429, and errors
 *   - Verify non-authoritative statutory advisory disclaimer is present on all outputs
 *   - Verify buildDealMemoPdfBytes renders the reviewed executive summary and advisory notice
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite run by `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - MPRA motivation prompt, deterministic template, and fallback tests
 *   - IC Memo executive summary prompt, fail-closed zoning, and fallback tests
 *   - PDF content stream verification for reviewed executive summary + advisory notice
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:zlib, pdf-lib
 *   - @/services/valuationAppealService
 *   - @/services/geminiService
 *   - @/components/deals/dossier/dealDossierDerivations
 *   - @/components/deals/dossier/dealExecutiveSummaryDrafter
 *   - @/services/pdf/dealMemoPdfBuilder
 *   - @/types/confidence, @/types/domain
 *
 * DATA FLOW:
 *   Input:  ValuationAnomalyAnalysis and DealRecord fixtures + mocked geminiService/fetch
 *   Output: Assertions on prompts, fallback templates, disclaimers, and PDF text streams
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created unit tests for MPRA and IC Memo targeted AI drafters.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import zlib from 'node:zlib';
import { PDFArray, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import {
  MPRA_STATUTORY_ADVISORY_DISCLAIMER,
  ValuationAppealService,
} from '@/services/valuationAppealService';
import { geminiService } from '@/services/geminiService';
import {
  deriveDealRatesData,
  deriveDealZoningInfo,
  deriveDueDiligenceSummary,
  type DossierDealRecord,
} from '@/components/deals/dossier/dealDossierDerivations';
import {
  buildDealExecutiveSummaryPrompt,
  buildDeterministicDealExecutiveSummary,
  draftDealExecutiveSummary,
  IC_MEMO_STATUTORY_ADVISORY_DISCLAIMER,
} from '@/components/deals/dossier/dealExecutiveSummaryDrafter';
import { buildDealMemoPdfBytes } from '@/services/pdf/dealMemoPdfBuilder';
import { DataConfidenceTier } from '@/types/confidence';
import type { ObjectorDetails } from '@/types/valuationAppeal';

async function extractPdfText(pdfBytes: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(pdfBytes);
  const texts: string[] = [];

  for (const page of doc.getPages()) {
    const contentsRef = page.node.get(PDFName.of('Contents'));
    const rawObj = contentsRef ? doc.context.lookup(contentsRef) : undefined;
    const chunks: string[] = [];

    const decodeStream = (obj: unknown) => {
      if (obj instanceof PDFRawStream) {
        try {
          chunks.push(zlib.inflateSync(obj.contents).toString('latin1'));
        } catch {
          chunks.push(Buffer.from(obj.contents).toString('latin1'));
        }
      }
    };

    if (rawObj instanceof PDFRawStream) {
      decodeStream(rawObj);
    } else if (rawObj instanceof PDFArray) {
      for (let i = 0; i < rawObj.size(); i++) {
        decodeStream(doc.context.lookup(rawObj.get(i)));
      }
    }

    const joined = chunks.join('\n');
    const parts: string[] = [];
    for (const match of joined.matchAll(/\(([^)\\]*(?:\\.[^)\\]*)*)\)/g)) {
      parts.push(match[1].replace(/\\([()\\])/g, '$1'));
    }
    for (const match of joined.matchAll(/<([0-9A-Fa-f]{4,})>/g)) {
      const hex = match[1];
      if (hex.length % 2 === 0) {
        const decoded = Buffer.from(hex, 'hex').toString('latin1');
        if (/^[\x20-\x7E]+$/.test(decoded)) {
          parts.push(decoded);
        }
      }
    }
    texts.push(parts.join(' '));
  }

  return texts.join('\n');
}

const SAMPLE_OBJECTOR: ObjectorDetails = {
  fullName: 'Sipho Dlamini',
  idOrRegistrationNumber: '8204155012084',
  role: 'OWNER',
  contactPhone: '+27 82 555 0199',
  emailAddress: 'sipho.dlamini@example.za',
  postalAddress: '99 Private Lane, Constantia',
};

const SAMPLE_PARCEL = {
  id: 'wcgp-1029',
  erfNumber: '1029',
  suburb: 'Cafda Village, Retreat',
  address: '5 Retreat Road, Cafda Village, Cape Town',
  zoning: 'SR1',
  extentM2: 495,
  valuation: 2450000,
  center: { lng: 18.472, lat: -34.058 },
  owner: 'Sipho Dlamini',
  ownerName: 'Sipho Dlamini',
  idNumber: '8204155012084',
};

const SAMPLE_COMMERCIAL_PARCEL = {
  id: 'wcgp-8842',
  erfNumber: '8842',
  suburb: 'Woodstock',
  address: '44 Albert Road, Woodstock, Cape Town',
  zoning: 'GB1',
  extentM2: 1200,
  valuation: 14500000,
  center: { lng: 18.448, lat: -33.927 },
};

const SAMPLE_UNVERIFIED_DEAL: DossierDealRecord = {
  id: 'deal-unverified-1',
  projectName: 'Salt River Conversion',
  parcelId: 'ERF-3301',
  address: '12 Voortrekker Rd, Salt River',
  stage: 'due_diligence',
  priority: 'High',
  value: 9_800_000,
  notes: 'Owner: Private Trust Holdings; tel +27 21 555 0100',
  ownerUid: 'uid-secret-owner-999',
  tenantId: 'tenant-alpha',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-27T00:00:00.000Z',
  evidenceDossier: {
    snapshotVersion: '1.0',
    capturedAt: '2026-12-27T09:00:00.000Z',
    capturedByUid: 'uid-secret-analyst-777',
    parcelId: 'ERF-3301',
    erfNumber: '3301',
    address: '12 Voortrekker Rd, Salt River',
    coordinates: [18.458, -33.926],
    statutoryUnderwriting: {
      valuationZar: 9_800_000,
      valuationTier: DataConfidenceTier.VERIFIED,
      rateFactor: 0.0126,
      taxableValuationZar: 9_800_000,
      rebateDeductionZar: 0,
      monthlyRatesZar: 10_290,
      fixedWaterTariffZar: 185,
      fixedElectricityServiceZar: 412,
      fixedRefuseChargeZar: 298,
      totalMonthlyMunicipalCostZar: 11_185,
      formulaReference: 'CoCT Commercial FY2025',
      fiscalYear: 'FY2025',
    },
    spatialFindings: [
      {
        id: 'sf-1',
        title: 'Heritage Protection Overlay Zone',
        tier: DataConfidenceTier.ESTIMATED,
        source: 'CoCT Open Data',
        details: 'Parcel falls within provisional HPOZ buffer.',
        timestamp: '2026-12-27T09:00:00.000Z',
      },
    ],
    dueDiligenceChecklist: [
      {
        id: 'dd-1',
        title: 'Certified Zoning Certificate',
        category: 'statutory',
        status: 'pending',
      },
      {
        id: 'dd-2',
        title: 'Deeds Office Title Deed',
        category: 'cadastral',
        status: 'verified',
        verifiedAt: '2026-12-26T00:00:00.000Z',
      },
    ],
  },
};

describe('Targeted AI Drafters — MPRA Section 49 & IC Memo Executive Summary', () => {
  test('1. buildDeterministicMpraMotivation builds structured Form A & Form B narratives with advisory disclaimer', () => {
    const resAnalysis = ValuationAppealService.analyzeParcelValuationAnomaly(
      SAMPLE_PARCEL,
      1_450_000,
      1_760_000
    );
    const formAText = ValuationAppealService.buildDeterministicMpraMotivation(resAnalysis, {
      formType: 'FORM_A_RESIDENTIAL',
      proposedValuationOverrideZar: 1_760_000,
      selectedGroundCodes: ['OVERSTATED_MARKET_VALUE'],
    });

    assert.match(formAText, /FORM A \(RESIDENTIAL\)/);
    assert.match(formAText, /Erf 1029/);
    assert.match(formAText, /MPRA Act 6 of 2004 Section 49\(1\)\(a\)/);
    assert.ok(
      formAText.includes(MPRA_STATUTORY_ADVISORY_DISCLAIMER),
      'Deterministic Form A motivation must end with statutory advisory disclaimer'
    );

    const commAnalysis = ValuationAppealService.analyzeParcelValuationAnomaly(
      SAMPLE_COMMERCIAL_PARCEL,
      9_000_000,
      11_000_000
    );
    const formBText = ValuationAppealService.buildDeterministicMpraMotivation(commAnalysis, {
      formType: 'FORM_B_COMMERCIAL',
      proposedValuationOverrideZar: 11_000_000,
    });
    assert.match(formBText, /FORM B \(NON-RESIDENTIAL \/ COMMERCIAL\)/);
    assert.match(formBText, /Erf 8842/);
    assert.ok(formBText.includes(MPRA_STATUTORY_ADVISORY_DISCLAIMER));

    // assembleMpraObjectionPayload uses the deterministic builder by default
    const payload = ValuationAppealService.assembleMpraObjectionPayload(
      resAnalysis,
      SAMPLE_OBJECTOR
    );
    assert.match(payload.motivationNarrative, /MPRA SECTION 49 OBJECTION MOTIVATION/);
    assert.ok(payload.motivationNarrative.includes(MPRA_STATUTORY_ADVISORY_DISCLAIMER));
  });

  test('2. MPRA prompt scrubs parcel PII via scrubParcelData and excludes all ObjectorDetails fields', () => {
    const analysis = ValuationAppealService.analyzeParcelValuationAnomaly(
      SAMPLE_PARCEL,
      1_450_000,
      1_760_000
    );

    let scrubCalled = false;
    const origScrub = geminiService.scrubParcelData;
    geminiService.scrubParcelData = (parcel) => {
      scrubCalled = true;
      return origScrub.call(geminiService, parcel);
    };

    try {
      const prompt = ValuationAppealService.buildMpraMotivationPrompt(analysis, {
        formType: 'FORM_A_RESIDENTIAL',
        proposedValuationOverrideZar: 1_760_000,
        selectedGroundCodes: ['OVERSTATED_MARKET_VALUE'],
      });

      assert.equal(scrubCalled, true, 'MPRA prompt assembly must call geminiService.scrubParcelData');
      assert.equal(prompt.includes(SAMPLE_OBJECTOR.fullName), false);
      assert.equal(prompt.includes(SAMPLE_OBJECTOR.idOrRegistrationNumber), false);
      assert.equal(prompt.includes(SAMPLE_OBJECTOR.contactPhone), false);
      assert.equal(prompt.includes(SAMPLE_OBJECTOR.emailAddress), false);
      assert.equal(prompt.includes('ownerName'), false);
      assert.equal(prompt.includes('idNumber'), false);
      assert.match(prompt, /Erf 1029|1029/);
      assert.match(prompt, /OVERSTATED_MARKET_VALUE|Overstated Market Value/i);
    } finally {
      geminiService.scrubParcelData = origScrub;
    }
  });

  test('3. MPRA drafter falls back cleanly on null, quota error string, and thrown error, and appends disclaimer on AI output', async () => {
    const analysis = ValuationAppealService.analyzeParcelValuationAnomaly(
      SAMPLE_PARCEL,
      1_450_000,
      1_760_000
    );
    const origGenerate = geminiService.generateText;

    try {
      // Case A: null return (unauthenticated / 401 / 429)
      geminiService.generateText = async () => null;
      const fallbackRes = await ValuationAppealService.draftMpraObjectionMotivation(analysis, {
        formType: 'FORM_A_RESIDENTIAL',
      });
      assert.equal(fallbackRes.source, 'fallback');
      assert.match(fallbackRes.text, /FORM A \(RESIDENTIAL\)/);
      assert.ok(fallbackRes.text.includes(MPRA_STATUTORY_ADVISORY_DISCLAIMER));

      // Case B: quota string returned
      geminiService.generateText = async () =>
        'Too many Gemini AI requests, please try again later.';
      const quotaRes = await ValuationAppealService.draftMpraObjectionMotivation(analysis, {
        formType: 'FORM_A_RESIDENTIAL',
      });
      assert.equal(quotaRes.source, 'fallback');
      assert.match(quotaRes.text, /MPRA SECTION 49 OBJECTION MOTIVATION/);

      // Case C: thrown exception
      geminiService.generateText = async () => {
        throw new Error('Network unreachable');
      };
      const errRes = await ValuationAppealService.draftMpraObjectionMotivation(analysis);
      assert.equal(errRes.source, 'error-fallback');
      assert.ok(errRes.text.includes(MPRA_STATUTORY_ADVISORY_DISCLAIMER));

      // Case D: valid Gemini AI response (auto-appends disclaimer when absent)
      geminiService.generateText = async () =>
        '1. Valuation Discrepancy\nThe GV2025 roll valuation of R 2,450,000 exceeds verified precinct comparable sales for Erf 1029 by a material margin under MPRA Section 49(1)(a).';
      const aiRes = await ValuationAppealService.draftMpraObjectionMotivation(analysis);
      assert.equal(aiRes.source, 'gemini');
      assert.match(aiRes.text, /1\. Valuation Discrepancy/);
      assert.ok(
        aiRes.text.includes(MPRA_STATUTORY_ADVISORY_DISCLAIMER),
        'AI response without disclaimer must have statutory advisory disclaimer appended'
      );
    } finally {
      geminiService.generateText = origGenerate;
    }
  });

  test('4. IC Memo executive summary prompt scrubs owner PII and preserves fail-closed zoning when zoningEnvelope is absent', () => {
    const dealWithOwnerPii = {
      ...SAMPLE_UNVERIFIED_DEAL,
      owner: 'Jane Secret Owner',
      ownerName: 'Jane Secret Owner',
      idNumber: '7901010000081',
    } as DossierDealRecord;

    const ratesData = deriveDealRatesData(dealWithOwnerPii);
    const zoningInfo = deriveDealZoningInfo(dealWithOwnerPii);
    const ddSummary = deriveDueDiligenceSummary(dealWithOwnerPii.evidenceDossier);

    assert.equal(zoningInfo.isVerified, false, 'Fixture must have unverified zoning');

    let scrubCalled = false;
    const origScrub = geminiService.scrubParcelData;
    geminiService.scrubParcelData = (parcel) => {
      scrubCalled = true;
      return origScrub.call(geminiService, parcel);
    };

    try {
      const prompt = buildDealExecutiveSummaryPrompt(
        dealWithOwnerPii,
        ratesData,
        zoningInfo,
        ddSummary
      );
      assert.equal(scrubCalled, true, 'IC Memo prompt assembly must call geminiService.scrubParcelData');
      assert.equal(prompt.includes('Jane Secret Owner'), false, 'Owner name must be scrubbed');
      assert.equal(prompt.includes('7901010000081'), false, 'Owner ID number must be scrubbed');
      assert.equal(prompt.includes('uid-secret-owner-999'), false, 'ownerUid must not enter prompt');
      assert.equal(prompt.includes('uid-secret-analyst-777'), false, 'capturedByUid must not enter prompt');
      assert.match(prompt, /UNVERIFIED/i);
      assert.match(prompt, /Do NOT invent or assume FAR, height, coverage/i);
      assert.equal(prompt.includes('General Residential 4'), false, 'Must not fabricate GR4');
    } finally {
      geminiService.scrubParcelData = origScrub;
    }

    const deterministic = buildDeterministicDealExecutiveSummary(
      dealWithOwnerPii,
      ratesData,
      zoningInfo,
      ddSummary
    );
    assert.match(deterministic, /Unverified DMS 2015 zoning envelope/i);
    assert.equal(deterministic.includes('General Residential 4'), false);
    assert.ok(deterministic.includes(IC_MEMO_STATUTORY_ADVISORY_DISCLAIMER));
  });

  test('5. IC Memo drafter falls back cleanly on null, HTTP 401/429, and errors, and appends disclaimer on AI output', async () => {
    const ratesData = deriveDealRatesData(SAMPLE_UNVERIFIED_DEAL);
    const zoningInfo = deriveDealZoningInfo(SAMPLE_UNVERIFIED_DEAL);
    const ddSummary = deriveDueDiligenceSummary(SAMPLE_UNVERIFIED_DEAL.evidenceDossier);
    const origGenerate = geminiService.generateText;

    try {
      geminiService.generateText = async () => null;
      const nullRes = await draftDealExecutiveSummary(
        SAMPLE_UNVERIFIED_DEAL,
        ratesData,
        zoningInfo,
        ddSummary
      );
      assert.equal(nullRes.source, 'fallback');
      assert.match(nullRes.text, /EXECUTIVE SUMMARY: Salt River Conversion/);
      assert.ok(nullRes.text.includes(IC_MEMO_STATUTORY_ADVISORY_DISCLAIMER));

      geminiService.generateText = async () =>
        'Too many Gemini AI requests, please try again later.';
      const quotaRes = await draftDealExecutiveSummary(
        SAMPLE_UNVERIFIED_DEAL,
        ratesData,
        zoningInfo,
        ddSummary
      );
      assert.equal(quotaRes.source, 'fallback');

      geminiService.generateText = async () => {
        throw new Error('503 service unavailable');
      };
      const errRes = await draftDealExecutiveSummary(
        SAMPLE_UNVERIFIED_DEAL,
        ratesData,
        zoningInfo,
        ddSummary
      );
      assert.equal(errRes.source, 'error-fallback');

      geminiService.generateText = async () =>
        'Salt River Conversion presents a R 9.8M acquisition opportunity with R 11,185/mo municipal overhead. Zoning remains unverified and requires a certified DMS 2015 certificate prior to commitment.';
      const aiRes = await draftDealExecutiveSummary(
        SAMPLE_UNVERIFIED_DEAL,
        ratesData,
        zoningInfo,
        ddSummary
      );
      assert.equal(aiRes.source, 'gemini');
      assert.match(aiRes.text, /Salt River Conversion presents/);
      assert.ok(aiRes.text.includes(IC_MEMO_STATUTORY_ADVISORY_DISCLAIMER));
    } finally {
      geminiService.generateText = origGenerate;
    }
  });

  test('6. buildDealMemoPdfBytes renders reviewed executiveSummary with advisory notice when provided', async () => {
    const customSummary =
      'Reviewed IC overview: Salt River Conversion carries R 11,185/mo statutory municipal overhead. Key risk: DMS 2015 zoning certificate remains pending.';
    const pdfWithSummary = await buildDealMemoPdfBytes({
      deal: SAMPLE_UNVERIFIED_DEAL,
      generatedAt: '2026-12-29T10:00:00.000Z',
      executiveSummary: customSummary,
    });
    const textWithSummary = await extractPdfText(pdfWithSummary);
    assert.match(textWithSummary, /UNDERWRITING EXECUTIVE SUMMARY & KEY RISKS/);
    assert.match(textWithSummary, /Reviewed IC overview: Salt River Conversion/);
    assert.match(textWithSummary, /ADVISORY NOTICE: Non-authoritative underwriting summary/);

    const pdfWithoutSummary = await buildDealMemoPdfBytes({
      deal: SAMPLE_UNVERIFIED_DEAL,
      generatedAt: '2026-12-29T10:00:00.000Z',
    });
    const textWithoutSummary = await extractPdfText(pdfWithoutSummary);
    assert.equal(
      /UNDERWRITING EXECUTIVE SUMMARY & KEY RISKS/.test(textWithoutSummary),
      false,
      'PDF without executiveSummary option must not render summary block'
    );

    const pdfFromPersistedDossier = await buildDealMemoPdfBytes({
      deal: {
        ...SAMPLE_UNVERIFIED_DEAL,
        evidenceDossier: {
          snapshotVersion: '1.0',
          capturedAt: '2026-12-29T10:00:00.000Z',
          capturedByUid: 'analyst-1',
          parcelId: SAMPLE_UNVERIFIED_DEAL.parcelId,
          statutoryUnderwriting: {
            fiscalYear: 'FY2025/26',
            valuationZar: 9500000,
            valuationTier: DataConfidenceTier.VERIFIED,
            taxableValuationZar: 9500000,
            rebateDeductionZar: 0,
            rateFactor: 0.006344,
            monthlyRatesZar: 5022,
            fixedWaterTariffZar: 500,
            fixedElectricityServiceZar: 1200,
            fixedRefuseChargeZar: 350,
            totalMonthlyMunicipalCostZar: 7072,
            formulaReference: 'CoCT FY2025/26 MPRA',
          },
          spatialFindings: [],
          dueDiligenceChecklist: [],
          executiveSummary: 'Persisted dossier summary for IC review.',
        },
      },
      generatedAt: '2026-12-29T10:00:00.000Z',
    });
    const textFromPersistedDossier = await extractPdfText(pdfFromPersistedDossier);
    assert.match(textFromPersistedDossier, /Persisted dossier summary for IC review/);

    const pdfFromLegacyDeal = await buildDealMemoPdfBytes({
      deal: {
        ...SAMPLE_UNVERIFIED_DEAL,
        executiveSummary: 'Persisted legacy deal summary.',
      },
      generatedAt: '2026-12-29T10:00:00.000Z',
    });
    const textFromLegacyDeal = await extractPdfText(pdfFromLegacyDeal);
    assert.match(textFromLegacyDeal, /Persisted legacy deal summary/);

    const pdfWithExplicitEmptyOverride = await buildDealMemoPdfBytes({
      deal: {
        ...SAMPLE_UNVERIFIED_DEAL,
        executiveSummary: 'Persisted legacy deal summary.',
      },
      generatedAt: '2026-12-29T10:00:00.000Z',
      executiveSummary: '',
    });
    const textWithExplicitEmptyOverride = await extractPdfText(pdfWithExplicitEmptyOverride);
    assert.equal(
      /UNDERWRITING EXECUTIVE SUMMARY & KEY RISKS/.test(textWithExplicitEmptyOverride),
      false,
      'Explicit empty options.executiveSummary must override persisted deal summary'
    );
  });

  test('7. MPRA and IC Memo drafters pass structured ragContext and surface groundingCitations', async () => {
    const analysis = ValuationAppealService.analyzeParcelValuationAnomaly(
      SAMPLE_PARCEL,
      1_450_000,
      1_760_000
    );
    const ratesData = deriveDealRatesData(SAMPLE_UNVERIFIED_DEAL);
    const zoningInfo = deriveDealZoningInfo(SAMPLE_UNVERIFIED_DEAL);
    const ddSummary = deriveDueDiligenceSummary(SAMPLE_UNVERIFIED_DEAL.evidenceDossier);

    const origGenerate = geminiService.generateText;
    const capturedRagContexts: Array<Record<string, unknown> | undefined> = [];

    geminiService.generateText = (async (_prompt, _sys, _signal, options) => {
      capturedRagContexts.push(options?.ragContext as Record<string, unknown> | undefined);
      options?.onGroundingCitations?.([
        {
          type: 'bylaw',
          id: 'MPBL-2015-S99-1',
          source: 'MPBL 2015 Section 99(1)',
          title: 'Minimum Threshold Requirements for Decision-Making',
        },
      ]);
      return 'Grounded statutory draft exceeding fifty characters with full municipal valuation and zoning analysis.';
    }) as typeof geminiService.generateText;

    try {
      const mpraRes = await ValuationAppealService.draftMpraObjectionMotivation(analysis);
      assert.equal(mpraRes.source, 'gemini');
      assert.equal(mpraRes.groundingCitations?.length, 1);
      assert.equal(mpraRes.groundingCitations?.[0].id, 'MPBL-2015-S99-1');
      assert.equal(capturedRagContexts[0]?.enabled, true);
      assert.equal(capturedRagContexts[0]?.erfNumber, analysis.erfNumber);

      const dealRes = await draftDealExecutiveSummary(
        SAMPLE_UNVERIFIED_DEAL,
        ratesData,
        zoningInfo,
        ddSummary
      );
      assert.equal(dealRes.source, 'gemini');
      assert.equal(dealRes.groundingCitations?.length, 1);
      assert.equal(dealRes.groundingCitations?.[0].id, 'MPBL-2015-S99-1');
      assert.equal(capturedRagContexts[1]?.enabled, true);
      assert.equal(capturedRagContexts[1]?.currentZoning, undefined, 'unverified deal zoning must not be fabricated in ragContext');
    } finally {
      geminiService.generateText = origGenerate;
    }
  });
});
