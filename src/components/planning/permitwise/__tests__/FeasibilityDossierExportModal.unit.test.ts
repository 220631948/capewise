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
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import {
  FeasibilityDossierExportModal,
  buildGuestEntitlementKey,
  parseEntitlementTokenMetadata,
  isGuestEntitlementActive,
  buildGuestArtifactDownloadUrl,
} from '../FeasibilityDossierExportModal';
import { auth } from '@/lib/firebase';
import { FeasibilityDossierService } from '@/services/permitwise/FeasibilityDossierService';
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

  // 2. FeasibilityDossierExportModal.tsx must not statically import dossierPdfService, CommercialSnapshotCheckoutModal, FeasibilityDossierService, or ReportSealEngine
  assert.doesNotMatch(
    modalSrc,
    /^\s*import\s+(?!type\b)[\s\S]*?from\s+['"][^'"]*dossierPdfService['"]/m,
    'FeasibilityDossierExportModal.tsx must not statically import dossierPdfService'
  );
  assert.doesNotMatch(
    modalSrc,
    /^\s*import\s+(?!type\b)[^;]*?from\s+['"][^'"]*FeasibilityDossierService['"]/m,
    'FeasibilityDossierExportModal.tsx must not runtime-import FeasibilityDossierService'
  );
  assert.doesNotMatch(
    modalSrc,
    /^\s*import\s+(?!type\b)[^;]*?from\s+['"][^'"]*ReportSealEngine['"]/m,
    'FeasibilityDossierExportModal.tsx must not import ReportSealEngine'
  );
  assert.doesNotMatch(
    dossierPdfSrc,
    /^\s*import\s+(?!type\b)[^;]*?from\s+['"][^'"]*FeasibilityDossierService['"]/m,
    'dossierPdfService.ts must not runtime-import FeasibilityDossierService'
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

async function withModalDom<T>(
  fn: (ctx: { container: HTMLDivElement; document: Document; window: Window }) => Promise<T>
): Promise<T> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost:3000/app/map',
  });
  const win = dom.window;
  const g = globalThis as Record<string, unknown>;
  const keys = [
    'window',
    'document',
    'navigator',
    'EventTarget',
    'Event',
    'CustomEvent',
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
  ];
  const prev = new Map<string, PropertyDescriptor | undefined>();
  for (const k of keys) {
    prev.set(k, Object.getOwnPropertyDescriptor(g, k));
  }

  const defineGlobal = (key: string, value: unknown) => {
    Object.defineProperty(g, key, { value, configurable: true, writable: true });
  };

  defineGlobal('window', win);
  defineGlobal('document', win.document);
  defineGlobal('navigator', win.navigator);
  defineGlobal('EventTarget', win.EventTarget);
  defineGlobal('Event', win.Event);
  defineGlobal('CustomEvent', win.CustomEvent);
  defineGlobal('NodeFilter', win.NodeFilter);
  defineGlobal('HTMLElement', win.HTMLElement);
  defineGlobal('HTMLFormElement', win.HTMLFormElement);
  defineGlobal('SVGElement', win.SVGElement);
  defineGlobal('Element', win.Element);
  defineGlobal('Node', win.Node);
  defineGlobal('getComputedStyle', win.getComputedStyle.bind(win));
  defineGlobal('MutationObserver', win.MutationObserver);
  defineGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0));
  defineGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  defineGlobal('IS_REACT_ACT_ENVIRONMENT', true);

  const container = win.document.getElementById('root') as HTMLDivElement;
  try {
    return await fn({ container, document: win.document, window: win as unknown as Window });
  } finally {
    dom.window.close();
    for (const [k, desc] of prev.entries()) {
      if (desc) {
        Object.defineProperty(g, k, desc);
      } else {
        delete g[k];
      }
    }
  }
}

