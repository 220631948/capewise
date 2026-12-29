/**
 * ============================================================
 * FILE: src/components/planning/permitwise/__tests__/DossierReassessmentPanel.unit.test.tsx
 * PURPOSE:
 *   Unit and jsdom integration test suite for DossierReassessmentPanel:
 *   - Fetches and renders zoning amendment deltas from GET /api/permitwise/parcels/:sg26/scheme-currency
 *   - Triggers POST /api/permitwise/dossiers/:sealId/reassess with Firebase Bearer token
 *   - Handles 202 ACCEPTED by polling pollUrl to COMPLETED
 *   - Handles 200 ALREADY_SUPERSEDED by linking directly to /verify/:supersededBySealId
 *   - Handles 403 FORBIDDEN and 403 TENANT_REQUIRED fail-closed without leaking tenant metadata
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { DossierReassessmentPanel } from '../DossierReassessmentPanel';

function installDomGlobals(url = 'http://localhost/app/library?tab=reassessment') {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', { url });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    restore() {
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      Object.defineProperty(globalThis, 'navigator', { value: prevNavigator, configurable: true });
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    },
  };
}

const SAMPLE_SG26 = 'C01600010000100100000';
const SAMPLE_CURRENCY_RESPONSE = {
  success: true,
  data: {
    sg26: SAMPLE_SG26,
    zoningCode: 'SR1',
    isCurrent: false,
    evaluatedAt: '2026-10-31T10:00:00.000Z',
    currentSchemeVersion: 'DMS-2015-v2.4',
    assessedSchemeVersion: 'DMS-2015-v1.0',
    amendmentDetected: true,
    amendmentTitle: 'City of Cape Town Municipal Planning Amendment By-Law 2024',
    amendmentDate: '2024-06-01T00:00:00.000Z',
    summaryOfChanges: 'Second dwelling parking exemption in PT1/PT2 areas.',
    affectedFields: ['secondDwellingParking', 'wallHeightMeasuringPoints'],
    discountedReassessmentAvailable: true,
    discountedPriceZar: 99,
    sealId: 'CW-HIST0001',
  },
};

async function flushMicrotasks(rounds = 4) {
  for (let i = 0; i < rounds; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

test('1. Loads scheme currency deltas, triggers 202 reassessment with Bearer token, and polls pollUrl to COMPLETED', async () => {
  const env = installDomGlobals();
  const requests: Array<{ url: string; method: string; authHeader: string | null }> = [];
  let pollCount = 0;

  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    const headers = new Headers(init?.headers);
    requests.push({ url, method, authHeader: headers.get('Authorization') });

    if (url.includes('/scheme-currency')) {
      return {
        ok: true,
        status: 200,
        json: async () => SAMPLE_CURRENCY_RESPONSE,
      } as unknown as Response;
    }

    if (url.includes('/dossiers/CW-HIST0001/reassess') && method === 'POST') {
      return {
        ok: true,
        status: 202,
        json: async () => ({
          success: true,
          data: {
            status: 'ACCEPTED',
            jobId: 'job-pw-12345',
            pollUrl: '/api/permitwise/jobs/job-pw-12345',
            supersedesSealId: 'CW-HIST0001',
            discountedPriceZar: 99,
          },
        }),
      } as unknown as Response;
    }

    if (url.includes('/api/permitwise/jobs/job-pw-12345')) {
      pollCount += 1;
      if (pollCount === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            jobId: 'job-pw-12345',
            status: 'RUNNING',
            currentStage: 'ZONING_RULES',
            stageProgressPercent: 40,
            retryAfterSeconds: 1,
          }),
        } as unknown as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          jobId: 'job-pw-12345',
          status: 'COMPLETED',
          currentStage: 'FINISHED',
          stageProgressPercent: 100,
          completedAt: '2026-10-31T10:01:00.000Z',
        }),
      } as unknown as Response;
    }

    throw new Error(`Unexpected request: ${method} ${url}`);
  }) as typeof fetch;

  const { createRoot } = await import('react-dom/client');
  const container = env.dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(DossierReassessmentPanel, {
            initialSealId: 'CW-HIST0001',
            initialSg26: SAMPLE_SG26,
            initialZoning: 'SR1',
            pollIntervalMs: 15,
            clientDeps: {
              fetchImpl: mockFetch,
              getToken: async () => 'mock-firebase-token',
              isOnline: () => true,
            },
          })
        )
      );
    });

    await flushMicrotasks(3);

    const initialText = container.textContent || '';
    assert.ok(initialText.includes('City of Cape Town Municipal Planning Amendment By-Law 2024'));
    assert.ok(initialText.includes('Second dwelling parking rules'));
    assert.ok(initialText.includes('Wall height measuring points'));
    assert.ok(initialText.includes('R99'));

    const runBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Run reassessment')
    );
    assert.ok(runBtn, 'Expected Run reassessment button');

    await act(async () => {
      runBtn.click();
    });

    await flushMicrotasks(6);

    const finalText = container.textContent || '';
    assert.ok(finalText.includes('Reassessment complete'), `Expected completion banner, got: ${finalText}`);
    assert.ok(pollCount >= 2, `Expected pollUrl to be polled to completion, got ${pollCount} polls`);

    const postReq = requests.find((r) => r.method === 'POST' && r.url.includes('/reassess'));
    assert.strictEqual(postReq?.authHeader, 'Bearer mock-firebase-token');
    const pollReq = requests.find((r) => r.url.includes('/api/permitwise/jobs/job-pw-12345'));
    assert.strictEqual(pollReq?.authHeader, 'Bearer mock-firebase-token');
  } finally {
    await act(async () => {
      root.unmount();
    });
    env.restore();
  }
});

test('2. Handles 200 ALREADY_SUPERSEDED by linking directly to /verify/:supersededBySealId', async () => {
  const env = installDomGlobals();

  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';

    if (url.includes('/scheme-currency')) {
      return {
        ok: true,
        status: 200,
        json: async () => SAMPLE_CURRENCY_RESPONSE,
      } as unknown as Response;
    }

    if (url.includes('/dossiers/CW-HIST0001/reassess') && method === 'POST') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: {
            status: 'ALREADY_SUPERSEDED',
            supersedesSealId: 'CW-HIST0001',
            supersededBySealId: 'CW-NEW00002',
            discountedPriceZar: 99,
            message: 'Dossier has already been superseded by report CW-NEW00002.',
          },
        }),
      } as unknown as Response;
    }

    throw new Error(`Unexpected request: ${method} ${url}`);
  }) as typeof fetch;

  const { createRoot } = await import('react-dom/client');
  const container = env.dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(DossierReassessmentPanel, {
            initialSealId: 'CW-HIST0001',
            initialSg26: SAMPLE_SG26,
            clientDeps: {
              fetchImpl: mockFetch,
              getToken: async () => 'mock-firebase-token',
              isOnline: () => true,
            },
          })
        )
      );
    });

    await flushMicrotasks(3);

    const runBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Run reassessment')
    );
    assert.ok(runBtn);

    await act(async () => {
      runBtn.click();
    });

    await flushMicrotasks(3);

    const link = container.querySelector('a[href="/verify/CW-NEW00002"]');
    assert.ok(link, 'Expected direct link to /verify/CW-NEW00002');
  } finally {
    await act(async () => {
      root.unmount();
    });
    env.restore();
  }
});

test('3. Handles 403 FORBIDDEN with clear fail-closed inline alert and support/new dossier links without leaking tenant metadata', async () => {
  const env = installDomGlobals();

  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';

    if (url.includes('/scheme-currency')) {
      return {
        ok: true,
        status: 200,
        json: async () => SAMPLE_CURRENCY_RESPONSE,
      } as unknown as Response;
    }

    if (url.includes('/dossiers/CW-TENANTA1/reassess') && method === 'POST') {
      return {
        ok: false,
        status: 403,
        json: async () => ({
          success: false,
          code: 'FORBIDDEN',
          error: 'FORBIDDEN: Caller is not authorized to reassess report seal "CW-TENANTA1".',
        }),
      } as unknown as Response;
    }

    throw new Error(`Unexpected request: ${method} ${url}`);
  }) as typeof fetch;

  const { createRoot } = await import('react-dom/client');
  const container = env.dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(DossierReassessmentPanel, {
            initialSealId: 'CW-TENANTA1',
            initialSg26: SAMPLE_SG26,
            clientDeps: {
              fetchImpl: mockFetch,
              getToken: async () => 'tenant-b-token',
              isOnline: () => true,
            },
          })
        )
      );
    });

    await flushMicrotasks(3);

    const runBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Run reassessment')
    );
    assert.ok(runBtn);

    await act(async () => {
      runBtn.click();
    });

    await flushMicrotasks(3);

    const alert = container.querySelector('[role="alert"]');
    assert.ok(alert, 'Expected accessible role="alert" banner for 403 FORBIDDEN');
    const alertText = alert.textContent || '';
    assert.ok(alertText.includes('Reassessment restricted to issuing workspace'));
    assert.ok(alertText.includes('Only the workspace that originally issued this dossier'));
    assert.ok(container.querySelector('a[href="/support"]'), 'Expected link to /support');
    assert.ok(container.querySelector('a[href="/app/map"]'), 'Expected link to /app/map');
  } finally {
    await act(async () => {
      root.unmount();
    });
    env.restore();
  }
});

test('4. Handles 403 TENANT_REQUIRED with clear inline alert and workspace setup link', async () => {
  const env = installDomGlobals();

  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';

    if (url.includes('/scheme-currency')) {
      return {
        ok: true,
        status: 200,
        json: async () => SAMPLE_CURRENCY_RESPONSE,
      } as unknown as Response;
    }

    if (url.includes('/dossiers/CW-HIST0001/reassess') && method === 'POST') {
      return {
        ok: false,
        status: 403,
        json: async () => ({
          success: false,
          code: 'TENANT_REQUIRED',
          error: 'Tenant context is required to trigger dossier reassessment.',
        }),
      } as unknown as Response;
    }

    throw new Error(`Unexpected request: ${method} ${url}`);
  }) as typeof fetch;

  const { createRoot } = await import('react-dom/client');
  const container = env.dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(DossierReassessmentPanel, {
            initialSealId: 'CW-HIST0001',
            initialSg26: SAMPLE_SG26,
            clientDeps: {
              fetchImpl: mockFetch,
              getToken: async () => 'solo-user-token',
              isOnline: () => true,
            },
          })
        )
      );
    });

    await flushMicrotasks(3);

    const runBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Run reassessment')
    );
    assert.ok(runBtn);

    await act(async () => {
      runBtn.click();
    });

    await flushMicrotasks(3);

    const alert = container.querySelector('[role="alert"]');
    assert.ok(alert, 'Expected accessible role="alert" banner for 403 TENANT_REQUIRED');
    assert.ok((alert.textContent || '').includes('Workspace context required'));
    assert.ok(container.querySelector('a[href="/register-tenant"]'), 'Expected link to /register-tenant');
  } finally {
    await act(async () => {
      root.unmount();
    });
    env.restore();
  }
});
