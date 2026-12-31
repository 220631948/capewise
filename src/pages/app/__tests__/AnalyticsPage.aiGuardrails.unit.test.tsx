/**
 * ============================================================
 * FILE: src/pages/app/__tests__/AnalyticsPage.aiGuardrails.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying AnalyticsPage renders honest demo labeling on static
 *   regional charts, a single SPA link to /app/suburbs on the Embedded AI
 *   Analyst card, and never emits legacy GV2022 or Settings API key copy.
 *
 * RESPONSIBILITIES:
 *   - Verify AnalyticsPage renders SEED DATA — DEMO labeling for static charts
 *   - Verify Embedded AI Analyst card provides a single SPA link to /app/suburbs
 *   - Verify legacy ungrounded GV2022 dataset and Settings API key strings are absent
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite complementing AnalyticsPage.liveBrief.unit.test.tsx.
 *
 * KEY ELEMENTS:
 *   - Static markup guardrails test for AnalyticsPage
 *
 * DEPENDENCIES:
 *   - react, react-dom/server, jsdom, node:test, node:assert/strict
 *   - ../AnalyticsPage, @/contexts/useProfile
 *
 * DATA FLOW:
 *   Input: AnalyticsPage rendered with mocked ProfileContext
 *   Output: HTML assertions on badges, live navigation links, and copy hygiene
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Updated guardrails suite after merging live spatial brief
 *     grounding (#1726) from master so both live-brief and navigation-link
 *     guarantees remain covered without conflicting mocks.
 * ============================================================
 */

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import test from 'node:test';
import { ProfileContext } from '@/contexts/useProfile';

const mockProfileContext = {
  profile: {
    uid: 'test-analyst',
    email: 'analyst@capewise.test',
    displayName: 'Test Analyst',
    role: 'standard_user' as const,
    tenantId: 'tenant-test',
  },
  loading: false,
  error: null,
  refreshProfile: async () => {},
} as unknown as React.ContextType<typeof ProfileContext>;

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
  });
  const g = globalThis as Record<string, unknown>;
  const saved: Record<string, unknown> = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    SVGElement: g.SVGElement,
    Node: g.Node,
    ResizeObserver: g.ResizeObserver,
    localStorage: g.localStorage,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    getComputedStyle: g.getComputedStyle,
  };

  class MockResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.SVGElement = dom.window.SVGElement;
  g.Node = dom.window.Node;
  g.ResizeObserver = MockResizeObserver;
  g.localStorage = dom.window.localStorage;
  g.requestAnimationFrame = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0) as unknown as number;
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);

  return {
    cleanup: () => {
      for (const [key, value] of Object.entries(saved)) {
        g[key] = value;
      }
      dom.window.close();
    },
  };
}

test('AnalyticsPage retains SEED DATA — DEMO chart badge, live Suburbs link, and clean copy', async () => {
  const { cleanup } = setupDom();
  try {
    const { AnalyticsPage } = await import('../AnalyticsPage');
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          ProfileContext.Provider,
          { value: mockProfileContext },
          React.createElement(AnalyticsPage),
        ),
      ),
    );

    assert.ok(html.includes('SEED DATA — DEMO'), 'Page header must include SEED DATA — DEMO badge for static charts');
    assert.ok(html.includes('Live Spatial Brief'), 'Embedded AI Analyst must advertise live spatial brief');
    assert.ok(html.includes('href="/app/suburbs"'), 'Embedded AI Analyst must link to /app/suburbs');
    assert.ok(
      !html.includes('href="/app/areas"'),
      'Embedded AI Analyst must not render duplicate /app/areas redirect link',
    );
    assert.ok(
      !html.includes('GV2022 dataset'),
      'Embedded AI Analyst must not claim legacy GV2022 dataset synthesis',
    );
    assert.ok(
      !html.includes('Gemini API key in Settings'),
      'Page must never reference Gemini API key in Settings',
    );
  } finally {
    cleanup();
  }
});