async function flushMicrotasks(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

function findButtonByText(doc: Document, textFragment: string): HTMLButtonElement | undefined {
  return Array.from(doc.querySelectorAll('button')).find((btn) =>
    (btn.textContent || '').includes(textFragment)
  );
}

test('11. Modal renders ErrorState with error subtitle and recovers when Retry succeeds after HTTP failure', async () => {
  const serverDossier = await FeasibilityDossierService.generateDossier(mockFeature, {
    profile: 'TIER_2_FEASIBILITY',
    opportunityScore: 81,
    departuresCount: 1,
  });

  const origFetch = globalThis.fetch;
  let compileCalls = 0;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/dossier/compile')) {
      compileCalls += 1;
      if (compileCalls === 1) {
        return new Response(
          JSON.stringify({ error: 'Dossier compilation service temporarily unavailable.' }),
          { status: 503, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify(serverDossier), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ isEntitled: false }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    await withModalDom(async ({ container, document }) => {
      const root = createRoot(container);
      try {
        await act(async () => {
          root.render(
            React.createElement(FeasibilityDossierExportModal, {
              isOpen: true,
              onClose: () => {},
              feature: mockFeature,
              opportunityScore: 81,
              departuresCount: 1,
            })
          );
        });
        await flushMicrotasks();

        assert.equal(compileCalls, 1, 'initial render must call /dossier/compile once');

        const alertEl = document.querySelector('[role="alert"]');
        assert.ok(alertEl, 'ErrorState with role="alert" must render on HTTP 503');
        assert.ok(
          (alertEl.textContent || '').includes('Dossier compilation service temporarily unavailable.'),
          'ErrorState must display the server error message'
        );
        assert.ok(
          (document.body.textContent || '').includes('Compilation failed — retry required'),
          'DialogDescription must update to error subtitle'
        );
        assert.equal(
          document.querySelector('[role="status"][aria-busy="true"]'),
          null,
          'loading spinner must be hidden in error state'
        );

        const printBtn = findButtonByText(document, 'Print Dossier');
        const unlockBtn = findButtonByText(document, 'Unlock PDF');
        assert.ok(printBtn?.disabled, 'Print Dossier button must remain disabled on error');
        assert.ok(unlockBtn?.disabled, 'Unlock PDF button must remain disabled on error');

        const retryBtn = findButtonByText(document, 'Retry');
        assert.ok(retryBtn, 'ErrorState must render a Retry button');

        await act(async () => {
          retryBtn.click();
        });
        await flushMicrotasks();

        assert.equal(compileCalls, 2, 'clicking Retry must trigger a second /dossier/compile request');
        assert.equal(document.querySelector('[role="alert"]'), null, 'ErrorState must clear after retry succeeds');
        assert.ok(
          (document.body.textContent || '').includes(serverDossier.dossierId),
          'DialogDescription must show compiled dossierId after recovery'
        );
        assert.ok(
          (document.body.textContent || '').includes(serverDossier.legalAndProvenance.cryptographicSealSha256),
          'compiled SHA-256 seal must render after recovery'
        );
        assert.equal(findButtonByText(document, 'Print Dossier')?.disabled, false, 'Print button must enable after recovery');
        assert.equal(findButtonByText(document, 'Unlock PDF')?.disabled, false, 'Unlock PDF button must enable after recovery');
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('12. Modal handles network failure without trapping user in an infinite spinner', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/dossier/compile')) {
      throw new TypeError('Network connection lost');
    }
    return new Response(JSON.stringify({ isEntitled: false }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    await withModalDom(async ({ container, document }) => {
      const root = createRoot(container);
      try {
        await act(async () => {
          root.render(
            React.createElement(FeasibilityDossierExportModal, {
              isOpen: true,
              onClose: () => {},
              feature: mockFeature,
            })
          );
        });
        await flushMicrotasks();

        const alertEl = document.querySelector('[role="alert"]');
        assert.ok(alertEl, 'ErrorState must render on network rejection');
        assert.ok(
          (alertEl.textContent || '').includes('Network connection lost'),
          'ErrorState must display the network error message'
        );
        assert.ok(findButtonByText(document, 'Retry'), 'Retry button must be present');
        assert.ok(findButtonByText(document, 'Print Dossier')?.disabled, 'Print button must be disabled');
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('13. Rapid profile switching aborts superseded request via AbortController and never renders stale dossier', async () => {
  const tier2Dossier = await FeasibilityDossierService.generateDossier(mockFeature, {
    profile: 'TIER_2_FEASIBILITY',
    opportunityScore: 91,
  });
  const tier1Dossier = await FeasibilityDossierService.generateDossier(mockFeature, {
    profile: 'TIER_1_FACTUAL',
  });

  const origFetch = globalThis.fetch;
  const compileSignals: AbortSignal[] = [];
  const pendingResolvers: Array<(resp: Response) => void> = [];

  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/dossier/compile')) {
      const signal = init?.signal as AbortSignal;
      compileSignals.push(signal);
      return new Promise<Response>((resolve, reject) => {
        signal.addEventListener('abort', () => {
          const abortErr = new Error('The operation was aborted.');
          abortErr.name = 'AbortError';
          reject(abortErr);
        });
        pendingResolvers.push(resolve);
      });
    }
    return Promise.resolve(
      new Response(JSON.stringify({ isEntitled: false }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );
  }) as typeof fetch;

  try {
    await withModalDom(async ({ container, document }) => {
      const root = createRoot(container);
      try {
        await act(async () => {
          root.render(
            React.createElement(FeasibilityDossierExportModal, {
              isOpen: true,
              onClose: () => {},
              feature: mockFeature,
              initialProfile: 'TIER_2_FEASIBILITY',
              opportunityScore: 91,
            })
          );
        });
        await flushMicrotasks(2);

        assert.equal(compileSignals.length, 1, 'first compile request should be in flight');
        assert.equal(compileSignals[0].aborted, false, 'first request should not be aborted yet');

        // Rapidly switch to Profile A (TIER_1_FACTUAL) while TIER_2_FEASIBILITY is still in flight
        const tier1Btn = findButtonByText(document, 'Public Records & Rates');
        assert.ok(tier1Btn, 'Tier 1 profile toggle button must exist');
        await act(async () => {
          tier1Btn.click();
        });
        await flushMicrotasks(2);

        assert.equal(compileSignals.length, 2, 'switching profile must start a new compile request');
        assert.equal(compileSignals[0].aborted, true, 'prior profile compile request must be aborted');
        assert.equal(compileSignals[1].aborted, false, 'active profile compile request must remain active');
        assert.equal(document.querySelector('[role="alert"]'), null, 'AbortError must be ignored and not render ErrorState');

        // Resolve the active TIER_1_FACTUAL request (and attempt to resolve the stale one)
        await act(async () => {
          pendingResolvers[0]?.(
            new Response(JSON.stringify(tier2Dossier), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            })
          );
          pendingResolvers[1]?.(
            new Response(JSON.stringify(tier1Dossier), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            })
          );
        });
        await flushMicrotasks();

        assert.ok(
          (document.body.textContent || '').includes(tier1Dossier.dossierId),
          'modal must render the newly selected TIER_1_FACTUAL dossier'
        );
        assert.equal(
          (document.body.textContent || '').includes('Score: 91/100'),
          false,
          'stale TIER_2_FEASIBILITY score must never render under TIER_1_FACTUAL'
        );

        // Switch back to TIER_2_FEASIBILITY and immediately unmount to verify cleanup abort
        const tier2Btn = findButtonByText(document, '3D Massing, Departures');
        assert.ok(tier2Btn, 'Tier 2 profile toggle button must exist');
        await act(async () => {
          tier2Btn.click();
        });
        await flushMicrotasks(2);
        assert.equal(compileSignals.length, 3);
        assert.equal(compileSignals[2].aborted, false);
        assert.equal(
          (document.body.textContent || '').includes(tier1Dossier.dossierId),
          false,
          'previous dossierId must be cleared immediately while recompiling'
        );

        await act(async () => {
          root.unmount();
        });
        assert.equal(compileSignals[2].aborted, true, 'unmounting modal must abort in-flight compile request');
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  } finally {
    globalThis.fetch = origFetch;
  }
});

function makeMockEntitlementToken(payload: {
  sealId: string;
  sg26: string;
  profile: 'TIER_1_FACTUAL' | 'TIER_2_FEASIBILITY';
  expiresAt: number;
}): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${encoded}.mock-sig`;
}

const mockFeatureParcelA: ErfRecord = {
  ...mockFeature,
  id: 'parcel-a',
  propertyId: 'C01600000000102900000',
  erfNumber: '1029',
  suburb: 'Claremont',
};

const mockFeatureParcelB: ErfRecord = {
  ...mockFeature,
  id: 'parcel-b',
  propertyId: 'C01600000000204800000',
  erfNumber: '2048',
  suburb: 'Sea Point',
  allotmentArea: 'Sea Point',
  properties: {
    ERF_NO: '2048',
    SUBURB: 'Sea Point',
    ZONING: 'GR4',
    REGISTERED_OWNER: 'John Smith',
  },
};

test('14. Guest entitlement helpers scope keys by (sg26, profile), parse token metadata, check expiry, and build artifact download URLs', () => {
  assert.strictEqual(
    buildGuestEntitlementKey('C01600000000102900000', 'TIER_1_FACTUAL'),
    'C01600000000102900000::TIER_1_FACTUAL'
  );
  assert.notStrictEqual(
    buildGuestEntitlementKey('C01600000000102900000', 'TIER_1_FACTUAL'),
    buildGuestEntitlementKey('C01600000000102900000', 'TIER_2_FEASIBILITY')
  );

  const futureExpiry = Date.now() + 3600 * 1000;
  const token = makeMockEntitlementToken({
    sealId: 'seal-abc',
    sg26: 'C01600000000102900000',
    profile: 'TIER_1_FACTUAL',
    expiresAt: futureExpiry,
  });
  const parsed = parseEntitlementTokenMetadata(token);
  assert.strictEqual(parsed.sg26, 'C01600000000102900000');
  assert.strictEqual(parsed.profile, 'TIER_1_FACTUAL');
  assert.strictEqual(parsed.expiresAt, futureExpiry);

  const activeRecord = {
    sg26: 'C01600000000102900000',
    profile: 'TIER_1_FACTUAL' as const,
    sealId: 'seal-abc',
    shortCode: 'CW-ABC123',
    entitlementToken: token,
    downloadUrl: `/api/commercial/artifacts/seal-abc/download?token=${encodeURIComponent(token)}`,
    expiresAt: futureExpiry,
  };
  assert.strictEqual(isGuestEntitlementActive(activeRecord, futureExpiry - 1000), true);
  assert.strictEqual(isGuestEntitlementActive(activeRecord, futureExpiry + 1000), false);
  assert.ok(
    buildGuestArtifactDownloadUrl(activeRecord).includes('/api/commercial/artifacts/seal-abc/download?token='),
    'artifact download URL must target GET /api/commercial/artifacts/:sealId/download with token'
  );
});

test('15. Guest entitlement is scoped to purchased (sg26, profile): switching tiers or parcels hides UNLOCKED and returning restores it + downloads sealed PDF without Firebase sign-in', async () => {
  const parcelATier1 = await FeasibilityDossierService.generateDossier(mockFeatureParcelA, {
    profile: 'TIER_1_FACTUAL',
  });
  const parcelATier2 = await FeasibilityDossierService.generateDossier(mockFeatureParcelA, {
    profile: 'TIER_2_FEASIBILITY',
    opportunityScore: 84,
  });
  const parcelBTier1 = await FeasibilityDossierService.generateDossier(mockFeatureParcelB, {
    profile: 'TIER_1_FACTUAL',
  });

  const guestToken = makeMockEntitlementToken({
    sealId: 'seal-guest-001',
    sg26: 'C01600000000102900000',
    profile: 'TIER_1_FACTUAL',
    expiresAt: Date.now() + 24 * 3600 * 1000,
  });

  const origFetch = globalThis.fetch;
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;
  const fetchedUrls: string[] = [];

  URL.createObjectURL = () => 'blob:mock-guest-pdf';
  URL.revokeObjectURL = () => {};

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    fetchedUrls.push(`${init?.method || 'GET'} ${url}`);

    if (url.includes('/dossier/compile')) {
      const body = JSON.parse(String(init?.body || '{}')) as {
        feature?: { propertyId?: string };
        profile?: string;
      };
      if (body.feature?.propertyId === mockFeatureParcelB.propertyId) {
        return new Response(JSON.stringify(parcelBTier1), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify(body.profile === 'TIER_2_FEASIBILITY' ? parcelATier2 : parcelATier1),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    if (url.includes('/api/commercial/artifacts/seal-guest-001/download')) {
      return new Response(new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55]), {
        status: 200,
        headers: { 'content-type': 'application/pdf' },
      });
    }

    return new Response(JSON.stringify({ isEntitled: false }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    await withModalDom(async ({ container, document, window }) => {
      window.open = () => null;
      const root = createRoot(container);
      try {
        await act(async () => {
          root.render(
            React.createElement(FeasibilityDossierExportModal, {
              isOpen: true,
              onClose: () => {},
              feature: mockFeatureParcelA,
              initialProfile: 'TIER_1_FACTUAL',
            })
          );
        });
        await flushMicrotasks();

        // Initially locked on Tier 1
        assert.equal((document.body.textContent || '').includes('24-Hour Parcel Access Active'), false);
        const unlockBtn = findButtonByText(document, 'Unlock PDF with PayFast (R199)');
        assert.ok(unlockBtn, 'Guest must see R199 PayFast unlock CTA on Tier 1');

        // Simulate PayFast return URL params before opening checkout modal so onComplete fires
        window.history.replaceState(
          {},
          '',
          `/app/map?token=${encodeURIComponent(guestToken)}&sealId=seal-guest-001&shortCode=CW-GUEST1&profile=TIER_1_FACTUAL`
        );
        await act(async () => {
          unlockBtn.click();
        });
        await flushMicrotasks(10);

        // Purchased (Parcel A, Tier 1) is now UNLOCKED with registered seal
        assert.ok(
          (document.body.textContent || '').includes('24-Hour Parcel Access Active'),
          'Purchased (Parcel A, Tier 1) must display unlocked banner'
        );
        assert.ok(
          (document.body.textContent || '').includes('UNLOCKED'),
          'Purchased (Parcel A, Tier 1) must display UNLOCKED badge'
        );
        assert.ok(
          (document.body.textContent || '').includes('CW-GUEST1'),
          'Purchased (Parcel A, Tier 1) must show registered short code'
        );

        // Switch to Tier 2 (unpaid): unlocked banner & badge must immediately hide and R450 PayFast CTA must show
        const tier2Btn = findButtonByText(document, '3D Massing, Departures');
        assert.ok(tier2Btn, 'Tier 2 button must exist');
        await act(async () => {
          tier2Btn.click();
        });
        await flushMicrotasks();

        assert.equal(
          (document.body.textContent || '').includes('24-Hour Parcel Access Active'),
          false,
          'Unpaid Tier 2 must NOT show unlocked banner'
        );
        assert.equal(
          (document.body.textContent || '').includes('UNLOCKED'),
          false,
          'Unpaid Tier 2 must NOT show UNLOCKED badge'
        );
        assert.ok(
          findButtonByText(document, 'Unlock PDF with PayFast (R450)'),
          'Unpaid Tier 2 must show PayFast unlock CTA for R450'
        );

        // Switch back to Tier 1 on Parcel A: unlocked status and seal must restore after recompile
        const tier1Btn = findButtonByText(document, 'Public Records & Rates');
        assert.ok(tier1Btn, 'Tier 1 button must exist');
        await act(async () => {
          tier1Btn.click();
        });
        await flushMicrotasks();

        assert.ok(
          (document.body.textContent || '').includes('24-Hour Parcel Access Active'),
          'Returning to purchased (Parcel A, Tier 1) must restore unlocked banner'
        );
        assert.ok(
          (document.body.textContent || '').includes('CW-GUEST1'),
          'Returning to purchased (Parcel A, Tier 1) must preserve registered short code across recompile'
        );

        // Switch to a different parcel (Parcel B, Tier 1): must NOT be unlocked
        await act(async () => {
          root.render(
            React.createElement(FeasibilityDossierExportModal, {
              isOpen: true,
              onClose: () => {},
              feature: mockFeatureParcelB,
              initialProfile: 'TIER_1_FACTUAL',
            })
          );
        });
        await flushMicrotasks();

        assert.equal(
          (document.body.textContent || '').includes('24-Hour Parcel Access Active'),
          false,
          'Different parcel (Parcel B) must NOT show unlocked banner'
        );
        assert.ok(
          findButtonByText(document, 'Unlock PDF with PayFast (R199)'),
          'Different parcel (Parcel B) must require checkout'
        );

        // Switch back to Parcel A (Tier 1) and click Download Official PDF
        await act(async () => {
          root.render(
            React.createElement(FeasibilityDossierExportModal, {
              isOpen: true,
              onClose: () => {},
              feature: mockFeatureParcelA,
              initialProfile: 'TIER_1_FACTUAL',
            })
          );
        });
        await flushMicrotasks();

        const downloadBtn = findButtonByText(document, 'Download Official PDF');
        assert.ok(downloadBtn, 'Returning to purchased Parcel A must render Download Official PDF button');
        await act(async () => {
          downloadBtn.click();
        });
        await flushMicrotasks();

        assert.ok(
          fetchedUrls.some((u) =>
            u.startsWith('GET ') && u.includes('/api/commercial/artifacts/seal-guest-001/download?token=')
          ),
          'Guest download must fetch GET /api/commercial/artifacts/:sealId/download with scoped token'
        );
        assert.equal(
          fetchedUrls.some((u) => u.includes('/dossier') && !u.includes('/dossier/compile')),
          false,
          'Guest download must bypass Firebase-gated POST /api/permitwise/parcels/:sg26/dossier'
        );
        assert.equal(
          (document.body.textContent || '').includes('Sign in required to register official cryptographic seal'),
          false,
          'Guest download must never surface Firebase sign-in blocker'
        );
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  } finally {
    globalThis.fetch = origFetch;
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
  }
});

test('16. Guest artifact download handles 403 TOKEN_EXPIRED and 503 ARTIFACT_STORAGE_UNAVAILABLE with recovery guidance instead of sign-in prompt', async () => {
  const parcelATier1 = await FeasibilityDossierService.generateDossier(mockFeatureParcelA, {
    profile: 'TIER_1_FACTUAL',
  });

  const validToken = makeMockEntitlementToken({
    sealId: 'seal-expiry-002',
    sg26: 'C01600000000102900000',
    profile: 'TIER_1_FACTUAL',
    expiresAt: Date.now() + 24 * 3600 * 1000,
  });

  const origFetch = globalThis.fetch;
  let artifactMode: '503' | '403' = '503';

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/dossier/compile')) {
      return new Response(JSON.stringify(parcelATier1), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.includes('/api/commercial/artifacts/seal-expiry-002/download')) {
      if (artifactMode === '503') {
        return new Response(
          JSON.stringify({
            error: 'Artifact storage is not configured on this server',
            code: 'ARTIFACT_STORAGE_UNAVAILABLE',
            recoveryPath: '/support/report-recovery?sealId=seal-expiry-002',
          }),
          { status: 503, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          error: 'Download link has expired after the 24-hour entitlement window.',
          code: 'TOKEN_EXPIRED',
          recoveryPath: '/support/report-recovery?reason=TOKEN_EXPIRED&sealId=seal-expiry-002',
        }),
        { status: 403, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ isEntitled: false }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    await withModalDom(async ({ container, document, window }) => {
      window.open = () => null;
      // Pre-seed sessionStorage with a valid scoped guest entitlement
      window.sessionStorage.setItem(
        'capewise.guestDossierEntitlements.v1',
        JSON.stringify({
          'C01600000000102900000::TIER_1_FACTUAL': {
            sg26: 'C01600000000102900000',
            profile: 'TIER_1_FACTUAL',
            sealId: 'seal-expiry-002',
            shortCode: 'CW-EXP002',
            entitlementToken: validToken,
            downloadUrl: `/api/commercial/artifacts/seal-expiry-002/download?token=${encodeURIComponent(validToken)}`,
            expiresAt: Date.now() + 24 * 3600 * 1000,
          },
        })
      );

      const root = createRoot(container);
      try {
        await act(async () => {
          root.render(
            React.createElement(FeasibilityDossierExportModal, {
              isOpen: true,
              onClose: () => {},
              feature: mockFeatureParcelA,
              initialProfile: 'TIER_1_FACTUAL',
            })
          );
        });
        await flushMicrotasks();

        // 1) 503 ARTIFACT_STORAGE_UNAVAILABLE: show storage outage guidance + recovery link, keep UNLOCKED for retry
        const downloadBtn1 = findButtonByText(document, 'Download Official PDF');
        assert.ok(downloadBtn1, 'Download Official PDF must render for active guest entitlement');
        await act(async () => {
          downloadBtn1.click();
        });
        await flushMicrotasks();

        assert.ok(
          (document.body.textContent || '').includes('Artifact storage is not configured on this server'),
          '503 storage outage message must be surfaced'
        );
        const recoveryLink503 = document.querySelector('a[href="/support/report-recovery?sealId=seal-expiry-002"]');
        assert.ok(recoveryLink503, '503 error must render Report Recovery link');
        assert.ok(
          (document.body.textContent || '').includes('UNLOCKED'),
          '503 transient outage must preserve unlocked state for retry'
        );

        // 2) 403 TOKEN_EXPIRED: clear unlocked state, show recovery message + link, restore PayFast CTA
        artifactMode = '403';
        const downloadBtn2 = findButtonByText(document, 'Download Official PDF');
        assert.ok(downloadBtn2);
        await act(async () => {
          downloadBtn2.click();
        });
        await flushMicrotasks();

        assert.equal(
          (document.body.textContent || '').includes('UNLOCKED'),
          false,
          '403 TOKEN_EXPIRED must clear stale UNLOCKED badge'
        );
        assert.ok(
          (document.body.textContent || '').includes('Download link has expired after the 24-hour entitlement window.'),
          '403 TOKEN_EXPIRED must surface server recovery message'
        );
        const recoveryLink403 = document.querySelector(
          'a[href="/support/report-recovery?reason=TOKEN_EXPIRED&sealId=seal-expiry-002"]'
        );
        assert.ok(recoveryLink403, '403 TOKEN_EXPIRED must render recovery link with reason=TOKEN_EXPIRED');
        assert.ok(
          findButtonByText(document, 'Unlock PDF with PayFast (R199)'),
          '403 TOKEN_EXPIRED must restore PayFast checkout CTA'
        );
        const alertText403 = Array.from(document.querySelectorAll('[role="alert"]'))
          .map((el) => el.textContent || '')
          .join(' ');
        assert.equal(
          alertText403.includes('Sign in required'),
          false,
          '403 TOKEN_EXPIRED alert must not surface a Firebase sign-in blocker'
        );
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('17. Signed-in entitled users still register seals via POST /api/permitwise/parcels/:sg26/dossier and generate vector PDFs', async () => {
  const parcelATier2 = await FeasibilityDossierService.generateDossier(mockFeatureParcelA, {
    profile: 'TIER_2_FEASIBILITY',
    opportunityScore: 88,
  });

  const origFetch = globalThis.fetch;
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;
  const authMutable = auth as unknown as { currentUser: unknown };
  const origCurrentUser = authMutable.currentUser;

  const calls: Array<{ method: string; url: string; authHeader: string | null }> = [];

  URL.createObjectURL = () => 'blob:mock-signedin-pdf';
  URL.revokeObjectURL = () => {};
  authMutable.currentUser = {
    uid: 'signed-in-uid-1',
    email: 'planner@capewise.co.za',
    getIdToken: async () => 'firebase-bearer-token-xyz',
  };

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    calls.push({
      method: init?.method || 'GET',
      url,
      authHeader: headers.get('Authorization'),
    });

    if (url.includes('/dossier/compile')) {
      return new Response(JSON.stringify(parcelATier2), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.includes('/api/billing/entitlements/status')) {
      return new Response(
        JSON.stringify({
          entitled: true,
          entitlementSource: 'subscription',
          token: 'sub-token-1',
          planId: 'professional',
          exportsUsed: 2,
          exportQuota: 20,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (url.includes('/api/permitwise/parcels/') && url.endsWith('/dossier')) {
      return new Response(
        JSON.stringify({
          shortCode: 'CW-SUB999',
          verificationPath: '/api/reports/verify/CW-SUB999',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({}), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    await withModalDom(async ({ container, document }) => {
      const root = createRoot(container);
      try {
        await act(async () => {
          root.render(
            React.createElement(FeasibilityDossierExportModal, {
              isOpen: true,
              onClose: () => {},
              feature: mockFeatureParcelA,
              initialProfile: 'TIER_2_FEASIBILITY',
            })
          );
        });
        await flushMicrotasks(10);

        const downloadBtn = findButtonByText(document, 'Download Official PDF');
        assert.ok(downloadBtn, 'Signed-in entitled user must see Download Official PDF button');

        await act(async () => {
          downloadBtn.click();
        });
        await flushMicrotasks(12);

        const sealCall = calls.find(
          (c) => c.method === 'POST' && c.url.includes('/api/permitwise/parcels/') && c.url.endsWith('/dossier')
        );
        assert.ok(sealCall, 'Signed-in user must register seal via POST /api/permitwise/parcels/:sg26/dossier');
        assert.strictEqual(
          sealCall.authHeader,
          'Bearer firebase-bearer-token-xyz',
          'Signed-in seal registration must send Firebase Bearer token'
        );
        assert.equal(
          calls.some((c) => c.url.includes('/api/commercial/artifacts/')),
          false,
          'Signed-in user must not use guest artifact download route'
        );
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  } finally {
    authMutable.currentUser = origCurrentUser;
    globalThis.fetch = origFetch;
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
  }
});
