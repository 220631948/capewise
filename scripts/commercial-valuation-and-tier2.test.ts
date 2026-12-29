/**
 * ============================================================
 * FILE: scripts/commercial-valuation-and-tier2.test.ts
 * PURPOSE:
 *   Regression and integration test suite for:
 *   1. Optional GV2025 buyer-supplied valuation validation and parsing
 *   2. Firestore checkout session metadata persistence (without overloading PayFast custom_str1..4)
 *   3. Tier comparison & checkout disclosure alignment while COCT_COMMERCIAL_CLEARANCE_APPROVED is false
 *   4. Buyer-supplied vs unvalued valuation provenance across canonical payloads, seal records, and Page 1 PDF
 *   5. Real Tier 2 server-side checks via OpportunityScoringService, StatutoryHardBlockerService,
 *      and DepartureDeltaService plus Page 2 PDF unavailable/provisional indicators
 *
 * RESPONSIBILITIES:
 *   - Verify strict integer bounds [1, 10_000_000_000] on userSuppliedValuationZar
 *   - Verify saveCheckoutSessionMetadata / loadCheckoutSessionMetadata round-trip by sessionId and m_payment_id
 *   - Verify PayFastProvider.createSession never emits custom_str5
 *   - Verify buyer-supplied valuations are never labeled as official General Valuation Roll records
 *   - Verify Tier 2 dossiers replace static 75/80/70/85 scores and 0-departure defaults with real computations
 *   - Verify Page 2 renders explicit unavailable/provisional notices with zero layout overflow
 *
 * ARCHITECTURE ROLE:
 *   Quality gate test suite registered in package.json `test:quality`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - src/utils/municipalRatesCalculator.ts
 *   - src/server/commercial/checkoutSessionMetadata.ts
 *   - src/server/commercial/commercialArtifactService.ts
 *   - src/services/permitwise/FeasibilityDossierService.ts
 *   - src/services/dossierPdfService.ts
 *   - src/services/commercial/PaymentGatewayService.ts
 *   - src/components/commercial/DossierTierComparisonTable.tsx
 *   - src/config/complianceFlags.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created comprehensive test suite for checkout valuation input,
 *     provenance propagation, and real Tier 2 server-side checks.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateUserSuppliedValuationZar,
  parseValuationInputText,
  MIN_USER_SUPPLIED_VALUATION_ZAR,
  MAX_USER_SUPPLIED_VALUATION_ZAR,
} from '../src/utils/municipalRatesCalculator';
import {
  saveCheckoutSessionMetadata,
  loadCheckoutSessionMetadata,
} from '../src/server/commercial/checkoutSessionMetadata';
import { fulfillAndStoreSealedDossier } from '../src/server/commercial/commercialArtifactService';
import { FeasibilityDossierService } from '../src/services/permitwise/FeasibilityDossierService';
import { buildDossierPdfFromPayload } from '../src/services/dossierPdfService';
import {
  PayFastPaymentProvider,
  PaymentGatewayService,
} from '../src/services/commercial/PaymentGatewayService';
import {
  getValuationAvailabilityNotice,
  COMPARISON_ROWS,
  DOSSIER_TIERS,
} from '../src/components/commercial/DossierTierComparisonTable';
import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '../src/config/complianceFlags';
import {
  A4_PAGE_WIDTH,
  DEFAULT_MARGIN_X,
  DEFAULT_RESERVED_FOOTER_HEIGHT,
  type PdfDrawRecord,
} from '../src/services/pdf/pdfDocumentEngine';
import type { ErfRecord } from '../src/types/spatial';
import type { SealStore } from '../src/services/reports/reportSealStore';
import type { ReportSealRecord } from '../src/services/reports/types';

function createMockFirestoreDb() {
  const store = new Map<string, Record<string, unknown>>();
  return {
    store,
    collection(colName: string) {
      return {
        doc(docId: string) {
          const key = `${colName}/${docId}`;
          return {
            async set(data: Record<string, unknown>) {
              store.set(key, { ...data });
            },
            async get() {
              const found = store.get(key);
              return {
                exists: Boolean(found),
                data: () => found,
              };
            },
          };
        },
      };
    },
  };
}

function createInMemorySealStore(): { store: SealStore; records: Map<string, ReportSealRecord> } {
  const records = new Map<string, ReportSealRecord>();
  const store: SealStore = {
    async saveSeal(record: ReportSealRecord) {
      records.set(record.sealId, record);
    },
    async getSealById(sealId: string) {
      return records.get(sealId) ?? null;
    },
    async getSealByShortCode(shortCode: string) {
      for (const r of records.values()) {
        if (r.shortCode === shortCode) return r;
      }
      return null;
    },
    async getSealByHash(payloadHash: string) {
      for (const r of records.values()) {
        if (r.payloadHash === payloadHash) return r;
      }
      return null;
    },
  };
  return { store, records };
}

const sampleErf: ErfRecord = {
  id: 'ERF-1029-SEAPOINT',
  erfNumber: '1029',
  propertyId: 'C01600000000102900000',
  allotmentArea: 'Sea Point',
  suburb: 'Sea Point',
  areaSqm: 620,
  zoning: 'GR4',
  address: '42 Main Road, Sea Point, Cape Town',
  status: 'active',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

describe('1. Valuation Validation & Parsing', () => {
  it('accepts omitted/undefined/empty values as optional', () => {
    assert.deepStrictEqual(validateUserSuppliedValuationZar(undefined), { ok: true });
    assert.deepStrictEqual(validateUserSuppliedValuationZar(null), { ok: true });
    assert.deepStrictEqual(validateUserSuppliedValuationZar(''), { ok: true });
    assert.deepStrictEqual(parseValuationInputText('   '), { ok: true });
  });

  it('accepts valid whole-rand integers within [1, 10_000_000_000]', () => {
    assert.deepStrictEqual(validateUserSuppliedValuationZar(MIN_USER_SUPPLIED_VALUATION_ZAR), {
      ok: true,
      value: 1,
    });
    assert.deepStrictEqual(validateUserSuppliedValuationZar(2850000), { ok: true, value: 2850000 });
    assert.deepStrictEqual(validateUserSuppliedValuationZar(MAX_USER_SUPPLIED_VALUATION_ZAR), {
      ok: true,
      value: MAX_USER_SUPPLIED_VALUATION_ZAR,
    });
    assert.deepStrictEqual(parseValuationInputText('R 2,850,000'), { ok: true, value: 2850000 });
    assert.deepStrictEqual(parseValuationInputText('2 850 000'), { ok: true, value: 2850000 });
  });

  it('rejects zero, negative, fractional, non-finite, non-numeric, and out-of-range values', () => {
    for (const bad of [0, -1, -500000, 1234.56, Number.NaN, Number.POSITIVE_INFINITY, 10_000_000_001, 'abc', {}]) {
      const res = validateUserSuppliedValuationZar(bad);
      assert.strictEqual(res.ok, false, `Expected ${String(bad)} to be rejected`);
      assert.ok(typeof res.error === 'string' && res.error.length > 0);
    }
    for (const badText of ['0', '-500', '2850000.50', 'abc', '999999999999']) {
      const res = parseValuationInputText(badText);
      assert.strictEqual(res.ok, false, `Expected text "${badText}" to be rejected`);
    }
  });
});

describe('2. Compliance Flag & Tier Comparison Copy Alignment', () => {
  it('keeps COCT_COMMERCIAL_CLEARANCE_APPROVED false and exposes honest optional-valuation copy', () => {
    assert.strictEqual(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);
    const notice = getValuationAvailabilityNotice();
    assert.ok(notice, 'valuation availability notice must be non-null when clearance is false');
    assert.match(notice, /GV2025/i);
    assert.match(notice, /buyer-supplied/i);

    const valRow = COMPARISON_ROWS.find((r) => /GV2025/i.test(r.label));
    assert.ok(valRow, 'GV2025 valuation comparison row must exist');
    assert.match(String(valRow.tier1), /optional/i);
    assert.match(String(valRow.tier2), /optional/i);

    for (const tier of Object.values(DOSSIER_TIERS)) {
      assert.doesNotMatch(tier.summary, /automated valuation roll lookup/i);
    }
  });
});

describe('3. Firestore Checkout Session Metadata & PayFast Isolation', () => {
  it('persists and loads userSuppliedValuationZar by sessionId and PayFast m_payment_id without touching custom_str5', async () => {
    const db = createMockFirestoreDb();
    const provider = new PayFastPaymentProvider({
      merchantId: '10000100',
      merchantKey: '46f0cd694581a',
      sandbox: true,
    });

    const session = await provider.createSession({
      amountZar: 175,
      reference: 'SNAP-TEST-001',
      buyerEmail: 'buyer@example.com',
      itemName: 'CapeWise Tier 1 Snapshot',
      returnUrl: 'http://localhost:3000/return',
      cancelUrl: 'http://localhost:3000/cancel',
      customStr1: '1029',
      customStr2: 'Sea Point',
      customStr3: 'TIER_1_FACTUAL',
      customStr4: 'C01600000000102900000',
    });

    // Ensure PayFast URL never introduces custom_str5
    const checkoutUrl = new URL(session.checkoutUrl);
    assert.strictEqual(checkoutUrl.searchParams.get('custom_str5'), null);
    assert.strictEqual(checkoutUrl.searchParams.get('custom_str1'), '1029');
    assert.strictEqual(checkoutUrl.searchParams.get('custom_str3'), 'TIER_1_FACTUAL');

    await saveCheckoutSessionMetadata(db, {
      sessionId: session.sessionId,
      erfNumber: '1029',
      suburb: 'Sea Point',
      profile: 'TIER_1_FACTUAL',
      userSuppliedValuationZar: 3250000,
    });

    const bySession = await loadCheckoutSessionMetadata(db, { sessionId: session.sessionId });
    assert.ok(bySession);
    assert.strictEqual(bySession.userSuppliedValuationZar, 3250000);

    const byPaymentId = await loadCheckoutSessionMetadata(db, { mPaymentId: 'SNAP-TEST-001' });
    assert.ok(byPaymentId);
    assert.strictEqual(byPaymentId.userSuppliedValuationZar, 3250000);
  });

  it('records userSuppliedValuationZar and valuationProvenance in concierge audit log', async () => {
    const db = createMockFirestoreDb();
    const gateway = new PaymentGatewayService({
      secretKey: 'test-secret-for-commercial-valuation-suite',
      db: {
        collection: (name: string) => ({
          doc: (id?: string) => {
            const docId = id || `auto-${db.store.size + 1}`;
            const base = db.collection(name).doc(docId);
            return {
              id: docId,
              get: base.get,
              set: base.set,
              update: base.set,
            };
          },
          where: () => ({
            where: () => ({
              get: async () => ({ empty: true, docs: [] }),
            }),
            get: async () => ({ empty: true, docs: [] }),
          }),
        }),
        runTransaction: async <T>(fn: (tx: unknown) => Promise<T>) =>
          fn({
            get: async (ref: { get: () => Promise<unknown> }) => ref.get(),
            set: (ref: { set: (data: Record<string, unknown>) => Promise<void> }, data: Record<string, unknown>) =>
              ref.set(data),
          }),
      },
    });

    const result = await gateway.fulfillConciergeOrder({
      erfNumber: '1029',
      suburb: 'Sea Point',
      profile: 'TIER_2_FEASIBILITY',
      buyerEmail: 'buyer@example.com',
      operatorUid: 'admin-1',
      operatorEmail: 'admin@capewise.test',
      sg26: 'C01600000000102900000',
      userSuppliedValuationZar: 4100000,
    });

    assert.strictEqual(result.success, true);
    const savedAudit = Array.from(db.store.values()).find(
      (doc) => doc.orderId === result.orderId
    );
    assert.ok(savedAudit, 'concierge audit document must be persisted');
    assert.strictEqual(savedAudit.userSuppliedValuationZar, 4100000);
    assert.strictEqual(savedAudit.valuationProvenance, 'USER_SUPPLIED');
  });
});

function createInMemoryArtifactStore() {
  const blobs = new Map<string, Uint8Array>();
  return {
    blobs,
    async uploadPdf(sealId: string, pdfBytes: Uint8Array) {
      blobs.set(sealId, pdfBytes);
      return `commercial-dossiers/${sealId}.pdf`;
    },
    async downloadPdf(sealId: string) {
      const b = blobs.get(sealId);
      return b ? Buffer.from(b) : null;
    },
  };
}

describe('4. Buyer-Supplied vs Unvalued Provenance in Sealed Dossier & Page 1 PDF', () => {
  it('marks buyer-supplied valuation explicitly in seal record, canonical payload, and Page 1 PDF (never General Valuation Roll)', async () => {
    const { store, records } = createInMemorySealStore();
    const blobStore = createInMemoryArtifactStore();
    const result = await fulfillAndStoreSealedDossier(
      {
        erfNumber: '1029',
        suburb: 'Sea Point',
        sg26Code: 'C01600000000102900000',
        profile: 'TIER_1_FACTUAL',
        buyerEmail: 'buyer@example.com',
        valuationZar: 2850000,
        valuationProvenance: 'USER_SUPPLIED',
        zoningCode: 'GR4',
        extentM2: 620,
      },
      { sealStore: store as unknown as import('../src/services/reports/ReportSealStore').ReportSealStore, blobStore }
    );

    const seal = records.get(result.sealId);
    assert.ok(seal, 'seal record must be persisted');
    assert.strictEqual(seal.valuationProvenance, 'USER_SUPPLIED');

    // Inspect rendered PDF text via layout audit hook
    let drawRecords: readonly PdfDrawRecord[] = [];
    const dossierPayload = await FeasibilityDossierService.generateDossier(
      { ...sampleErf, lastValuation: 2850000 },
      {
        profile: 'TIER_1_FACTUAL',
        valuationProvenance: 'USER_SUPPLIED',
        fixedTimestamp: '2026-12-28T12:00:00.000Z',
      }
    );
    assert.strictEqual(dossierPayload.municipalRates.valuationProvenance, 'USER_SUPPLIED');
    assert.strictEqual(dossierPayload.municipalRates.valuationZar, 2850000);
    assert.ok((dossierPayload.municipalRates.promulgatedModel.monthlyRatesZar ?? 0) > 0);
    assert.ok((dossierPayload.municipalRates.interimUniformModel.monthlyRatesZar ?? 0) > 0);

    await buildDossierPdfFromPayload(dossierPayload, {
      onLayoutAudit: (recs) => {
        drawRecords = recs;
      },
    });

    const page1Text = drawRecords
      .filter((r) => r.pageIndex === 0 && r.text)
      .map((r) => r.text)
      .join('\n');

    assert.match(page1Text, /BUYER-SUPPLIED VALUATION \(UNVERIFIED\)/i);
    assert.match(page1Text, /not retrieved from an official City of Cape Town General Valuation Roll feed/i);
    assert.doesNotMatch(page1Text, /GENERAL VALUATION ROLL:/i);
  });

  it('marks unvalued dossier as UNVALUED and renders honest unassessed copy on Page 1', async () => {
    const { store, records } = createInMemorySealStore();
    const blobStore = createInMemoryArtifactStore();
    const result = await fulfillAndStoreSealedDossier(
      {
        erfNumber: '1029',
        suburb: 'Sea Point',
        sg26Code: 'C01600000000102900000',
        profile: 'TIER_1_FACTUAL',
        buyerEmail: 'buyer@example.com',
        zoningCode: 'GR4',
        extentM2: 620,
      },
      { sealStore: store as unknown as import('../src/services/reports/ReportSealStore').ReportSealStore, blobStore }
    );

    const seal = records.get(result.sealId);
    assert.ok(seal);
    assert.strictEqual(seal.valuationProvenance, 'UNVALUED');

    let drawRecords: readonly PdfDrawRecord[] = [];
    const dossierPayload = await FeasibilityDossierService.generateDossier(
      { ...sampleErf, lastValuation: undefined },
      {
        profile: 'TIER_1_FACTUAL',
        fixedTimestamp: '2026-12-28T12:00:00.000Z',
      }
    );
    await buildDossierPdfFromPayload(dossierPayload, {
      onLayoutAudit: (recs) => {
        drawRecords = recs;
      },
    });

    const page1Text = drawRecords
      .filter((r) => r.pageIndex === 0 && r.text)
      .map((r) => r.text)
      .join('\n');

    assert.match(page1Text, /Not supplied \/ Not assessed via automated roll lookup/i);
    assert.doesNotMatch(page1Text, /GENERAL VALUATION ROLL:/i);
  });
});

describe('5. Real Tier 2 Server-Side Checks & Page 2 Provisional/Unavailable Indicators', () => {
  it('computes real OpportunityScoringService sub-scores (not static 75/80/70/85) and flags unverified spatial layers', async () => {
    const dossier = await FeasibilityDossierService.generateDossier(sampleErf, {
      profile: 'TIER_2_FEASIBILITY',
      fixedTimestamp: '2026-12-28T12:00:00.000Z',
    });

    assert.ok(dossier.opportunityScoring, 'opportunityScoring must be computed when zoning is resolved');
    const s = dossier.opportunityScoring!;
    const isOldHardcodedStatic =
      s.score === 75 &&
      s.zoningCapacityScore === 80 &&
      s.accessibilityScore === 70 &&
      s.climateResilienceScore === 85;
    assert.strictEqual(isOldHardcodedStatic, false, 'Tier 2 must not return legacy static 75/80/70/85 scores');
    assert.strictEqual(s.isProvisional, true, 'default site assumptions must be flagged provisional');

    assert.ok(dossier.departures);
    assert.strictEqual(dossier.departures!.spatialLayersUnverified, true);
    assert.strictEqual(dossier.departures!.screeningStatus, 'PROVISIONAL_BASELINE');

    // Render PDF and verify Page 2 provisional indicators & zero layout overflow
    let drawRecords: readonly PdfDrawRecord[] = [];
    await buildDossierPdfFromPayload(dossier, {
      onLayoutAudit: (recs) => {
        drawRecords = recs;
      },
    });

    const page2Records = drawRecords.filter((r) => r.pageIndex === 1);
    assert.ok(page2Records.length > 0, 'Tier 2 must render Page 2');
    const page2Text = page2Records
      .filter((r) => r.text)
      .map((r) => r.text)
      .join('\n');

    assert.match(page2Text, /PROVISIONAL/i);
    assert.match(page2Text, /SPATIAL BLOCKER LAYERS UNVERIFIED/i);

    for (const r of page2Records) {
      if (r.y > DEFAULT_RESERVED_FOOTER_HEIGHT - 10) {
        assert.ok(
          r.x + (r.width ?? 0) <= A4_PAGE_WIDTH - DEFAULT_MARGIN_X + 2,
          `Page 2 text overflows right margin: "${r.text}"`
        );
      }
    }
  });

  it('caps Tier 2 opportunity score <= 25 when StatutoryHardBlockerService detects a hard blocker', async () => {
    const dossier = await FeasibilityDossierService.generateDossier(sampleErf, {
      profile: 'TIER_2_FEASIBILITY',
      fixedTimestamp: '2026-12-28T12:00:00.000Z',
      spatialContext: {
        isFloodLineHazard: true,
        isHeritageProtected: false,
      },
    });

    assert.ok(dossier.opportunityScoring);
    assert.ok(
      dossier.opportunityScoring!.score <= 25,
      `Hard blocker must cap overall score <= 25 (got ${dossier.opportunityScoring!.score})`
    );
    assert.strictEqual(dossier.departures?.blockerVerdict, 'PROVISIONAL_SCENARIO_CAP');
    assert.strictEqual(dossier.departures?.spatialLayersUnverified, false);
    assert.strictEqual(dossier.departures?.hardBlockersDetected, true);
  });

  it('detects real Section 42 departures when proposedEnvelope exceeds statutory limits', async () => {
    const dossier = await FeasibilityDossierService.generateDossier(
      { ...sampleErf, zoning: 'SR1', areaSqm: 540 },
      {
        profile: 'TIER_2_FEASIBILITY',
        fixedTimestamp: '2026-12-28T12:00:00.000Z',
        proposedEnvelope: {
          proposedCoveragePct: 90,
          proposedHeightM: 18,
          proposedFloorFactor: 2.5,
        },
      }
    );

    assert.ok(dossier.departures);
    assert.ok(dossier.departures!.requiredDeparturesCount > 0, 'exceeding SR1 limits must trigger departures');
    assert.strictEqual(dossier.departures!.hasDepartures, true);
    assert.strictEqual(dossier.departures!.screeningStatus, 'EVALUATED');
  });

  it('fails closed when zoning is unavailable and renders explicit unavailable notices on Page 2', async () => {
    const unzonedErf: ErfRecord = {
      ...sampleErf,
      zoning: undefined,
    };

    const dossier = await FeasibilityDossierService.generateDossier(unzonedErf, {
      profile: 'TIER_2_FEASIBILITY',
      fixedTimestamp: '2026-12-28T12:00:00.000Z',
    });

    assert.strictEqual(dossier.statutoryEnvelope, undefined);
    assert.strictEqual(dossier.opportunityScoring, undefined);
    assert.strictEqual(dossier.departures?.screeningStatus, 'ZONING_UNAVAILABLE');

    let drawRecords: readonly PdfDrawRecord[] = [];
    await buildDossierPdfFromPayload(dossier, {
      onLayoutAudit: (recs) => {
        drawRecords = recs;
      },
    });

    const page2Records = drawRecords.filter((r) => r.pageIndex === 1);
    assert.ok(page2Records.length > 0, 'Tier 2 must still render Page 2 when zoning is unavailable');
    const page2Text = page2Records
      .filter((r) => r.text)
      .map((r) => r.text)
      .join('\n');

    assert.match(page2Text, /UNAVAILABLE/i);
    assert.match(page2Text, /OPPORTUNITY SCORING UNAVAILABLE/i);
  });
});
