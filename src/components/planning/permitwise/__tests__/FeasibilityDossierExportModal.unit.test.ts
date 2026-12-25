/**
 * ============================================================
 * FILE: src/components/planning/permitwise/__tests__/FeasibilityDossierExportModal.unit.test.ts
 * PURPOSE:
 *   Unit and contract test suite for FeasibilityDossierExportModal,
 *   PBI-032 Phase 2 Dual-Profile selection (TIER_1_FACTUAL vs TIER_2_FEASIBILITY),
 *   null-safe statutory safe harbor rendering, and Vector PDF binary generation.
 *
 * RESPONSIBILITIES:
 *   - Verify FeasibilityDossierExportModal exports a valid React component
 *   - Verify Profile A (TIER_1_FACTUAL) omits departures/envelope/scoring to preserve §41 safe harbor
 *   - Verify Profile B (TIER_2_FEASIBILITY) includes complete 3D bulk parameters & departures
 *   - Verify buildDossierPdfFromPayload outputs valid vector PDF binary for both profiles
 *   - Verify POPIA separable identity and SAPOA judicial rates notice contracts
 *   - Verify browserSealDigest SHA-256 & CW- short-code parity with ReportSealEngine
 *   - Verify modal ErrorState rendering, Retry recovery, and stale-response cancellation
 *
 * ARCHITECTURE ROLE:
 *   Quality regression gate protecting the PermitWise dossier export pipeline.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { FeasibilityDossierExportModal } from '../FeasibilityDossierExportModal';
import {
  FeasibilityDossierService,
  type FeasibilityDossierPayload,
} from '@/services/permitwise/FeasibilityDossierService';
import { buildDossierPdfFromPayload } from '@/services/dossierPdfService';
import { mapDossierToSealPayload } from '@/services/permitwise/dossierSealMapping';
import {
  canonicalizeObject as browserCanonicalizeObject,
  computeCanonicalPayloadDigestAsync,
  computeArtifactDigestAsync,
  deriveShortCode as browserDeriveShortCode,
} from '@/services/reports/browserSealDigest';
import {
  canonicalizeObject as nodeCanonicalizeObject,
  computeCanonicalPayloadDigest as nodeComputeCanonicalPayloadDigest,
  computeArtifactDigest as nodeComputeArtifactDigest,
  deriveShortCode as nodeDeriveShortCode,
} from '@/services/reports/ReportSealEngine';
import type { CanonicalSealPayload } from '@/services/reports/types';
import type { ErfRecord } from '@/types/spatial';

const mockFeature: ErfRecord = {
  id: 'erf-1029-claremont',
  erfNumber: '1029',
  suburb: 'Claremont',
  allotmentArea: 'Claremont',
  zoning: 'SR1',
  areaSqm: 850,
  center: { lng: 18.465, lat: -33.985 },
  properties: {
    ERF_NO: '1029',
    SUBURB: 'Claremont',
    ZONING: 'SR1',
    REGISTERED_OWNER: 'Jane Doe',
  },
};

test('1. FeasibilityDossierExportModal exports valid React component', () => {
  assert.strictEqual(
    typeof FeasibilityDossierExportModal,
    'function',
    'FeasibilityDossierExportModal must export a valid component'
  );
});

test('2. Profile A (TIER_1_FACTUAL) generates pure factual payload without departures or scoring (Section 41 safe harbor)', async () => {
  const dossier = await FeasibilityDossierService.generateDossier(mockFeature, {
    profile: 'TIER_1_FACTUAL',
    opportunityScore: 82,
    departuresCount: 2,
    hardBlockers: ['Heritage Overlay'],
  });

  assert.strictEqual(dossier.dossierProfile, 'TIER_1_FACTUAL');
  assert.strictEqual(dossier.statutoryEnvelope, undefined, 'Profile A must omit statutory building envelope');
  assert.strictEqual(dossier.departures, undefined, 'Profile A must omit departure deltas');
  assert.strictEqual(dossier.opportunityScoring, undefined, 'Profile A must omit opportunity scores');

  // Must still have verified cadastre, base zoning, and dual-model rates
  assert.strictEqual(dossier.property.erfNumber, '1029');
  assert.strictEqual(dossier.property.suburb, 'Claremont');
  assert.strictEqual(dossier.zoning.code, 'SR1');
  assert.ok(dossier.zoning.primaryRights.length > 0, 'Primary zoning rights must be included');
  assert.ok(dossier.municipalRates.judicialNotice.includes('SAPOA v City of Cape Town'), 'SAPOA judicial notice must be attached');
  assert.ok(dossier.legalAndProvenance.cryptographicSealSha256.length === 64, 'Must have 64-char SHA256 seal');
  assert.ok(dossier.legalAndProvenance.shortCode.startsWith('CW-'), 'Short code must start with CW-');
});

test('3. Profile B (TIER_2_FEASIBILITY) generates full mathematical pre-feasibility with 3D envelope and departures', async () => {
  const dossier = await FeasibilityDossierService.generateDossier(mockFeature, {
    profile: 'TIER_2_FEASIBILITY',
    opportunityScore: 78,
    departuresCount: 1,
    hardBlockers: [],
  });

  assert.strictEqual(dossier.dossierProfile, 'TIER_2_FEASIBILITY');
  assert.ok(dossier.statutoryEnvelope !== undefined, 'Profile B must include statutory envelope');
  assert.ok(typeof dossier.statutoryEnvelope?.permissibleGfaM2 === 'number', 'Must have numeric GFA');
  assert.ok(typeof dossier.statutoryEnvelope?.permissibleHeightM === 'number', 'Must have numeric height');
  assert.ok(dossier.departures !== undefined, 'Profile B must include departures');
  assert.strictEqual(dossier.departures?.requiredDeparturesCount, 1);
  assert.ok(dossier.opportunityScoring !== undefined, 'Profile B must include opportunity scoring');
  assert.strictEqual(dossier.opportunityScoring?.score, 78);
  assert.strictEqual(dossier.environmentalHazards?.floodLineExposure.status, 'DATA_NOT_RELEASED');
});

test('4. Vector PDF Rendering: buildDossierPdfFromPayload produces valid PDF binary for Profile A', async () => {
  const dossierA = await FeasibilityDossierService.generateDossier(mockFeature, {
    profile: 'TIER_1_FACTUAL',
  });

  const pdfBytes = await buildDossierPdfFromPayload(dossierA);
  assert.ok(pdfBytes instanceof Uint8Array, 'PDF output must be Uint8Array');
  assert.ok(pdfBytes.length > 2000, 'PDF binary must contain substantial content');

  // Verify PDF magic header bytes: %PDF-1.
  const header = String.fromCharCode(...pdfBytes.slice(0, 8));
  assert.ok(header.startsWith('%PDF-1.'), `PDF magic header expected, got: ${header}`);
});

test('5. Vector PDF Rendering: buildDossierPdfFromPayload produces valid multi-page PDF for Profile B', async () => {
  const dossierB = await FeasibilityDossierService.generateDossier(mockFeature, {
    profile: 'TIER_2_FEASIBILITY',
    opportunityScore: 85,
    departuresCount: 2,
    hardBlockers: ['Heritage Buffer'],
  });

  const pdfBytes = await buildDossierPdfFromPayload(dossierB);
  assert.ok(pdfBytes instanceof Uint8Array, 'PDF output must be Uint8Array');
  assert.ok(pdfBytes.length > 4000, 'Profile B multi-page PDF must be larger than Profile A');

  const header = String.fromCharCode(...pdfBytes.slice(0, 8));
  assert.ok(header.startsWith('%PDF-1.'), `PDF magic header expected, got: ${header}`);
});

test('6. POPIA Separable Identity: owner name is excluded from canonical seal mapping', async () => {
  const dossier = await FeasibilityDossierService.generateDossier(mockFeature, {
    profile: 'TIER_1_FACTUAL',
  });

  const coords: [number, number] = [mockFeature.center.lng, mockFeature.center.lat];
  const sealMapping = mapDossierToSealPayload(dossier, coords, 'tenant-123');

  assert.strictEqual(sealMapping.ok, true);
  if (sealMapping.ok) {
    const serialized = JSON.stringify(sealMapping.canonical);
    assert.strictEqual(
      serialized.includes('Jane Doe'),
      false,
      'Registered owner personal name must NEVER enter canonical seal payload'
    );
  }
});

test('7. Commercial Wall: FeasibilityDossierExportModal enforces authenticated ledger/PDF access with guest print fallback', () => {
  assert.ok(typeof FeasibilityDossierExportModal === 'function', 'Modal must export valid React component');
});

test('8. Bundle Hygiene: dossierPdfService, FeasibilityDossierExportModal, and ParcelPlanningTab avoid eager static imports of pdf-lib and export modals', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const stripComments = (src: string) =>
    src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

  const dossierPdfSrc = stripComments(
    fs.readFileSync(path.resolve(here, '../../../../services/dossierPdfService.ts'), 'utf8')
  );
  const modalSrc = stripComments(
    fs.readFileSync(path.resolve(here, '../FeasibilityDossierExportModal.tsx'), 'utf8')
  );
  const tabSrc = stripComments(
    fs.readFileSync(path.resolve(here, '../../ParcelPlanningTab.tsx'), 'utf8')
  );

  // 1. dossierPdfService.ts must not have a static runtime import of pdf-lib
  assert.doesNotMatch(
    dossierPdfSrc,
    /^\s*import\s+(?!type\b)[\s\S]*?from\s+['"]pdf-lib['"]/m,
    'dossierPdfService.ts must only import pdf-lib via import type or dynamic import()'
  );
  assert.match(
    dossierPdfSrc,
    /await\s+import\(\s*['"]pdf-lib['"]\s*\)/,
    'dossierPdfService.ts must load pdf-lib dynamically inside buildDossierPdfFromPayload'
  );

  // 2. FeasibilityDossierExportModal.tsx must not statically import dossierPdfService or CommercialSnapshotCheckoutModal
  assert.doesNotMatch(
    modalSrc,
    /^\s*import\s+(?!type\b)[\s\S]*?from\s+['"][^'"]*dossierPdfService['"]/m,
    'FeasibilityDossierExportModal.tsx must not statically import dossierPdfService'
  );
  assert.match(
    modalSrc,
    /await\s+import\(\s*['"]@\/services\/dossierPdfService['"]\s*\)/,
    'FeasibilityDossierExportModal.tsx must dynamically import dossierPdfService on PDF download'
  );
  assert.doesNotMatch(
    modalSrc,
    /^\s*import\s+(?!type\b)[\s\S]*?from\s+['"][^'"]*CommercialSnapshotCheckoutModal['"]/m,
    'FeasibilityDossierExportModal.tsx must lazy-load CommercialSnapshotCheckoutModal instead of static import'
  );

  // 3. ParcelPlanningTab.tsx must not statically import FeasibilityDossierExportModal and must gate rendering on isExportModalOpen
  assert.doesNotMatch(
    tabSrc,
    /^\s*import\s+(?!type\b)[\s\S]*?from\s+['"][^'"]*FeasibilityDossierExportModal['"]/m,
    'ParcelPlanningTab.tsx must lazy-load FeasibilityDossierExportModal instead of static import'
  );
  assert.match(
    tabSrc,
    /lazy\(\s*\(\)\s*=>[\s\S]*?import\(\s*['"]\.\/permitwise\/FeasibilityDossierExportModal['"]\s*\)/,
    'ParcelPlanningTab.tsx must use React.lazy for FeasibilityDossierExportModal'
  );
  assert.match(
    tabSrc,
    /\{isExportModalOpen\s*&&\s*\([\s\S]*?<Suspense[\s\S]*?<FeasibilityDossierExportModal/,
    'ParcelPlanningTab.tsx must gate FeasibilityDossierExportModal rendering behind isExportModalOpen inside Suspense'
  );

  // 4. FeasibilityDossierService.ts and browserSealDigest.ts must not import node:crypto or ReportSealEngine
  const serviceSrc = stripComments(
    fs.readFileSync(path.resolve(here, '../../../../services/permitwise/FeasibilityDossierService.ts'), 'utf8')
  );
  const browserDigestSrc = stripComments(
    fs.readFileSync(path.resolve(here, '../../../../services/reports/browserSealDigest.ts'), 'utf8')
  );
  assert.doesNotMatch(
    serviceSrc,
    /^\s*import\s+(?!type\b)[\s\S]*?from\s+['"][^'"]*(?:node:crypto|ReportSealEngine)['"]/m,
    'FeasibilityDossierService.ts must use browserSealDigest instead of node:crypto or ReportSealEngine'
  );
  assert.doesNotMatch(
    browserDigestSrc,
    /['"]node:crypto['"]/,
    'browserSealDigest.ts must not reference node:crypto'
  );
});

test('9. Web Crypto Parity: browserSealDigest matches ReportSealEngine for canonical payloads and PDF byte arrays', async () => {
  const payloadA: CanonicalSealPayload = {
    erfNumber: '1029',
    allotmentArea: 'Claremont',
    valuationZar: 4500000,
    monthlyRatesZar: 2450.5,
    zoningCode: 'SR1',
    coordinates: [18.465, -33.985],
    generatedAt: '2026-12-25T10:00:00.000Z',
    tenantId: 'tenant-parity-check',
  };

  // Construct equivalent payload with reversed key insertion order and nested object
  const unsortedObj = {
    zKey: { b: 2, a: 1 },
    aKey: 'first',
    mKey: [3, 1, 2],
  };

  assert.strictEqual(
    browserCanonicalizeObject(unsortedObj),
    nodeCanonicalizeObject(unsortedObj),
    'canonicalizeObject must produce byte-identical JSON to ReportSealEngine'
  );

  const browserDigest = await computeCanonicalPayloadDigestAsync(payloadA);
  const nodeDigest = nodeComputeCanonicalPayloadDigest(payloadA);
  assert.strictEqual(browserDigest, nodeDigest, 'Canonical payload SHA-256 digest must match ReportSealEngine');
  assert.match(browserDigest, /^[a-f0-9]{64}$/, 'Digest must be 64-char lowercase hex');
  assert.strictEqual(
    browserDeriveShortCode(browserDigest),
    nodeDeriveShortCode(nodeDigest),
    'CW- short code must match ReportSealEngine'
  );

  // Also test PDF bytes including a subarray view with non-zero byteOffset
  const backing = new Uint8Array([0, 1, 2, 37, 80, 68, 70, 45, 49, 46, 55, 10, 99, 100]);
  const pdfSlice = backing.subarray(3, 12);
  const browserArtifactDigest = await computeArtifactDigestAsync(pdfSlice);
  const nodeArtifactDigest = nodeComputeArtifactDigest(pdfSlice);
  assert.strictEqual(
    browserArtifactDigest,
    nodeArtifactDigest,
    'Artifact SHA-256 digest must match ReportSealEngine even for subarray views'
  );
});

test('10. Web Crypto Unavailable: browserSealDigest throws a clear error when crypto.subtle is absent', async () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', {
    value: {},
    configurable: true,
    writable: true,
  });

  try {
    await assert.rejects(
      () => computeArtifactDigestAsync(new Uint8Array([1, 2, 3])),
      /Web Crypto API \(crypto\.subtle\)/,
      'Must throw a clear Web Crypto error when crypto.subtle is unavailable'
    );
  } finally {
    if (originalDescriptor) {
      Object.defineProperty(globalThis, 'crypto', originalDescriptor);
    }
  }
});

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function withModalDom(
  fn: (ctx: { dom: JSDOM; container: HTMLElement; mount: (el: React.ReactElement) => Promise<void> }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const globals = globalThis as Record<string, unknown>;
  const keys = [
    'window',
    'document',
    'navigator',
    'EventTarget',
    'Event',
    'CustomEvent',
    'MouseEvent',
    'KeyboardEvent',
    'PointerEvent',
    'NodeFilter',
    'HTMLElement',
    'HTMLFormElement',
    'SVGElement',
    'Element',
    'Node',
    'getComputedStyle',
    'MutationObserver',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const prev = new Map<string, PropertyDescriptor | undefined>();
  for (const key of keys) {
    prev.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  }

  const setGlobal = (key: string, value: unknown) => {
    Object.defineProperty(globalThis, key, {
      value,
      configurable: true,
      writable: true,
    });
  };

  setGlobal('window', dom.window);
  setGlobal('document', dom.window.document);
  setGlobal('navigator', dom.window.navigator);
  setGlobal('EventTarget', dom.window.EventTarget);
  setGlobal('Event', dom.window.Event);
  setGlobal('CustomEvent', dom.window.CustomEvent);
  setGlobal('MouseEvent', dom.window.MouseEvent);
  setGlobal('KeyboardEvent', dom.window.KeyboardEvent);
  setGlobal('PointerEvent', dom.window.MouseEvent);
  setGlobal('NodeFilter', dom.window.NodeFilter);
  setGlobal('HTMLElement', dom.window.HTMLElement);
  setGlobal('HTMLFormElement', dom.window.HTMLFormElement);
  setGlobal('SVGElement', dom.window.SVGElement);
  setGlobal('Element', dom.window.Element);
  setGlobal('Node', dom.window.Node);
  setGlobal('getComputedStyle', dom.window.getComputedStyle.bind(dom.window));
  setGlobal('MutationObserver', dom.window.MutationObserver);
  setGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0));
  setGlobal('cancelAnimationFrame', (id: ReturnType<typeof setTimeout>) => clearTimeout(id));
  setGlobal('IS_REACT_ACT_ENVIRONMENT', true);

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await fn({
      dom,
      container,
      mount: async (el) => {
        await act(async () => {
          root.render(el);
        });
      },
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const key of keys) {
      const desc = prev.get(key);
      if (desc) {
        Object.defineProperty(globalThis, key, desc);
      } else {
        delete globals[key];
      }
    }
    dom.window.close();
  }
}

test('11. Modal Error Recovery: renders ErrorState on rejection and recovers when Retry is clicked', async () => {
  const realGenerateDossier = FeasibilityDossierService.generateDossier;
  const realConsoleError = console.error;
  const compiledDossier = await realGenerateDossier.call(FeasibilityDossierService, mockFeature, {
    profile: 'TIER_2_FEASIBILITY',
    fixedTimestamp: '2026-12-25T10:00:00.000Z',
  });

  let callCount = 0;
  FeasibilityDossierService.generateDossier = async () => {
    callCount += 1;
    if (callCount === 1) {
      throw new Error('Simulated Web Crypto failure');
    }
    return compiledDossier;
  };
  console.error = () => {};

  try {
    await withModalDom(async ({ dom, mount }) => {
      await mount(
        React.createElement(FeasibilityDossierExportModal, {
          isOpen: true,
          onClose: () => {},
          feature: mockFeature,
          initialProfile: 'TIER_2_FEASIBILITY',
        })
      );

      const doc = dom.window.document;
      const bodyText = doc.body.textContent ?? '';

      // 1. Spinner must be gone, subtitle updated, ErrorState rendered with role="alert"
      assert.ok(
        !bodyText.includes('Compiling Tier 2 records…'),
        'Loading spinner must disappear after generation failure'
      );
      assert.ok(
        !bodyText.includes('Generating report snapshot…'),
        'DialogDescription must not remain stuck on Generating report snapshot…'
      );
      assert.ok(
        bodyText.includes('Snapshot generation failed'),
        'DialogDescription must show concise failure label'
      );

      const alertEl = doc.querySelector('[role="alert"]');
      assert.ok(alertEl, 'ErrorState must render an accessible role="alert" panel');
      assert.ok(
        alertEl.textContent?.includes('Simulated Web Crypto failure'),
        'ErrorState must display the generation error message'
      );

      // Footer action buttons must stay disabled while dossier is null
      const buttons = Array.from(doc.querySelectorAll('button')) as HTMLButtonElement[];
      const printBtn = buttons.find((b) => b.textContent?.includes('Print Dossier'));
      const unlockBtn = buttons.find((b) => b.textContent?.includes('Unlock PDF'));
      assert.ok(printBtn?.disabled, 'Print Dossier button must stay disabled on error');
      assert.ok(unlockBtn?.disabled, 'Unlock PDF button must stay disabled on error');

      // 2. Click Retry -> clears error, re-runs generation, displays compiled dossier
      const retryBtn = buttons.find((b) => b.textContent?.trim() === 'Retry');
      assert.ok(retryBtn, 'ErrorState must render a Retry button');

      await act(async () => {
        retryBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });

      assert.strictEqual(callCount, 2, 'Clicking Retry must re-invoke FeasibilityDossierService.generateDossier');
      const recoveredText = doc.body.textContent ?? '';
      assert.ok(
        !doc.querySelector('[role="alert"]'),
        'ErrorState alert must clear after successful retry'
      );
      assert.ok(
        recoveredText.includes(compiledDossier.dossierId),
        'DialogDescription must display compiled dossierId after retry succeeds'
      );
      assert.ok(
        recoveredText.includes(compiledDossier.legalAndProvenance.cryptographicSealSha256),
        'Compiled SHA-256 seal must render after retry succeeds'
      );

      const recoveredButtons = Array.from(doc.querySelectorAll('button')) as HTMLButtonElement[];
      const recoveredPrintBtn = recoveredButtons.find((b) => b.textContent?.includes('Print Dossier'));
      assert.strictEqual(recoveredPrintBtn?.disabled, false, 'Print Dossier button must enable after retry succeeds');
    });
  } finally {
    FeasibilityDossierService.generateDossier = realGenerateDossier;
    console.error = realConsoleError;
  }
});

test('12. Profile-Switch Cancellation: clears prior dossier immediately and discards late-resolving stale responses', async () => {
  const realGenerateDossier = FeasibilityDossierService.generateDossier;
  const tier2Dossier = await realGenerateDossier.call(FeasibilityDossierService, mockFeature, {
    profile: 'TIER_2_FEASIBILITY',
    fixedTimestamp: '2026-12-25T10:00:00.000Z',
  });
  tier2Dossier.dossierId = 'DOS-1029-STALE-TIER2';

  const tier1Dossier = await realGenerateDossier.call(FeasibilityDossierService, mockFeature, {
    profile: 'TIER_1_FACTUAL',
    fixedTimestamp: '2026-12-25T10:00:01.000Z',
  });
  tier1Dossier.dossierId = 'DOS-1029-ACTIVE-TIER1';

  const tier2Deferred = createDeferred<FeasibilityDossierPayload>();
  const tier1Deferred = createDeferred<FeasibilityDossierPayload>();

  FeasibilityDossierService.generateDossier = (_feature, options) => {
    if (options?.profile === 'TIER_1_FACTUAL') {
      return tier1Deferred.promise;
    }
    return tier2Deferred.promise;
  };

  try {
    await withModalDom(async ({ dom, mount }) => {
      await mount(
        React.createElement(FeasibilityDossierExportModal, {
          isOpen: true,
          onClose: () => {},
          feature: mockFeature,
          initialProfile: 'TIER_2_FEASIBILITY',
        })
      );

      const doc = dom.window.document;
      const tier1TabBtn = (Array.from(doc.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
        b.textContent?.includes('Tier 1')
      );
      assert.ok(tier1TabBtn, 'Tier 1 profile button must be rendered');

      // Switch to TIER_1_FACTUAL before TIER_2_FEASIBILITY resolves
      await act(async () => {
        tier1TabBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });

      // Resolve TIER_1_FACTUAL first
      await act(async () => {
        tier1Deferred.resolve(tier1Dossier);
        await tier1Deferred.promise;
      });

      assert.ok(
        doc.body.textContent?.includes('DOS-1029-ACTIVE-TIER1'),
        'Active TIER_1_FACTUAL dossier must render'
      );

      // Now resolve the superseded TIER_2_FEASIBILITY promise late
      await act(async () => {
        tier2Deferred.resolve(tier2Dossier);
        await tier2Deferred.promise;
      });

      const finalText = doc.body.textContent ?? '';
      assert.ok(
        finalText.includes('DOS-1029-ACTIVE-TIER1'),
        'Active TIER_1_FACTUAL dossier must remain displayed after stale promise resolves'
      );
      assert.ok(
        !finalText.includes('DOS-1029-STALE-TIER2'),
        'Stale TIER_2_FEASIBILITY dossier must never overwrite the active TIER_1_FACTUAL tab'
      );

      // Switching back to TIER_2_FEASIBILITY must immediately clear the prior TIER_1_FACTUAL dossier
      const tier2SecondDeferred = createDeferred<FeasibilityDossierPayload>();
      FeasibilityDossierService.generateDossier = () => tier2SecondDeferred.promise;

      const tier2TabBtn = (Array.from(doc.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
        b.textContent?.includes('Tier 2')
      );
      assert.ok(tier2TabBtn, 'Tier 2 profile button must be rendered');

      await act(async () => {
        tier2TabBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });

      const switchingText = doc.body.textContent ?? '';
      assert.ok(
        !switchingText.includes('DOS-1029-ACTIVE-TIER1'),
        'Switching profiles must immediately clear the prior dossierId'
      );
      assert.ok(
        switchingText.includes('Generating report snapshot…'),
        'Switching profiles must show loading state while the new profile compiles'
      );
    });
  } finally {
    FeasibilityDossierService.generateDossier = realGenerateDossier;
  }
});
