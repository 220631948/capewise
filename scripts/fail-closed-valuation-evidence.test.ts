/**
 * ============================================================
 * FILE: scripts/fail-closed-valuation-evidence.test.ts
 * PURPOSE:
 *   End-to-end verification suite for the Fail-Closed Valuation &
 *   MPRA Section 49 Appeal Evidence Architecture (all 8 acceptance criteria).
 *
 * RESPONSIBILITIES:
 *   - AC1: Reject missing or placeholder objector particulars with HTTP 400 and no PDF
 *   - AC2: Reject OVERSTATED_MARKET_VALUE with empty selectedComparables (HTTP 400, no fallback sales)
 *   - AC3: Return null previousRoll / percentageChange without GV2022 (never / 1.41 or forced CRITICAL)
 *   - AC4: Preserve alphanumeric erf 1042-RE across service and PDF route with zero NaN
 *   - AC5: Anchor filterAndRankComparables to 2025-07-01 (zero forward-date compounding bias) and
 *          compute dynamic confidence sub-scores in calculatePropertyValuation
 *   - AC6: ValuationExplainPanel with empty comparableSales falls back to Municipal Roll with zero demo sales
 *   - AC7: FutureValuationMLPanel plots only verified GV2018/GV2022/GV2025 rolls (never 2021/2023)
 *          and uses transparent heuristic scenario labels
 *
 * ARCHITECTURE ROLE:
 *   Regression gate ensuring zero fabricated comparables, zero placeholder objector PDFs,
 *   and zero synthetic historical roll values across backend and frontend valuation modules.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, express, react, react-dom/server
 *   - valuationAppealPacket.ts, valuationAppealService.ts, valuationService.ts
 *   - ValuationExplainPanel.tsx, FutureValuationMLPanel.tsx
 * ============================================================
 */

import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { Server } from 'node:http';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createValuationAppealPacketHandler } from '../src/server/routes/valuationAppealPacket.ts';
import { sanitizeAgentText } from '../src/server/text/sanitizeAgentText.ts';
import { ValuationAppealService } from '../src/services/valuationAppealService.ts';
import {
  filterAndRankComparables,
  calculatePropertyValuation,
  GV2025_VALUATION_BASE_DATE,
} from '../src/services/valuationService.ts';
import { ValuationExplainPanel } from '../src/components/valuation/ValuationExplainPanel.tsx';
import { FutureValuationMLPanel } from '../src/components/property/FutureValuationMLPanel.tsx';
import type { ComparableSale } from '../src/types/valuation.ts';

const realFetch = globalThis.fetch;
let server: Server | undefined;
let baseUrl = '';

async function ensureServer(): Promise<string> {
  if (server && baseUrl) return baseUrl;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).auth = {
      identity: {
        uid: 'verify-user',
        tenantId: 'verify-tenant',
        role: 'standard_user',
        isSuperAdmin: false,
      },
    };
    next();
  });
  app.post(
    '/api/valuation/appeal/generate-packet',
    createValuationAppealPacketHandler({
      getDb: () => undefined,
      sanitizeAgentText,
      clampInt: (v, def, min, max) => {
        const n = v === undefined ? def : Number(v);
        if (!Number.isFinite(n)) return def;
        return Math.min(max, Math.max(min, Math.floor(n)));
      },
      planningError: (res, err) => {
        res.status(err?.status || 500).json({
          success: false,
          error: err?.message || 'Planning request failed',
          code: err?.code || 'PLANNING_ERROR',
        });
      },
    })
  );
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No ephemeral port');
  baseUrl = `http://127.0.0.1:${address.port}`;
  return baseUrl;
}

after(() => {
  server?.close();
});

const VALID_OBJECTOR = {
  fullName: 'Naledi Jacobs',
  idOrRegistrationNumber: '2019/412890/07',
  role: 'AUTHORIZED_REPRESENTATIVE',
  contactPhone: '+27 21 555 0144',
  emailAddress: 'naledi@atlanticval.co.za',
  postalAddress: 'PO Box 4512, Cape Town, 8000',
  representativeCapacity: 'Director',
};

