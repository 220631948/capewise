/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ExportPaywallGuardrails.unit.test.ts
 * PURPOSE:
 *   Contract and regression tests verifying all eight authenticated export
 *   surfaces enforce entitlement gating, lazy-load ExportUpsellModal and
 *   CommercialSnapshotCheckoutModal, and support watermarked PDF previews.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildStatutorySummaryPdf } from '@/services/dossierPdfService';
import { composePlanningDossierPdf } from '@/services/cartographicPrintService';

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

describe('Unified export paywall guardrails across all 8 authenticated pages', () => {
  it('ParcelDetailPage gates Feasibility Dossier download through useDossierEntitlement and lazy modals', () => {
    const src = readRepoFile('src/pages/app/ParcelDetailPage.tsx');

    assert.ok(
      src.includes('useDossierEntitlement('),
      'ParcelDetailPage must query useDossierEntitlement'
    );
    assert.ok(
      src.includes('if (!isDossierEntitled)') && src.includes('setIsDossierUpsellOpen(true)'),
      'ParcelDetailPage must block unentitled unwatermarked downloads and open ExportUpsellModal'
    );
    assert.ok(
      src.includes("advisoryWatermark: isWatermarkedPreview"),
      'ParcelDetailPage must pass advisoryWatermark for free previews'
    );
    assert.doesNotMatch(
      src,
      /^\s*import\s+(?!type\b)[\s\S]*?from\s+['"][^'"]*CommercialSnapshotCheckoutModal['"]/m,
      'ParcelDetailPage must lazy-load CommercialSnapshotCheckoutModal'
    );
    assert.doesNotMatch(
      src,
      /^\s*import\s+(?!type\b)[\s\S]*?from\s+['"][^'"]*ExportUpsellModal['"]/m,
      'ParcelDetailPage must lazy-load ExportUpsellModal'
    );
  });

  it('ValuationAppealsPage catches EntitlementApiError and opens lazy ExportUpsellModal + Objection Pack checkout', () => {
    const src = readRepoFile('src/pages/app/ValuationAppealsPage.tsx');

    assert.ok(
      src.includes('if (isEntitlementApiError(err))'),
      'ValuationAppealsPage must catch structured 402/403 EntitlementApiError'
    );
    assert.ok(
      src.includes('Purchase Objection Pack'),
      'ValuationAppealsPage must offer Objection Pack checkout action in ExportUpsellModal'
    );
    assert.ok(
      src.includes('CommercialSnapshotCheckoutModal'),
      'ValuationAppealsPage must mount lazy CommercialSnapshotCheckoutModal'
    );
    assert.doesNotMatch(
      src,
      /^\s*import\s+(?!type\b)[\s\S]*?from\s+['"][^'"]*ExportUpsellModal['"]/m,
      'ValuationAppealsPage must lazy-load ExportUpsellModal'
    );
  });

  it('ComparePage, DealsPage, and ImportPage wire useMonetizedExport with free-tier row caps and lazy ExportUpsellModal', () => {
    const tabularPages = [
      { path: 'src/pages/app/ComparePage.tsx', featureKey: 'compare-export' },
      { path: 'src/pages/app/DealsPage.tsx', featureKey: 'deals-export' },
      { path: 'src/pages/app/ImportPage.tsx', featureKey: 'import-export' },
    ];

    for (const page of tabularPages) {
      const src = readRepoFile(page.path);
      assert.ok(
        src.includes('useMonetizedExport(') && src.includes(page.featureKey),
        `${page.path} must call useMonetizedExport with featureKey '${page.featureKey}'`
      );
      assert.ok(
        src.includes('runTabularExport('),
        `${page.path} must guard tabular exports through runTabularExport`
      );
      assert.ok(
        src.includes('freeRowCap:'),
        `${page.path} must configure freeRowCap`
      );
      assert.ok(
        src.includes('<ExportUpsellModal'),
        `${page.path} must mount ExportUpsellModal`
      );
      assert.doesNotMatch(
        src,
        /^\s*import\s+(?!type\b)[\s\S]*?from\s+['"][^'"]*ExportUpsellModal['"]/m,
        `${page.path} must lazy-load ExportUpsellModal`
      );
    }
  });

  it('HeritagePage, PlanningPage, and RezoningWizard wire useMonetizedExport with watermarked PDF previews and lazy ExportUpsellModal', () => {
    const pdfPages = [
      { path: 'src/pages/app/HeritagePage.tsx', featureKey: 'heritage-pdf' },
      { path: 'src/pages/app/PlanningPage.tsx', featureKey: 'planning-pdf' },
      { path: 'src/pages/planning/RezoningWizard.tsx', featureKey: 'rezoning-pdf' },
    ];

    for (const page of pdfPages) {
      const src = readRepoFile(page.path);
      assert.ok(
        src.includes('useMonetizedExport(') && src.includes(page.featureKey),
        `${page.path} must call useMonetizedExport with featureKey '${page.featureKey}'`
      );
      assert.ok(
        src.includes('advisoryWatermark:'),
        `${page.path} must pass advisoryWatermark on free-tier previews`
      );
      assert.ok(
        src.includes('<ExportUpsellModal'),
        `${page.path} must mount ExportUpsellModal`
      );
      assert.doesNotMatch(
        src,
        /^\s*import\s+(?!type\b)[\s\S]*?from\s+['"][^'"]*ExportUpsellModal['"]/m,
        `${page.path} must lazy-load ExportUpsellModal`
      );
    }
  });

  it('buildStatutorySummaryPdf and composePlanningDossierPdf generate valid watermarked preview PDFs', async () => {
    const summaryBytes = await buildStatutorySummaryPdf({
      dossierType: 'heritage',
      title: 'Heritage Overlay Screening',
      erfNumber: '1423',
      parcelId: 'wcgp-1423',
      suburb: 'Bo-Kaap',
      projectId: null,
      dossierId: null,
      version: 1,
      coordinates: [18.414, -33.921],
      provenance: {
        parcelSource: 'live-cadastre',
        heritageSource: 'cct-hpoz-static-seed',
        datasetId: 'hpoz-v1',
        retrievedAt: '2026-12-28T00:00:00.000Z',
      },
      sections: [
        {
          heading: 'Summary',
          rows: [{ label: 'Verdict', value: 'INSIDE_MAPPED_HPOZ' }],
        },
      ],
      disclaimer: 'Advisory only.',
      advisoryWatermark: 'ADVISORY PREVIEW - FREE TIER',
    });

    assert.ok(summaryBytes.byteLength > 500, 'Watermarked statutory summary PDF must be non-empty');
    assert.equal(new TextDecoder().decode(summaryBytes.slice(0, 5)), '%PDF-');

    const planningResult = await composePlanningDossierPdf({
      report: {
        id: 'rep-1',
        title: 'Sea Point Advisory Planning Dossier',
        reportType: 'parcel_pre_feasibility',
        targetGeography: 'Sea Point',
        generatedByUserId: 'user-test',
        tenantId: 'tenant-test',
        createdAt: '2026-12-28T00:00:00.000Z',
        executiveSummary: 'Indicative planning summary.',
        keyIndicators: [],
        spatialFindings: ['Consistent with urban inner core density targets.'],
        statutoryRuleSummary: 'DMS GR4 baseline parameters.',
        mitigationMatrix: [],
        evidenceCitations: [],
        status: 'ready',
      },
      parcelErf: '2045',
      parcelSuburb: 'Sea Point',
      parcelZoning: 'GR4',
      center: [18.389, -33.917],
      advisoryWatermark: 'ADVISORY PREVIEW - FREE TIER',
    });

    assert.ok(planningResult.bytes.byteLength > 500, 'Watermarked planning dossier PDF must be non-empty');
    assert.equal(new TextDecoder().decode(planningResult.bytes.slice(0, 5)), '%PDF-');
  });
});
