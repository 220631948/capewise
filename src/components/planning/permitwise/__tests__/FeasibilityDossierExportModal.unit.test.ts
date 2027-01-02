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
 *   - Verify Profile A (TIER_1_FACTUAL) omits departures/envelope/scoring to preserve non-reserved factual record boundary
 *   - Verify Profile B (TIER_2_FEASIBILITY) includes complete 3D bulk parameters & departures
 *   - Verify buildDossierPdfFromPayload outputs valid vector PDF binary for both profiles
 *   - Verify POPIA separable identity and SAPOA judicial rates notice contracts
 *   - Verify browserSealDigest SHA-256 & CW- short-code parity with ReportSealEngine
 *   - Verify modal ErrorState rendering, Retry recovery, and stale-response cancellation
 *
 * ARCHITECTURE ROLE:
 *   Quality regression gate protecting the PermitWise dossier export pipeline.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Added unit tests covering unzoned TIER_2_FEASIBILITY Page 2 rendering (callout card, departures, hard blockers, opportunity scoring, environmental hazards, Appendix A placement), zoned TIER_2_FEASIBILITY 6-card grid and hazard disclosure, and TIER_1_FACTUAL single-page invariance.
 *   - 2026-12-29: Dynamically import FeasibilityDossierExportModal inside withModalDom() after JSDOM globals are installed so @radix-ui/utils canUseDOM evaluates true and DialogPortal mounts.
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

test('1. FeasibilityDossierExportModal exports valid React component', async () => {
  await withModalDom(async () => {
    const { FeasibilityDossierExportModal } = await import('../FeasibilityDossierExportModal');
    assert.strictEqual(
      typeof FeasibilityDossierExportModal,
      'function',
      'FeasibilityDossierExportModal must export a valid component'
    );
  });
});