const VALID_COMPARABLE = {
  id: 'deed-claremont-1',
  erfNumber: '1045',
  address: '12 Protea Road, Claremont',
  suburb: 'Claremont',
  saleDate: '2025-04-10',
  salePriceZar: 3850000,
  extentM2: 710,
  ratePerM2Zar: 5423,
  distanceMeters: 310,
  varianceFromSubjectPercent: -12.5,
  selected: true,
  source: 'DEEDS_OFFICE',
  deedReference: 'T22190/2025',
};

describe('Fail-Closed Valuation & MPRA Appeal Evidence Architecture', () => {
  it('AC1: POST /api/valuation/appeal/generate-packet returns HTTP 400 and no PDF for missing or placeholder objector', async () => {
    const url = await ensureServer();

    const placeholderCases = [
      undefined,
      {
        fullName: 'Registered Property Owner',
        idOrRegistrationNumber: '8501015024088',
        role: 'OWNER',
        contactPhone: '+27 (0)21 400 1111',
        emailAddress: 'rates-appeals@capewise.co.za',
        postalAddress: '10 Main Road, Claremont',
      },
      {
        fullName: 'Naledi Jacobs',
        idOrRegistrationNumber: '8501015024088',
        role: 'OWNER',
        contactPhone: '+27 21 555 0144',
        emailAddress: 'rates-appeals@capewise.co.za',
        postalAddress: '10 Main Road, Claremont',
      },
    ];

    for (const objector of placeholderCases) {
      const res = await realFetch(`${url}/api/valuation/appeal/generate-packet`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          erfNumber: '1042',
          suburb: 'Claremont',
          rollValuationZar: 4850000,
          proposedValuationZar: 3950000,
          objector,
          selectedGrounds: ['OVERSTATED_MARKET_VALUE'],
          selectedComparables: [VALID_COMPARABLE],
        }),
      });
      assert.equal(res.status, 400);
      const body: any = await res.json();
      assert.equal(body.code, 'INVALID_OBJECTOR_DETAILS');
      assert.equal(body.pdfBase64, undefined);
    }
  });

  it('AC2: OVERSTATED_MARKET_VALUE with empty selectedComparables returns HTTP 400 instead of inserting fallback sales', async () => {
    const url = await ensureServer();
    const res = await realFetch(`${url}/api/valuation/appeal/generate-packet`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        erfNumber: '1042',
        suburb: 'Claremont',
        rollValuationZar: 4850000,
        proposedValuationZar: 3950000,
        objector: VALID_OBJECTOR,
        selectedGrounds: ['OVERSTATED_MARKET_VALUE'],
        selectedComparables: [],
      }),
    });
    assert.equal(res.status, 400);
    const body: any = await res.json();
    assert.equal(body.code, 'COMPARABLES_REQUIRED');
    assert.equal(body.pdfBase64, undefined);
  });

  it('AC3: analyzeParcelValuationAnomaly without historicValuations.GV2022 returns null prior roll variance and non-CRITICAL severity', () => {
    const analysis = ValuationAppealService.analyzeParcelValuationAnomaly({
      erfNumber: '1042',
      suburb: 'Claremont',
      zoning: 'SR1',
      areaSqm: 750,
      currentValuationZar: 4850000,
    });

    assert.equal(analysis.previousRoll, null);
    assert.equal(analysis.varianceZar, null);
    assert.equal(analysis.percentageChange, null);
    assert.equal(analysis.relativeAnomalyDelta, null);
    assert.notEqual(analysis.anomalySeverity, 'CRITICAL');
    assert.equal(analysis.comparableEvidence.length, 0);
  });

  it('AC4: alphanumeric erf 1042-RE produces zero NaN across ValuationAppealService and generate-packet route', async () => {
    const analysis = ValuationAppealService.analyzeParcelValuationAnomaly(
      {
        erfNumber: '1042-RE',
        suburb: 'Claremont',
        zoning: 'SR1',
        areaSqm: 750,
        currentValuationZar: 4850000,
        historicValuations: { GV2022: 3400000 },
      },
      3400000,
      3950000,
      undefined,
      [VALID_COMPARABLE as any]
    );

    const serializedAnalysis = JSON.stringify(analysis);
    assert.equal(analysis.erfNumber, '1042-RE');
    assert.ok(!serializedAnalysis.includes('NaN'), 'Analysis must contain zero NaN strings');

    const url = await ensureServer();
    const res = await realFetch(`${url}/api/valuation/appeal/generate-packet`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        erfNumber: '1042-RE',
        suburb: 'Claremont',
        rollValuationZar: 4850000,
        proposedValuationZar: 3950000,
        previousRollValuationZar: 3400000,
        objector: VALID_OBJECTOR,
        selectedGrounds: ['OVERSTATED_MARKET_VALUE'],
        selectedComparables: [VALID_COMPARABLE],
      }),
    });
    assert.equal(res.status, 200);
    const body: any = await res.json();
    assert.equal(body.summary.erfNumber, '1042-RE');
    assert.ok(!JSON.stringify({ ...body, pdfBase64: undefined }).includes('NaN'));
  });

  it('AC5: filterAndRankComparables anchors to 2025-07-01 with zero forward-date compounding bias and dynamic confidence breakdown', () => {
    assert.equal(GV2025_VALUATION_BASE_DATE, '2025-07-01');

    const subjectCoords: [number, number] = [18.465, -33.98];

    const saleAtBaseDate: ComparableSale = {
      id: 'sale-base',
      address: '14 Protea Rd',
      price: 4200000,
      date: '2025-07-01',
      distanceMeter: 120,
      areaSqm: 700,
      zoning: 'SR1',
      coordinates: [18.466, -33.9805],
    };

    const saleThreeMonthsPrior: ComparableSale = {
      id: 'sale-prior',
      address: '16 Protea Rd',
      price: 4130000,
      date: '2025-04-01',
      distanceMeter: 220,
      areaSqm: 700,
      zoning: 'SR1',
      coordinates: [18.467, -33.981],
    };

    const staleDistantDissimilarSale: ComparableSale = {
      id: 'sale-far-old',
      address: '99 Distant Rd',
      price: 5100000,
      date: '2023-01-01',
      distanceMeter: 2400,
      areaSqm: 1400,
      zoning: 'GB1',
      coordinates: [18.485, -33.995],
    };

    // Anchored to 2025-07-01, sale on 2025-07-01 has 0 months elapsed => zero forward-date compounding drift even in Dec 2026
    const ranked = filterAndRankComparables(
      subjectCoords,
      700,
      'SR1',
      4200000,
      [saleAtBaseDate],
      { valuationBaseDate: '2025-07-01', maxRecencyMonths: 18, radiusMeters: 1000 }
    );
    assert.equal(ranked.filteredCount, 1);
    assert.equal(ranked.medianPricePerSqm, 6000);
    assert.equal(
      ranked.timeAdjustedPricePerSqm,
      6000,
      'Sale on 2025-07-01 must have zero compounding drift when anchored to GV2025 base date'
    );

    // Dynamic confidence breakdown should differentiate tight/recent/similar vs distant/older/dissimilar comps
    const strongResult = calculatePropertyValuation(
      700,
      'SR1',
      'City of Cape Town',
      [saleAtBaseDate, saleThreeMonthsPrior],
      4200000,
      undefined,
      '2025-07-01'
    );
    const weakResult = calculatePropertyValuation(
      700,
      'SR1',
      'City of Cape Town',
      [staleDistantDissimilarSale],
      4200000,
      undefined,
      '2025-07-01'
    );

    assert.ok(strongResult.confidenceBreakdown, 'strongResult must include confidenceBreakdown');
    assert.ok(weakResult.confidenceBreakdown, 'weakResult must include confidenceBreakdown');
    assert.ok(
      strongResult.confidenceBreakdown.recency > weakResult.confidenceBreakdown.recency,
      'Recency score must reflect actual sale age relative to 2025-07-01 base date'
    );
    assert.ok(
      strongResult.confidenceBreakdown.distance > weakResult.confidenceBreakdown.distance,
      'Distance score must reflect actual proximity'
    );
    assert.ok(
      strongResult.confidenceBreakdown.similarity > weakResult.confidenceBreakdown.similarity,
      'Similarity score must reflect zoning & extent similarity'
    );
  });

  it('AC6: ValuationExplainPanel with empty comparableSales falls back to Municipal Valuation Roll with zero demo sales', () => {
    const html = renderToStaticMarkup(
      React.createElement(ValuationExplainPanel, {
        parcel: {
          erfNumber: '1042',
          allotmentArea: 'Claremont',
          zoning: 'SR1',
          areaSqm: 700,
          lastValuation: 4200000,
        },
        comparableSales: [],
      })
    );

    assert.ok(
      html.includes('Municipal Valuation Roll') || html.includes('Municipal Roll'),
      'Must display Municipal Valuation Roll fallback'
    );
    assert.ok(!html.includes('42 High Level Rd'), 'Must not inject demo comparable sales');
    assert.ok(!html.includes('18 Beach Rd'), 'Must not inject demo comparable sales');
    assert.ok(!html.includes('105 Regent Rd'), 'Must not inject demo comparable sales');
  });

  it('AC7: FutureValuationMLPanel plots only verified GV2018/GV2022/GV2025 rolls and uses heuristic scenario labels', () => {
    const htmlWithOnlyGV2025 = renderToStaticMarkup(
      React.createElement(FutureValuationMLPanel, {
        currentValuation: 4200000,
        suburb: 'Claremont',
        zoning: 'SR1 - Single Residential',
        areaSqm: 700,
      })
    );

    assert.ok(!htmlWithOnlyGV2025.includes('2021 Roll'), 'Must never fabricate 2021 Roll');
    assert.ok(!htmlWithOnlyGV2025.includes('2023 Roll'), 'Must never fabricate 2023 Roll');
    assert.ok(!htmlWithOnlyGV2025.includes('<th scope="row">2018</th>'), 'Must not fabricate 2018 roll when absent');
    assert.ok(!htmlWithOnlyGV2025.includes('<th scope="row">2022</th>'), 'Must not fabricate 2022 roll when absent');
    assert.ok(htmlWithOnlyGV2025.includes('<th scope="row">2025</th>'), 'Must include verified GV2025 roll');
    assert.ok(
      !htmlWithOnlyGV2025.includes('Machine Learning Future Valuation Engine'),
      'Must not use misleading ML engine title'
    );
    assert.ok(
      !htmlWithOnlyGV2025.includes('85% Confidence Interval'),
      'Must not claim fabricated 85% Confidence Interval'
    );
    assert.ok(
      htmlWithOnlyGV2025.includes('Heuristic Scenario'),
      'Must display transparent heuristic scenario labeling'
    );

    const htmlWithVerifiedRolls = renderToStaticMarkup(
      React.createElement(FutureValuationMLPanel, {
        currentValuation: 4200000,
        historicValuations: { GV2018: 2900000, GV2022: 3600000 },
        suburb: 'Claremont',
        zoning: 'SR1 - Single Residential',
        areaSqm: 700,
      })
    );
    assert.ok(htmlWithVerifiedRolls.includes('<th scope="row">2018</th>'), 'Must plot verified GV2018');
    assert.ok(htmlWithVerifiedRolls.includes('<th scope="row">2022</th>'), 'Must plot verified GV2022');
    assert.ok(htmlWithVerifiedRolls.includes('<th scope="row">2025</th>'), 'Must plot verified GV2025');
    assert.ok(!htmlWithVerifiedRolls.includes('2021 Roll'), 'Must never plot 2021 Roll');
    assert.ok(!htmlWithVerifiedRolls.includes('2023 Roll'), 'Must never plot 2023 Roll');
  });
});
