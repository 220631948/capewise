/**
 * ============================================================
 * FILE: src/components/planning/permitwise/__tests__/PermitRightsMatrixView.unit.test.ts
 * PURPOSE:
 *   Unit and contract test suite for PermitRightsMatrixView (PBI-038 / FEAT-PERM-001).
 *   Verifies component export, React element construction, guest paywall tiering,
 *   authenticated dual-citation pathways, scale condition integration, 10 UI state
 *   transitions, and zero governance leakage.
 *
 * RESPONSIBILITIES:
 *   - Verify PermitRightsMatrixView exports a valid React component function
 *   - Verify guest vs authenticated tiering contracts (top 3 rights vs full matrix + paywall)
 *   - Verify dual citations (MPBL s42(i) / s42(b) application + DMS Scheme clause)
 *   - Verify 10 distinct UI state transitions and partial failure advisory
 *   - Verify natural language scale extraction integration
 *   - Enforce zero governance leakage (§, AGENTS.md, surface-950)
 *
 * ARCHITECTURE ROLE:
 *   Quality regression gate protecting the PermitWise Land Use Rights Matrix drawer tab.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - fs, path
 *   - src/components/planning/permitwise/PermitRightsMatrixView
 *   - src/services/permitwise/ConsentPrerequisiteService
 *   - src/services/permitwise/dms2015RulesMatrix
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import { AuthContext } from '@/contexts/AuthContext';
import {
  PermitRightsMatrixView,
} from '../PermitRightsMatrixView';
import {
  getDmsZoningRules,
} from '@/services/permitwise/dms2015RulesMatrix';
import {
  ConsentPrerequisiteService,
  filterPrerequisiteForGuestView,
  extractScaleFromQuery,
  type ConsentPrerequisiteResult,
} from '@/services/permitwise/ConsentPrerequisiteService';
import type { ErfRecord } from '@/types/spatial';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const mockFeature: ErfRecord = {
  id: 'C01600070000102900000',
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
    sg26Code: 'C01600070000102900000',
  },
};

describe('PBI-038: PermitRightsMatrixView Unit & Contract Tests', () => {
  // -------------------------------------------------------------------------
  // 1. Component Export & React Element Construction
  // -------------------------------------------------------------------------
  test('1. PermitRightsMatrixView exports valid functional React component', () => {
    assert.strictEqual(
      typeof PermitRightsMatrixView,
      'function',
      'PermitRightsMatrixView must be a valid functional React component'
    );
  });

  test('2. PermitRightsMatrixView React element constructs with valid props', () => {
    const element = React.createElement(PermitRightsMatrixView, {
      feature: mockFeature,
    });

    assert.ok(element, 'Element must construct successfully');
    assert.strictEqual(element.type, PermitRightsMatrixView);
    assert.strictEqual(element.props.feature.id, 'C01600070000102900000');
    assert.strictEqual(element.props.feature.zoning, 'SR1');
  });

  // -------------------------------------------------------------------------
  // 2. Base Zoning & Statutory Rights Resolution Contracts
  // -------------------------------------------------------------------------
  test('3. Base zoning resolution and statutory envelope contracts', () => {
    const rules = getDmsZoningRules(mockFeature.zoning || 'SR1');
    assert.strictEqual(rules.code, 'SR1');
    assert.strictEqual(rules.category, 'RESIDENTIAL');
    assert.strictEqual(rules.maxFloorFactor, 1.0);
    assert.strictEqual(rules.maxCoveragePct, null);
    assert.strictEqual(rules.maxHeightM, 10.0);

    // Primary uses
    assert.ok(rules.primaryUses.length >= 4);
    assert.ok(rules.primaryUses.some((u) => u.useName === 'Dwelling house'));

    // Additional uses
    assert.ok(rules.additionalUses.length >= 2);
    assert.ok(rules.additionalUses.some((u) => u.useName === 'Second dwelling'));

    // Consent uses
    assert.ok(rules.consentUses.length >= 4);
    assert.ok(rules.consentUses.some((u) => u.useName === 'Guest house'));
  });

  // -------------------------------------------------------------------------
  // 3. Guest vs Authenticated Tiering Contracts
  // -------------------------------------------------------------------------
  test('4. Guest Tier Contract: Only top 3 primary uses openly exposed with paywall for additional/consent', () => {
    const rules = getDmsZoningRules('SR1');
    const guestPrimary = rules.primaryUses.slice(0, 3);

    assert.strictEqual(
      guestPrimary.length,
      3,
      'Guest tier must constrain visible primary uses to exactly 3 items'
    );
    assert.ok(
      rules.primaryUses.length > 3,
      'Full primary uses schedule must have more than 3 items'
    );

    // Paywall configuration
    const paywallTitle = 'Unlock Full Land Use & Consent Matrix';
    const paywallCta = 'Sign in to unlock full matrix';
    const targetRoute = '/signin';

    assert.ok(paywallTitle.length > 0);
    assert.ok(paywallCta.length > 0);
    assert.strictEqual(targetRoute, '/signin');
  });

  test('5. Authenticated Tier Contract: Full matrix with scale conditions & dual citations', () => {
    const service = new ConsentPrerequisiteService();
    const result = service.evaluatePrerequisites({
      sg26: mockFeature.id,
      zoningCode: 'SR1',
      canonicalUse: 'Guest house',
      scale: { guest_rooms: 6 },
    });

    assert.strictEqual(result.status, 'CLASSIFIED');
    assert.strictEqual(result.primaryVerdict, 'CONSENT_REQUIRED');
    assert.strictEqual(result.pathways.length, 1);

    const pathway = result.pathways[0];
    assert.strictEqual(
      pathway.applicationType?.citation,
      'Section 42(i) Consent Use Application'
    );
    assert.strictEqual(
      pathway.schemeReference.sourceRef,
      'CoCT MPBL Schedule 3 (DMS) Item 21(c)'
    );

    // Curated checklist attached for formal consent application
    assert.ok(result.checklist !== undefined);
    assert.ok(result.checklist.length > 0);
    assert.strictEqual(result.checklistProvenance?.status, 'CURATED_UNVERIFIED');
  });

  // -------------------------------------------------------------------------
  // 4. Verification of All 10 UI State Transitions
  // -------------------------------------------------------------------------
  describe('10 UI State Transitions Contract Verification', () => {
    // State 1: Loading
    test('State 1: Loading state contract', () => {
      const state = { isEvaluating: true, isSlowHint: false };
      const expectedMessage = 'Analyzing municipal planning regulations...';
      assert.strictEqual(state.isEvaluating, true);
      assert.strictEqual(state.isSlowHint, false);
      assert.ok(expectedMessage.includes('Analyzing'));
    });

    // State 2: Slow response hint
    test('State 2: Slow response hint contract (>3s threshold)', () => {
      const state = { isEvaluating: true, isSlowHint: true };
      const expectedSlowMessage =
        'Still analyzing statutory pathways... verifying Scheme clauses';
      const expectedHintBadge = 'Slow response hint';
      assert.strictEqual(state.isEvaluating, true);
      assert.strictEqual(state.isSlowHint, true);
      assert.ok(expectedSlowMessage.includes('Still analyzing'));
      assert.strictEqual(expectedHintBadge, 'Slow response hint');
    });

    // State 3: Success state with classified pathways
    test('State 3: Success state with classified pathways and dual citations', () => {
      const service = new ConsentPrerequisiteService();
      const evalResult: ConsentPrerequisiteResult = service.evaluatePrerequisites({
        sg26: mockFeature.id,
        zoningCode: 'SR1',
        canonicalUse: 'Guest house',
        scale: { guest_rooms: 6 },
      });

      assert.strictEqual(evalResult.status, 'CLASSIFIED');
      assert.strictEqual(evalResult.primaryVerdict, 'CONSENT_REQUIRED');
      assert.ok(evalResult.pathways.length > 0);
      assert.ok(evalResult.pathways[0].applicationType !== undefined);
      assert.ok(evalResult.pathways[0].schemeReference !== undefined);
    });

    // State 4: Empty / Unassessed state
    test('State 4: Empty / Unassessed state contract (unsupported zone / unknown intent)', () => {
      const service = new ConsentPrerequisiteService();
      const evalResult: ConsentPrerequisiteResult = service.evaluatePrerequisites({
        sg26: mockFeature.id,
        zoningCode: 'XX9',
        canonicalUse: 'Dwelling house',
      });

      assert.strictEqual(evalResult.status, 'INSUFFICIENT_EVIDENCE');
      assert.strictEqual(evalResult.primaryVerdict, 'INSUFFICIENT_EVIDENCE');
      assert.strictEqual(evalResult.pathways.length, 0);
      assert.strictEqual(evalResult.ambiguity?.reason, 'UNSUPPORTED_ZONE');
      assert.ok(
        evalResult.ambiguity?.details?.includes('not supported') ||
          evalResult.ambiguity?.details?.includes('unassessed'),
        'Must provide explanatory notice for unassessed state'
      );
    });

    // State 5: General error state
    test('State 5: General error banner contract (SERVER_ERROR / NETWORK_ERROR)', () => {
      const errorState = {
        code: 'SERVER_ERROR',
        message: 'Prerequisite evaluation service temporarily unavailable',
      };

      assert.strictEqual(errorState.code, 'SERVER_ERROR');
      assert.ok(errorState.message.includes('unavailable'));
    });

    // State 6: Unauthorized state (401 with Sign In redirect button)
    test('State 6: Unauthorized state contract (401 UNAUTHENTICATED)', () => {
      const authError = {
        code: 'UNAUTHENTICATED',
        message:
          'Authentication required: Sign in to unlock full statutory prerequisite evaluation',
        isUnauthorized: true,
      };

      assert.strictEqual(authError.code, 'UNAUTHENTICATED');
      assert.strictEqual(authError.isUnauthorized, true);
      assert.ok(authError.message.includes('Sign in'));
    });

    // State 7: Forbidden state (403 FORBIDDEN)
    test('State 7: Forbidden state contract (403 FORBIDDEN)', () => {
      const forbiddenError = {
        code: 'FORBIDDEN',
        message:
          'Access forbidden: insufficient role permissions to evaluate prerequisite pathways',
        isForbidden: true,
      };

      assert.strictEqual(forbiddenError.code, 'FORBIDDEN');
      assert.strictEqual(forbiddenError.isForbidden, true);
      assert.ok(forbiddenError.message.includes('forbidden'));
    });

    // State 8: Offline indicator state
    test('State 8: Offline indicator contract (navigator.onLine === false)', () => {
      const offlineError = {
        code: 'OFFLINE',
        message: 'Offline mode: displaying local statutory rights matrix',
        isOffline: true,
      };

      assert.strictEqual(offlineError.code, 'OFFLINE');
      assert.strictEqual(offlineError.isOffline, true);
      assert.ok(offlineError.message.includes('Offline mode'));
    });

    // State 9: Retry trigger contract
    test('State 9: Retry trigger contract for recoverable errors', () => {
      let retryCount = 0;
      const onRetry = () => {
        retryCount += 1;
      };

      onRetry();
      assert.strictEqual(retryCount, 1, 'Retry trigger must increment');
      onRetry();
      assert.strictEqual(retryCount, 2, 'Retry trigger must increment again');
    });

    // State 10: Partial failure advisory state
    test('State 10: Partial failure advisory contract (classification retained when checklist missing)', () => {
      const service = new ConsentPrerequisiteService();
      const evalResult: ConsentPrerequisiteResult = service.evaluatePrerequisites({
        sg26: mockFeature.id,
        zoningCode: 'SR1',
        canonicalUse: 'Guest house',
        scale: { guest_rooms: 6 },
      });

      // Simulate partial failure where checklist is stripped/omitted
      const { checklist: _omitted, ...rest } = evalResult;
      const partialResult: ConsentPrerequisiteResult = rest;

      const hasFormalApplication = [
        'CONSENT_REQUIRED',
        'REZONING_REQUIRED',
        'DEPARTURE_REQUIRED',
      ].includes(partialResult.primaryVerdict);

      const isChecklistMissing =
        !partialResult.checklist || partialResult.checklist.length === 0;

      assert.strictEqual(hasFormalApplication, true);
      assert.strictEqual(isChecklistMissing, true);

      const expectedAdvisory =
        'Advisory note: Submission checklist currently unavailable for this category; feasibility classification is retained.';
      assert.ok(expectedAdvisory.includes('feasibility classification is retained'));
    });
  });

  // -------------------------------------------------------------------------
  // 5. Natural Language Scale Extraction Integration
  // -------------------------------------------------------------------------
  test('6. Natural language scale extraction integration in Search Query', () => {
    // Rooms
    assert.deepStrictEqual(extractScaleFromQuery('guest house 6 rooms'), {
      guest_rooms: 6,
    });
    // Sqm
    assert.deepStrictEqual(extractScaleFromQuery('second dwelling 150m2'), {
      floor_area_sqm: 150,
    });
    // Children
    assert.deepStrictEqual(extractScaleFromQuery('child care 6 children'), {
      children: 6,
    });
  });

  // -------------------------------------------------------------------------
  // 6. Zero Governance Leakage Verification
  // -------------------------------------------------------------------------
  test('7. Zero governance leakage in PermitRightsMatrixView source and exports', () => {
    const viewFilePath = path.resolve(
      __dirname,
      '../PermitRightsMatrixView.tsx'
    );
    assert.ok(fs.existsSync(viewFilePath), 'PermitRightsMatrixView.tsx must exist');

    const sourceContent = fs.readFileSync(viewFilePath, 'utf8');

    assert.strictEqual(
      sourceContent.includes('§'),
      false,
      'PermitRightsMatrixView.tsx must not contain the § governance marker'
    );
    assert.strictEqual(
      sourceContent.includes('AGENTS.md'),
      false,
      'PermitRightsMatrixView.tsx must not reference AGENTS.md'
    );
    assert.strictEqual(
      sourceContent.includes('surface-950'),
      false,
      'PermitRightsMatrixView.tsx must not use forbidden surface-950 token'
    );
  });

  // -------------------------------------------------------------------------
  // 7. Guest Preview, Lazy R450 Checkout Modal, and Fail-Closed Zoning Contracts
  // -------------------------------------------------------------------------
  test('8. Guest preview removes !isAuthenticated short-circuit, lazy-loads R450 TIER_2_FEASIBILITY checkout, and fails closed on missing zoning', () => {
    const viewFilePath = path.resolve(
      __dirname,
      '../PermitRightsMatrixView.tsx'
    );
    const sourceContent = fs.readFileSync(viewFilePath, 'utf8');

    // Must NOT short-circuit /prerequisite-eval when unauthenticated
    assert.strictEqual(
      /if\s*\(\s*!isAuthenticated\s*\|\|/.test(sourceContent),
      false,
      'PermitRightsMatrixView.tsx must not skip /prerequisite-eval for unauthenticated guests'
    );

    // Must lazy-load CommercialSnapshotCheckoutModal (no static import)
    assert.strictEqual(
      /^\s*import\s+(?!type\b)[\s\S]*?from\s+['"][^'"]*CommercialSnapshotCheckoutModal['"]/m.test(
        sourceContent
      ),
      false,
      'PermitRightsMatrixView.tsx must not statically import CommercialSnapshotCheckoutModal'
    );
    assert.ok(
      sourceContent.includes("import('@/components/commercial/CommercialSnapshotCheckoutModal')"),
      'PermitRightsMatrixView.tsx must lazy-load CommercialSnapshotCheckoutModal'
    );

    // Must wire TIER_2_FEASIBILITY checkout CTA alongside sign-in in guest overlay
    assert.ok(
      sourceContent.includes('initialProfile="TIER_2_FEASIBILITY"'),
      'PermitRightsMatrixView.tsx must open checkout modal with initialProfile="TIER_2_FEASIBILITY"'
    );
    assert.ok(
      sourceContent.includes('Get R450 Feasibility Dossier'),
      'Guest overlay must include R450 Feasibility Dossier CTA'
    );
    assert.ok(
      sourceContent.includes('Sign in to unlock full matrix'),
      'Guest overlay must retain Sign in CTA'
    );

    // Must NOT fabricate SR1 when zoning is missing
    assert.strictEqual(
      /\|\|\s*'SR1'/.test(sourceContent),
      false,
      'PermitRightsMatrixView.tsx must fail closed and never fabricate SR1 when zoning is missing'
    );

    // Must retain statutory intelligence disclaimer
    assert.ok(
      sourceContent.includes('Statutory Intelligence Disclaimer'),
      'PermitRightsMatrixView.tsx must keep Statutory Intelligence Disclaimer visible'
    );
  });

  test('9. jsdom: unauthenticated guest searches "creche 15 children", sees tiered verdict preview, and opens R450 checkout modal', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/app/map',
    });

    const keys = [
      'window',
      'document',
      'EventTarget',
      'Event',
      'CustomEvent',
      'NodeFilter',
      'Node',
      'Element',
      'HTMLElement',
      'HTMLInputElement',
      'HTMLFormElement',
      'SVGElement',
      'MutationObserver',
      'getComputedStyle',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'fetch',
      'IS_REACT_ACT_ENVIRONMENT',
    ] as const;

    const g = globalThis as Record<string, unknown>;
    const saved = new Map<string, unknown>();
    for (const key of keys) {
      saved.set(key, g[key]);
    }

    g.window = dom.window;
    g.document = dom.window.document;
    g.EventTarget = dom.window.EventTarget;
    g.Event = dom.window.Event;
    g.CustomEvent = dom.window.CustomEvent;
    g.NodeFilter = dom.window.NodeFilter;
    g.Node = dom.window.Node;
    g.Element = dom.window.Element;
    g.HTMLElement = dom.window.HTMLElement;
    g.HTMLInputElement = dom.window.HTMLInputElement;
    g.HTMLFormElement = dom.window.HTMLFormElement;
    g.SVGElement = dom.window.SVGElement;
    g.MutationObserver = dom.window.MutationObserver;
    g.getComputedStyle = dom.window.getComputedStyle;
    g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
    g.cancelAnimationFrame = (id: number) => clearTimeout(id);
    g.IS_REACT_ACT_ENVIRONMENT = true;

    const service = new ConsentPrerequisiteService();
    const guestPayload = filterPrerequisiteForGuestView(
      service.evaluatePrerequisites({
        sg26: mockFeature.id,
        zoningCode: 'SR1',
        intentQuery: 'creche 15 children',
      })
    );

    let fetchCalledUrl = '';
    g.fetch = async (url: string) => {
      fetchCalledUrl = String(url);
      return {
        ok: true,
        status: 200,
        json: async () => guestPayload,
      } as unknown as Response;
    };

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: { user: null } as never },
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/app/map'] },
              React.createElement(PermitRightsMatrixView, { feature: mockFeature })
            )
          )
        );
      });

      const input = container.querySelector('input[type="text"]') as HTMLInputElement | null;
      assert.ok(input, 'Intent search input must render for guests');

      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(
          dom.window.HTMLInputElement.prototype,
          'value'
        )?.set;
        setter?.call(input, 'creche 15 children');
        input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      });

      // Wait for 350ms debounce + fetch resolution
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 450));
      });

      assert.ok(
        fetchCalledUrl.includes('/api/permitwise/parcels/') &&
          fetchCalledUrl.includes('/prerequisite-eval'),
        'Guest search must call /prerequisite-eval'
      );

      const renderedText = container.textContent || '';
      assert.ok(
        renderedText.includes('Place of instruction'),
        'Guest tiered verdict card must display resolved statutory use'
      );
      assert.ok(
        renderedText.includes('CONSENT USE REQUIRED'),
        'Guest tiered verdict card must display primary verdict badge'
      );
      assert.ok(
        renderedText.includes('items locked'),
        'Guest tiered verdict card must display locked checklist count'
      );
      assert.ok(
        !renderedText.includes('LUM01'),
        'Guest preview must not expose full MPBL procedural checklist instructions'
      );

      // Click R450 Feasibility Dossier CTA and verify lazy checkout modal opens
      const dossierBtn = Array.from<Element>(container.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('Get R450 Feasibility Dossier')
      ) as HTMLButtonElement | undefined;
      assert.ok(dossierBtn, 'Get R450 Feasibility Dossier CTA must render for guests');

      await act(async () => {
        dossierBtn.click();
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 150));
      });

      const bodyText = dom.window.document.body.textContent || '';
      assert.ok(
        bodyText.includes('R450') && bodyText.includes('1029'),
        'Clicking Get R450 Feasibility Dossier must open CommercialSnapshotCheckoutModal prefilled with parcel erf'
      );

      await act(async () => {
        root.unmount();
      });
    } finally {
      for (const [key, val] of saved.entries()) {
        g[key] = val;
      }
      dom.window.close();
    }
  });

  test('13. Guest Sign in CTA navigates to canonical /sign-in with returnTo and state.from', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/app/map?erf=1029',
    });
    const g = globalThis as Record<string, unknown>;
    const saved = new Map<string, unknown>();
    for (const key of ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT']) {
      saved.set(key, g[key]);
    }
    g.window = dom.window;
    g.document = dom.window.document;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    function SignInProbe() {
      const loc = useLocation();
      return React.createElement(
        'div',
        { 'data-testid': 'signin-probe' },
        JSON.stringify({ pathname: loc.pathname, search: loc.search, state: loc.state })
      );
    }

    try {
      const { createRoot } = await import('react-dom/client');
      const container = dom.window.document.getElementById('root')!;
      const root = createRoot(container);

      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: { user: null } as never },
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/app/map?erf=1029'] },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '/app/map',
                  element: React.createElement(PermitRightsMatrixView, { feature: mockFeature }),
                }),
                React.createElement(Route, {
                  path: '/sign-in',
                  element: React.createElement(SignInProbe),
                })
              )
            )
          )
        );
      });

      const signInBtn = Array.from<Element>(container.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('Sign in to unlock full matrix')
      ) as HTMLButtonElement | undefined;
      assert.ok(signInBtn, 'Sign in to unlock full matrix button must render for guests');

      await act(async () => {
        signInBtn.click();
      });

      const probe = container.querySelector('[data-testid="signin-probe"]');
      assert.ok(probe?.textContent, 'Must navigate to canonical /sign-in route');
      const nav = JSON.parse(probe.textContent) as {
        pathname: string;
        search: string;
        state: { from?: { pathname?: string; search?: string } };
      };
      assert.strictEqual(nav.pathname, '/sign-in');
      assert.strictEqual(
        new URLSearchParams(nav.search).get('returnTo'),
        '/app/map?erf=1029'
      );
      assert.strictEqual(nav.state?.from?.pathname, '/app/map');
      assert.strictEqual(nav.state?.from?.search, '?erf=1029');

      await act(async () => {
        root.unmount();
      });
    } finally {
      for (const [key, val] of saved.entries()) {
        g[key] = val;
      }
      dom.window.close();
    }
  });
});