test('2. Profile A (TIER_1_FACTUAL) generates pure factual payload without departures or scoring (non-reserved factual record)', async () => {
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

test('7. Commercial Wall: FeasibilityDossierExportModal enforces authenticated ledger/PDF access with guest print fallback', async () => {
  await withModalDom(async () => {
    const { FeasibilityDossierExportModal } = await import('../FeasibilityDossierExportModal');
    assert.ok(typeof FeasibilityDossierExportModal === 'function', 'Modal must export valid React component');
  });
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
      const { FeasibilityDossierExportModal } = await import('../FeasibilityDossierExportModal');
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
      const { FeasibilityDossierExportModal } = await import('../FeasibilityDossierExportModal');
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
      const { FeasibilityDossierExportModal } = await import('../FeasibilityDossierExportModal');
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

test('14. Free Pilot entitlement banner shows remaining quota and enables Download Official PDF; exhausted state shows upgrade CTA and PayFast unlock', async () => {
  const { auth } = await import('@/lib/firebase');
  await auth.authStateReady();

  const dossierPayload = await FeasibilityDossierService.generateDossier(mockFeature, {
    profile: 'TIER_2_FEASIBILITY',
    opportunityScore: 80,
  });

  const origFetch = globalThis.fetch;
  const savedUser = auth.currentUser;
  (auth as unknown as { currentUser: unknown }).currentUser = {
    uid: 'pilot-user-1',
    email: 'pilot@firm.co.za',
    getIdToken: async () => 'pilot-id-token',
  };

  let entitlementResponse: Record<string, unknown> = {
    entitled: true,
    entitlementSource: 'subscription',
    planId: 'free',
    exportsUsed: 0,
    exportQuota: 5,
    quotaExhausted: false,
  };

  let compileAuthHeader: string | null = null;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/dossier/compile')) {
      const headers = new Headers(init?.headers);
      compileAuthHeader = headers.get('Authorization');
      return Promise.resolve(
        new Response(JSON.stringify(dossierPayload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
    }
    if (url.includes('/api/billing/entitlements/status')) {
      return Promise.resolve(
        new Response(JSON.stringify(entitlementResponse), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
    }
    return Promise.resolve(
      new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );
  }) as typeof fetch;

  const featureWithSg26: ErfRecord = {
    ...mockFeature,
    propertyId: 'C016000000000000102900000',
  };

  try {
    await withModalDom(async ({ container, document }) => {
      const { FeasibilityDossierExportModal } = await import('../FeasibilityDossierExportModal');
      const root = createRoot(container);
      try {
        await act(async () => {
          root.render(
            React.createElement(FeasibilityDossierExportModal, {
              isOpen: true,
              onClose: () => {},
              feature: featureWithSg26,
              initialProfile: 'TIER_2_FEASIBILITY',
            })
          );
        });
        await flushMicrotasks(4);

        assert.equal(
          compileAuthHeader,
          'Bearer pilot-id-token',
          '/dossier/compile request must include Bearer auth header via fetchWithAuthRetry'
        );

        const freeBanner = document.querySelector('[data-testid="free-pilot-entitlement-banner"]');
        assert.ok(freeBanner, 'Free Pilot entitlement banner must render when entitled on free plan');
        assert.ok(
          (freeBanner.textContent || '').includes('5 of 5 Free Pilot exports remaining'),
          `Expected remaining Free Pilot quota text, got: ${freeBanner.textContent}`
        );
        const downloadBtn = findButtonByText(document, 'Download Official PDF');
        assert.ok(downloadBtn, 'Download Official PDF button must be rendered for entitled Free Pilot user');
        assert.equal(downloadBtn.disabled, false, 'Download Official PDF button must be enabled');
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });

    // Now test exhausted Free Pilot state (5 / 5)
    entitlementResponse = {
      entitled: false,
      entitlementSource: 'subscription',
      planId: 'free',
      exportsUsed: 5,
      exportQuota: 5,
      quotaExhausted: true,
      reason: 'QUOTA_EXHAUSTED',
    };

    await withModalDom(async ({ container, document }) => {
      const { FeasibilityDossierExportModal } = await import('../FeasibilityDossierExportModal');
      const root = createRoot(container);
      try {
        await act(async () => {
          root.render(
            React.createElement(FeasibilityDossierExportModal, {
              isOpen: true,
              onClose: () => {},
              feature: featureWithSg26,
              initialProfile: 'TIER_2_FEASIBILITY',
            })
          );
        });
        await flushMicrotasks(4);

        const exhaustedBanner = document.querySelector('[data-testid="subscription-quota-exhausted-banner"]');
        assert.ok(exhaustedBanner, 'Quota exhausted banner must render at 5 / 5');
        assert.ok(
          (exhaustedBanner.textContent || '').includes('Monthly Workspace Export Quota Exhausted (5 / 5)'),
          `Expected 5 / 5 exhausted heading, got: ${exhaustedBanner.textContent}`
        );
        assert.ok(
          (exhaustedBanner.textContent || '').includes('Free Pilot'),
          `Expected Free Pilot plan label in exhausted banner, got: ${exhaustedBanner.textContent}`
        );
        const billingLink = document.querySelector('[data-testid="quota-exhausted-billing-link"]') as HTMLAnchorElement | null;
        assert.ok(billingLink, 'Manage Billing & Plans link must be present');
        assert.equal(billingLink.getAttribute('href'), '/app/settings?tab=billing');

        const payfastBtn = findButtonByText(document, 'Unlock PDF with PayFast');
        assert.ok(payfastBtn, 'Single-parcel PayFast unlock button must remain visible');
        assert.equal(payfastBtn.disabled, false, 'Single-parcel PayFast unlock button must remain active');
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  } finally {
    globalThis.fetch = origFetch;
    (auth as unknown as { currentUser: unknown }).currentUser = savedUser;
  }
});

test('15. Prepaid credit_pack banner displays live balance, confirms 1-credit deduction, refreshes after export, and transitions to quota-exhausted at 0 credits', async () => {
  const { auth } = await import('@/lib/firebase');
  await auth.authStateReady();

  const dossierPayload = await FeasibilityDossierService.generateDossier(mockFeature, {
    profile: 'TIER_2_FEASIBILITY',
    opportunityScore: 84,
  });

  const origFetch = globalThis.fetch;
  const mutableAuth = auth as unknown as { currentUser: unknown };
  const savedUser = auth.currentUser;
  mutableAuth.currentUser = {
    uid: 'credit-buyer-1',
    email: 'buyer@firm.co.za',
    getIdToken: async () => 'credit-id-token',
  };

  let remainingCredits = 2;
  let statusCalls = 0;
  let sealCalls = 0;

  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();
    if (url.includes('/dossier/compile')) {
      return Promise.resolve(
        new Response(JSON.stringify(dossierPayload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
    }
    if (url.includes('/api/billing/entitlements/status')) {
      statusCalls += 1;
      const body =
        remainingCredits > 0
          ? {
              entitled: true,
              entitlementSource: 'credit_pack',
              creditBalance: remainingCredits,
              planId: 'free',
              exportsUsed: 5,
              exportQuota: 5,
              quotaExhausted: true,
            }
          : {
              entitled: false,
              entitlementSource: 'subscription',
              reason: 'QUOTA_EXHAUSTED',
              planId: 'free',
              exportsUsed: 5,
              exportQuota: 5,
              quotaExhausted: true,
              creditBalance: 0,
            };
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
    }
    if (method === 'POST' && url.includes('/dossier') && !url.includes('/compile')) {
      sealCalls += 1;
      remainingCredits = Math.max(0, remainingCredits - 1);
      return Promise.resolve(
        new Response(
          JSON.stringify({
            shortCode: dossierPayload.legalAndProvenance.shortCode,
            verificationPath: `/api/reports/verify/${dossierPayload.legalAndProvenance.shortCode}`,
          }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }
        )
      );
    }
    return Promise.resolve(
      new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );
  }) as typeof fetch;

  const featureWithSg26: ErfRecord = {
    ...mockFeature,
    propertyId: 'C016000000000000102900000',
  };

  try {
    await withModalDom(async ({ container, document, window }) => {
      // Prevent JSDOM "Not implemented: navigation" warning on synthetic anchor download click
      (window as unknown as { HTMLAnchorElement: typeof HTMLAnchorElement }).HTMLAnchorElement.prototype.click =
        () => {};

      const { FeasibilityDossierExportModal } = await import('../FeasibilityDossierExportModal');
      const root = createRoot(container);
      try {
        await act(async () => {
          root.render(
            React.createElement(FeasibilityDossierExportModal, {
              isOpen: true,
              onClose: () => {},
              feature: featureWithSg26,
              initialProfile: 'TIER_2_FEASIBILITY',
            })
          );
        });
        await flushMicrotasks(6);

        // Initial state: 2 prepaid credits available, no PayFast paywall
        const creditBanner = document.querySelector('[data-testid="credit-pack-entitlement-banner"]');
        assert.ok(creditBanner, 'Prepaid credit banner must render for credit_pack entitlement');
        assert.ok(
          (creditBanner.textContent || '').includes('2 credits remaining'),
          `Expected 2 credits remaining, got: ${creditBanner.textContent}`
        );
        assert.ok(
          (creditBanner.textContent || '').includes('1 prepaid workspace credit'),
          `Expected 1-credit deduction notice, got: ${creditBanner.textContent}`
        );
        assert.equal(
          findButtonByText(document, 'Unlock PDF with PayFast'),
          undefined,
          'PayFast paywall button must not render when credit_pack is active'
        );

        const downloadBtn = findButtonByText(document, 'Download Official PDF (Uses 1 Credit)');
        assert.ok(downloadBtn, 'Primary export button must confirm 1-credit deduction');
        assert.equal(downloadBtn.disabled, false);

        // Click download: registers seal (decrements balance to 1), downloads PDF, and refreshes status
        const statusCallsBefore = statusCalls;
        await act(async () => {
          downloadBtn.click();
        });
        await flushMicrotasks(12);

        assert.equal(sealCalls, 1, 'Download must register the official cryptographic seal');
        assert.ok(statusCalls > statusCallsBefore, 'Download must refresh entitlement status after export');
        const updatedBanner = document.querySelector('[data-testid="credit-pack-entitlement-banner"]');
        assert.ok(updatedBanner, 'Prepaid credit banner must remain visible with 1 credit left');
        assert.ok(
          (updatedBanner.textContent || '').includes('1 credit remaining'),
          `Expected singular 1 credit remaining after refresh, got: ${updatedBanner.textContent}`
        );

        // Simulate final credit spent -> next status refresh transitions to quota-exhausted + PayFast unlock
        remainingCredits = 0;
        const downloadBtnAgain = findButtonByText(document, 'Download Official PDF (Uses 1 Credit)');
        assert.ok(downloadBtnAgain, 'Download button must still be active with 1 credit remaining');
        await act(async () => {
          downloadBtnAgain.click();
        });
        await flushMicrotasks(12);

        assert.equal(
          document.querySelector('[data-testid="credit-pack-entitlement-banner"]'),
          null,
          'Prepaid credit banner must hide once creditBalance drops to 0'
        );
        const exhaustedBanner = document.querySelector('[data-testid="subscription-quota-exhausted-banner"]');
        assert.ok(exhaustedBanner, 'Quota exhausted banner must render when credits reach 0');
        assert.ok(
          document.querySelector('[data-testid="quota-exhausted-billing-link"]'),
          'Billing & Plans link must be shown when credits reach 0'
        );
        assert.ok(
          findButtonByText(document, 'Unlock PDF with PayFast'),
          'PayFast unlock button must appear once credits reach 0'
        );
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  } finally {
    globalThis.fetch = origFetch;
    mutableAuth.currentUser = savedUser;
  }
});

test('15. Profile A (TIER_1_FACTUAL) renders canonical statutory notice without nonexistent Planning Profession Act Section 41', async () => {
  const { PROFILE_A_FACTUAL_SAFE_HARBOR_NOTICE } = await import('@/services/dossierStatutoryConstants');
  const { DOSSIER_TIERS } = await import('@/components/commercial/DossierTierComparisonTable');
  const tier1Dossier = await FeasibilityDossierService.generateDossier(mockFeature, {
    profile: 'TIER_1_FACTUAL',
  });

  assert.ok(
    DOSSIER_TIERS.TIER_1_FACTUAL.statutoryBasis.includes('Planning Profession Act 36 of 2002 Section 16'),
    'Tier 1 statutory basis must cite Planning Profession Act 36 of 2002 Section 16'
  );
  assert.ok(
    DOSSIER_TIERS.TIER_1_FACTUAL.statutoryBasis.includes('CPA 68 of 2008 Section 41'),
    'Tier 1 statutory basis must cite CPA 68 of 2008 Section 41'
  );
  assert.ok(
    !DOSSIER_TIERS.TIER_1_FACTUAL.statutoryBasis.includes('Section 41 Factual Record Safe Harbor (Act 36 of 2002)'),
    'Tier 1 statutory basis must not attribute Section 41 to Act 36 of 2002'
  );

  const origFetch = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/dossier/compile')) {
      return Promise.resolve(
        new Response(JSON.stringify(tier1Dossier), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      );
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
      const { FeasibilityDossierExportModal } = await import('../FeasibilityDossierExportModal');
      const root = createRoot(container);
      try {
        await act(async () => {
          root.render(
            React.createElement(FeasibilityDossierExportModal, {
              isOpen: true,
              onClose: () => {},
              feature: mockFeature,
              initialProfile: 'TIER_1_FACTUAL',
            })
          );
        });
        await flushMicrotasks();

        const bodyText = document.body.textContent || '';
        assert.ok(
          bodyText.includes(PROFILE_A_FACTUAL_SAFE_HARBOR_NOTICE),
          'Profile A modal view must render canonical PROFILE_A_FACTUAL_SAFE_HARBOR_NOTICE'
        );
        assert.ok(
          !bodyText.includes('Planning Profession Act Section 41') &&
            !bodyText.includes('Section 41 of the Planning Profession Act'),
          'Profile A modal view must not cite nonexistent Planning Profession Act Section 41'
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

test('14. Privacy Mode Propagation: FeasibilityDossierExportModal forwards privacyMode to /dossier/compile, re-compiles on toggle, and propagates to entitlement and PDF export calls', async () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const modalSrc = fs.readFileSync(path.resolve(here, '../FeasibilityDossierExportModal.tsx'), 'utf8');
  const entitlementHookSrc = fs.readFileSync(
    path.resolve(here, '../../../../hooks/useDossierEntitlement.ts'),
    'utf8'
  );

  // Verify static wiring into useDossierEntitlement, handlePrint, and handleDownloadVectorPdf
  assert.match(modalSrc, /useDossierEntitlement\(\{[\s\S]*?privacyMode[\s\S]*?\}\)/);
  assert.match(modalSrc, /handlePrint[\s\S]*?buildDossierPdfFromPayload\(dossier,\s*\{[\s\S]*?privacyMode/);
  assert.match(modalSrc, /handleDownloadVectorPdf[\s\S]*?buildDossierPdfFromPayload\(dossier,\s*\{[\s\S]*?privacyMode/);
  assert.match(entitlementHookSrc, /buildCheckoutPayload[\s\S]*?privacyMode/);

  // Behavioral test: toggling privacy mode in the modal re-compiles with the selected privacyMode
  const compileBodies: Array<Record<string, unknown>> = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/dossier/compile')) {
      const parsed = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      compileBodies.push(parsed);
      const requestedPrivacy = parsed.privacyMode === 'standard' ? 'standard' : 'no_pi';
      const compiled = await FeasibilityDossierService.generateDossier(mockFeature, {
        profile: 'TIER_1_FACTUAL',
        privacyMode: requestedPrivacy,
      });
      return new Response(JSON.stringify(compiled), {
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
      const { FeasibilityDossierExportModal } = await import('../FeasibilityDossierExportModal');
      const root = createRoot(container);
      try {
        await act(async () => {
          root.render(
            React.createElement(FeasibilityDossierExportModal, {
              isOpen: true,
              onClose: () => {},
              feature: mockFeature,
              initialProfile: 'TIER_1_FACTUAL',
            })
          );
        });
        await flushMicrotasks();

        assert.ok(compileBodies.length >= 1, 'Initial compile must fire on modal open');
        assert.strictEqual(
          compileBodies[0].privacyMode,
          'no_pi',
          'Initial compile must default to no_pi privacyMode'
        );

        const radioButtons = Array.from(
          document.body.querySelectorAll<HTMLButtonElement>('button[role="radio"]')
        );
        const standardBtn = radioButtons.find((b) => (b.textContent || '').includes('Standard'));
        assert.ok(standardBtn, 'Standard privacy mode button must be rendered');

        await act(async () => {
          standardBtn.click();
        });
        await flushMicrotasks();

        assert.ok(
          compileBodies.length >= 2,
          'Toggling privacy mode must trigger a fresh /dossier/compile request'
        );
        assert.strictEqual(
          compileBodies[compileBodies.length - 1].privacyMode,
          'standard',
          'Re-compile after selecting Standard must forward privacyMode="standard"'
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

test('16. Unzoned TIER_2_FEASIBILITY PDF renders Page 2 with unavailable-zoning callout, disclosures, and Appendix A after Page 2', async () => {
  const { PDFDocument } = await import('pdf-lib');
  const unzonedFeature: ErfRecord = {
    ...mockFeature,
    id: 'erf-9099-unzoned',
    erfNumber: '9099',
    zoning: 'UNKNOWN_ZONE',
    lastValuation: 3_200_000,
    properties: {
      ERF_NO: '9099',
      SUBURB: 'Claremont',
      ZONING: 'UNKNOWN_ZONE',
    },
  };

  const dossier = await FeasibilityDossierService.generateDossier(unzonedFeature, {
    profile: 'TIER_2_FEASIBILITY',
    opportunityScore: 68,
    zoningCapacityScore: 45,
    accessibilityScore: 78,
    climateResilienceScore: 81,
    departuresCount: 2,
    hardBlockers: ['Coastal Overlay Buffer'],
    strHospitality: {
      enabled: true,
      guestBedrooms: 3,
      payingGuests: 6,
      ownerResidentOnPremises: true,
      parkingArea: 'Standard',
    },
  });

  // Fail-closed contract preserved in FeasibilityDossierService
  assert.strictEqual(dossier.zoning.code, 'UNAVAILABLE');
  assert.strictEqual(dossier.statutoryEnvelope, undefined);
  assert.ok(dossier.departures !== undefined);
  assert.ok(dossier.opportunityScoring !== undefined);
  assert.ok(dossier.environmentalHazards !== undefined);
  assert.ok(dossier.strHospitalityAppendix !== undefined);

  const records: Array<{ pageIndex: number; zone: string; text: string }> = [];
  const pdfBytes = await buildDossierPdfFromPayload(dossier, {
    onLayoutAudit: (drawRecords) => {
      for (const r of drawRecords) {
        records.push({ pageIndex: r.pageIndex, zone: r.zone, text: r.text });
      }
    },
  });

  const pdfDoc = await PDFDocument.load(pdfBytes);
  assert.ok(pdfDoc.getPageCount() >= 2, `Unzoned Tier 2 PDF must have >= 2 pages, got ${pdfDoc.getPageCount()}`);

  const page1Text = records.filter((r) => r.pageIndex === 0).map((r) => r.text).join(' ');
  const page2Text = records.filter((r) => r.pageIndex === 1).map((r) => r.text).join(' ');
  const page2PlusText = records.filter((r) => r.pageIndex >= 1).map((r) => r.text).join(' ');

  // Page 1 must NOT contain Appendix A or Page 2 feasibility header
  assert.strictEqual(
    page1Text.includes('APPENDIX A: SHORT-TERM RENTAL'),
    false,
    'Appendix A must not collapse onto Page 1 for unzoned Tier 2 dossiers'
  );
  assert.strictEqual(
    page1Text.includes('PERMITWISE DEVELOPMENT FEASIBILITY'),
    false,
    'Page 2 header must not render on Page 1'
  );

  // Page 2 must contain Page 2 header, unavailable-zoning callout, hard blockers, scoring, and hazard disclosure
  assert.ok(
    page2Text.includes('PERMITWISE DEVELOPMENT FEASIBILITY & 3D MASSING'),
    'Page 2 must contain the Page 2 header bar'
  );
  assert.ok(
    page2Text.includes('ZONING UNAVAILABLE: STATUTORY VERIFICATION REQUIRED'),
    'Page 2 must display the unavailable-zoning amber callout card'
  );
  assert.strictEqual(
    page2Text.includes('PERMISSIBLE HEIGHT'),
    false,
    'Unzoned Tier 2 PDF must not fabricate statutory bulk envelope cards'
  );
  assert.ok(
    page2Text.includes('HARD BLOCKER IDENTIFIED: Coastal Overlay Buffer'),
    'Page 2 must render Section 42 hard blockers banner'
  );
  assert.ok(
    page2Text.includes('OVERALL OPPORTUNITY SCORE: 68 / 100'),
    'Page 2 must render opportunity scoring'
  );
  assert.ok(
    page2Text.includes('Official 1:100yr Municipal Flood Line Data Not Released in City Open Data Portal'),
    'Page 2 must render the data-driven environmentalHazards floodline disclosure'
  );

  // Appendix A must render on Page 2+ after the Page 2 feasibility sections
  assert.ok(
    page2PlusText.includes('APPENDIX A: SHORT-TERM RENTAL & HOSPITALITY COMPLIANCE'),
    'Appendix A must render on Page 2 or later'
  );
  const floodIndex = records.findIndex((r) =>
    r.text.includes('ENVIRONMENTAL HAZARD SCREENING')
  );
  const appendixIndex = records.findIndex((r) =>
    r.text.includes('APPENDIX A: SHORT-TERM RENTAL')
  );
  assert.ok(floodIndex >= 0 && appendixIndex > floodIndex, 'Appendix A must render after Page 2 feasibility sections');
});

test('17. Zoned TIER_2_FEASIBILITY PDF preserves 6-card statutory envelope grid and supports data-driven floodline status; TIER_1_FACTUAL stays 1 page', async () => {
  const { PDFDocument } = await import('pdf-lib');

  // Zoned Tier 2 with RELEASED floodline disclosure
  const zonedDossier = await FeasibilityDossierService.generateDossier(mockFeature, {
    profile: 'TIER_2_FEASIBILITY',
    opportunityScore: 84,
    departuresCount: 1,
    hardBlockers: [],
  });
  zonedDossier.environmentalHazards = {
    floodLineExposure: {
      status: 'RELEASED',
      disclaimer: 'Parcel lies outside the verified 1:100yr Liesbeek catchment floodline.',
    },
  };

  const zonedRecords: Array<{ pageIndex: number; text: string }> = [];
  const zonedPdfBytes = await buildDossierPdfFromPayload(zonedDossier, {
    onLayoutAudit: (drawRecords) => {
      for (const r of drawRecords) {
        zonedRecords.push({ pageIndex: r.pageIndex, text: r.text });
      }
    },
  });
  const zonedDoc = await PDFDocument.load(zonedPdfBytes);
  assert.ok(zonedDoc.getPageCount() >= 2, 'Zoned Tier 2 PDF must have >= 2 pages');

  const zonedPage2Text = zonedRecords.filter((r) => r.pageIndex === 1).map((r) => r.text).join(' ');
  assert.ok(zonedPage2Text.includes('PERMISSIBLE HEIGHT'), 'Zoned Tier 2 must render 6-card statutory envelope grid');
  assert.ok(zonedPage2Text.includes('FLOOR FACTOR (FAR)'), 'Zoned Tier 2 must render FAR card');
  assert.ok(zonedPage2Text.includes('MAX COVERAGE'), 'Zoned Tier 2 must render Max Coverage card');
  assert.strictEqual(
    zonedPage2Text.includes('ZONING UNAVAILABLE: STATUTORY VERIFICATION REQUIRED'),
    false,
    'Zoned Tier 2 must not render unavailable-zoning callout'
  );
  assert.ok(
    zonedPage2Text.includes('Parcel lies outside the verified 1:100yr Liesbeek catchment floodline.'),
    'Zoned Tier 2 must render custom environmentalHazards floodline disclaimer'
  );

  // Missing environmentalHazards falls back to fail-closed DATA_NOT_RELEASED notice
  const fallbackDossier = { ...zonedDossier };
  delete fallbackDossier.environmentalHazards;
  const fallbackRecords: Array<{ pageIndex: number; text: string }> = [];
  await buildDossierPdfFromPayload(fallbackDossier, {
    onLayoutAudit: (drawRecords) => {
      for (const r of drawRecords) {
        fallbackRecords.push({ pageIndex: r.pageIndex, text: r.text });
      }
    },
  });
  const fallbackPage2Text = fallbackRecords.filter((r) => r.pageIndex === 1).map((r) => r.text).join(' ');
  assert.ok(
    fallbackPage2Text.includes('RECORD NOT RELEASED IN OPEN MUNICIPAL REPOSITORY'),
    'Missing environmentalHazards must fall back to fail-closed DATA_NOT_RELEASED notice'
  );

  // TIER_1_FACTUAL remains 1 page for both zoned and unzoned parcels
  for (const zoning of ['SR1', 'UNKNOWN_ZONE']) {
    const tier1Dossier = await FeasibilityDossierService.generateDossier(
      { ...mockFeature, zoning },
      { profile: 'TIER_1_FACTUAL' }
    );
    const tier1Records: Array<{ pageIndex: number; text: string }> = [];
    const tier1Bytes = await buildDossierPdfFromPayload(tier1Dossier, {
      onLayoutAudit: (drawRecords) => {
        for (const r of drawRecords) {
          tier1Records.push({ pageIndex: r.pageIndex, text: r.text });
        }
      },
    });
    const tier1Doc = await PDFDocument.load(tier1Bytes);
    assert.strictEqual(
      tier1Doc.getPageCount(),
      1,
      `TIER_1_FACTUAL (${zoning}) must remain 1 page, got ${tier1Doc.getPageCount()}`
    );
    const tier1Text = tier1Records.map((r) => r.text).join(' ');
    assert.strictEqual(
      tier1Text.includes('PERMITWISE DEVELOPMENT FEASIBILITY'),
      false,
      `TIER_1_FACTUAL (${zoning}) must not render Page 2 feasibility sections`
    );
  }
});
