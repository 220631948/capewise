/**
 * ============================================================
 * FILE: src/components/ui/__tests__/LiveAnnouncer.unit.test.tsx
 * PURPOSE:
 *   Unit and contract test suite for LiveAnnouncerProvider and
 *   useLiveAnnouncer verifying WCAG 2.2 SC 4.1.3 live-region roles
 *   (role="status" / aria-live="polite" and role="alert" /
 *   aria-live="assertive"), aria-atomic="true", clear-then-repopulate
 *   re-announcement for identical messages, focus preservation,
 *   unmount timer cleanup, and no-double-announcement invariants.
 *
 * RESPONSIBILITIES:
 *   - Assert barrel export from @/components/ui
 *   - Assert persistent sr-only polite and assertive live regions on mount
 *   - Assert announcePolite and announceAssertive populate their respective
 *     regions without moving keyboard focus
 *   - Assert repeated identical messages clear and repopulate the live region
 *   - Assert pending announcement timers clean up safely on unmount
 *   - Assert useLiveAnnouncer outside a provider returns safe no-op functions
 *   - Assert App.tsx mounts LiveAnnouncerProvider, PermitRightsMatrixView
 *     deduplicates evalError, and InlineAlert-owned errors are never double-announced
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting LiveAnnouncer accessibility contracts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, jsdom, react, react-dom/client
 *   - @/components/ui/LiveAnnouncer, @/components/ui
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial unit test suite for LiveAnnouncerProvider and useLiveAnnouncer.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import {
  LiveAnnouncerProvider,
  useLiveAnnouncer,
  type LiveAnnouncerContextValue,
} from '@/components/ui/LiveAnnouncer';
import {
  LiveAnnouncerProvider as BarrelLiveAnnouncerProvider,
  useLiveAnnouncer as barrelUseLiveAnnouncer,
} from '@/components/ui';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface AnnouncerHarness {
  doc: Document;
  announcer: () => LiveAnnouncerContextValue;
  focusButton: () => HTMLButtonElement;
  unmount: () => Promise<void>;
  act: typeof import('react').act;
  wait: (ms: number) => Promise<void>;
}

async function withAnnouncerDom(
  fn: (h: AnnouncerHarness) => Promise<void>,
  options: { withProvider?: boolean } = {},
): Promise<void> {
  const { withProvider = true } = options;
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    SVGElement: g.SVGElement,
    Element: g.Element,
    Node: g.Node,
    EventTarget: g.EventTarget,
    Event: g.Event,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const ReactMod = await import('react');
  const { act } = ReactMod;
  const { createRoot } = await import('react-dom/client');

  let captured: LiveAnnouncerContextValue | null = null;
  function Probe() {
    captured = useLiveAnnouncer();
    return ReactMod.createElement('button', { type: 'button', id: 'focus-target' }, 'Focus Target');
  }

  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);
  let isUnmounted = false;

  const unmount = async () => {
    if (isUnmounted) return;
    isUnmounted = true;
    await act(async () => {
      root.unmount();
    });
  };

  await act(async () => {
    const child = ReactMod.createElement(Probe);
    root.render(
      withProvider
        ? ReactMod.createElement(LiveAnnouncerProvider, null, child)
        : child,
    );
  });

  try {
    await fn({
      doc: dom.window.document,
      announcer: () => {
        assert.ok(captured, 'Expected useLiveAnnouncer to be captured');
        return captured;
      },
      focusButton: () => {
        const btn = dom.window.document.getElementById('focus-target') as HTMLButtonElement | null;
        assert.ok(btn, 'Expected focus target button');
        return btn;
      },
      unmount,
      act,
      wait: async (ms: number) => {
        await act(async () => {
          await sleep(ms);
        });
      },
    });
  } finally {
    await unmount();
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.SVGElement = prev.SVGElement;
    g.Element = prev.Element;
    g.Node = prev.Node;
    g.EventTarget = prev.EventTarget;
    g.Event = prev.Event;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    dom.window.close();
  }
}

describe('LiveAnnouncerProvider and useLiveAnnouncer', () => {
  it('is re-exported from the UI barrel index', () => {
    assert.equal(BarrelLiveAnnouncerProvider, LiveAnnouncerProvider);
    assert.equal(barrelUseLiveAnnouncer, useLiveAnnouncer);
  });

  it('mounts persistent sr-only polite and assertive live regions with aria-atomic="true"', async () => {
    await withAnnouncerDom(async ({ doc }) => {
      const polite = doc.querySelector('[data-live-announcer="polite"]');
      const assertive = doc.querySelector('[data-live-announcer="assertive"]');

      assert.ok(polite, 'Polite live region should be mounted on initial render');
      assert.equal(polite.getAttribute('role'), 'status');
      assert.equal(polite.getAttribute('aria-live'), 'polite');
      assert.equal(polite.getAttribute('aria-atomic'), 'true');
      assert.ok(polite.classList.contains('sr-only'), 'Polite live region must be sr-only');
      assert.equal(polite.textContent, '');

      assert.ok(assertive, 'Assertive live region should be mounted on initial render');
      assert.equal(assertive.getAttribute('role'), 'alert');
      assert.equal(assertive.getAttribute('aria-live'), 'assertive');
      assert.equal(assertive.getAttribute('aria-atomic'), 'true');
      assert.ok(assertive.classList.contains('sr-only'), 'Assertive live region must be sr-only');
      assert.equal(assertive.textContent, '');
    });
  });

  it('announces polite and assertive messages into their respective regions without moving focus', async () => {
    await withAnnouncerDom(async ({ doc, announcer, focusButton, act, wait }) => {
      const btn = focusButton();
      btn.focus();
      assert.equal(doc.activeElement, btn);

      await act(async () => {
        announcer().announcePolite('Saved Dossier v2');
      });
      await wait(40);

      const polite = doc.querySelector('[data-live-announcer="polite"]')!;
      const assertive = doc.querySelector('[data-live-announcer="assertive"]')!;
      assert.equal(polite.textContent, 'Saved Dossier v2');
      assert.equal(assertive.textContent, '');
      assert.equal(doc.activeElement, btn, 'Polite announcement must not move keyboard focus');

      await act(async () => {
        announcer().announceAssertive('Sheets Export Failed');
      });
      await wait(40);

      assert.equal(assertive.textContent, 'Sheets Export Failed');
      assert.equal(polite.textContent, 'Saved Dossier v2');
      assert.equal(doc.activeElement, btn, 'Assertive announcement must not move keyboard focus');
    });
  });

  it('clears and repopulates the live region when announcing repeated identical messages', async () => {
    await withAnnouncerDom(async ({ doc, announcer, act, wait }) => {
      const assertive = doc.querySelector('[data-live-announcer="assertive"]')!;

      await act(async () => {
        announcer().announceAssertive('Drive Sync Failed');
      });
      await wait(40);
      assert.equal(assertive.textContent, 'Drive Sync Failed');

      // Re-dispatching the exact same message must synchronously clear before repopulating
      await act(async () => {
        announcer().announceAssertive('Drive Sync Failed');
      });
      assert.equal(
        assertive.textContent,
        '',
        'Repeated identical message should clear the region first so screen readers re-announce',
      );

      await wait(40);
      assert.equal(
        assertive.textContent,
        'Drive Sync Failed',
        'Repeated identical message should repopulate after clear cycle',
      );
    });
  });

  it('ignores blank messages and clears both regions via clear()', async () => {
    await withAnnouncerDom(async ({ doc, announcer, act, wait }) => {
      const polite = doc.querySelector('[data-live-announcer="polite"]')!;
      const assertive = doc.querySelector('[data-live-announcer="assertive"]')!;

      await act(async () => {
        announcer().announcePolite('   ');
        announcer().announceAssertive('');
      });
      await wait(40);
      assert.equal(polite.textContent, '');
      assert.equal(assertive.textContent, '');

      await act(async () => {
        announcer().announcePolite('Lasso selected 3 parcels');
        announcer().announceAssertive('Network error');
      });
      await wait(40);
      assert.equal(polite.textContent, 'Lasso selected 3 parcels');
      assert.equal(assertive.textContent, 'Network error');

      await act(async () => {
        announcer().clear();
      });
      assert.equal(polite.textContent, '');
      assert.equal(assertive.textContent, '');
    });
  });

  it('cleans up pending announcement timers cleanly on unmount', async () => {
    await withAnnouncerDom(async ({ announcer, act, unmount, wait }) => {
      await act(async () => {
        announcer().announcePolite('Pending polite message');
        announcer().announceAssertive('Pending assertive message');
      });

      // Unmount before the scheduled timer fires; must not throw or leak
      await unmount();
      await wait(50);
    });
  });

  it('provides safe no-op functions when useLiveAnnouncer is used outside a provider', async () => {
    await withAnnouncerDom(
      async ({ announcer }) => {
        assert.doesNotThrow(() => {
          announcer().announcePolite('No provider polite');
          announcer().announceAssertive('No provider assertive');
          announcer().clear();
        });
      },
      { withProvider: false },
    );
  });
});

describe('LiveAnnouncer integration and no-double-announcement contracts', () => {
  const repoRoot = process.cwd();
  const readSrc = (relPath: string) => fs.readFileSync(path.join(repoRoot, relPath), 'utf8');

  it('mounts LiveAnnouncerProvider once at the application root in src/App.tsx', () => {
    const appSrc = readSrc('src/App.tsx');
    const mountMatches = appSrc.match(/<LiveAnnouncerProvider>/g) ?? [];
    assert.equal(mountMatches.length, 1, 'LiveAnnouncerProvider must be mounted once in src/App.tsx');
  });

  it('deduplicates evalError in PermitRightsMatrixView.tsx so only one error block renders', () => {
    const src = readSrc('src/components/planning/permitwise/PermitRightsMatrixView.tsx');
    const evalErrorBlocks = src.match(/\{evalError\s*&&\s*\(/g) ?? [];
    assert.equal(
      evalErrorBlocks.length,
      1,
      'PermitRightsMatrixView.tsx must render exactly one evalError block',
    );
    assert.match(src, /useLiveAnnouncer/, 'PermitRightsMatrixView.tsx must wire useLiveAnnouncer');
  });

  it('wires useLiveAnnouncer across all 13 audited workflow files without double-announcing InlineAlert states', () => {
    const auditedFiles = [
      'src/components/workspace/PropertyWorkspacePanel.tsx',
      'src/pages/app/TenantAddUserPage.tsx',
      'src/components/settings/BillingPlansTab.tsx',
      'src/components/map/ExportDataModal.tsx',
      'src/components/map/FilterPanel.tsx',
      'src/components/planning/permitwise/PermitRightsMatrixView.tsx',
      'src/pages/app/AnalyticsPage.tsx',
      'src/pages/app/SuperAdminUsersPage.tsx',
      'src/pages/app/map/MapToolsZone.tsx',
      'src/components/agent/UnifiedIntelligenceRail.tsx',
      'src/pages/app/HeritagePage.tsx',
      'src/pages/app/ValuationAppealsPage.tsx',
      'src/pages/planning/RezoningWizard.tsx',
    ];

    for (const file of auditedFiles) {
      const src = readSrc(file);
      assert.match(src, /useLiveAnnouncer/, `${file} must import and use useLiveAnnouncer`);
    }

    // No double announcements alongside InlineAlert-owned error/warning states
    const tenantAddSrc = readSrc('src/pages/app/TenantAddUserPage.tsx');
    assert.doesNotMatch(
      tenantAddSrc,
      /announce(?:Assertive|Polite)\(\s*(?:error|err\.message\s*\|\|\s*'Failed to invite user\.')/,
      'TenantAddUserPage must not double-announce InlineAlert-rendered generic error',
    );

    const billingSrc = readSrc('src/components/settings/BillingPlansTab.tsx');
    assert.doesNotMatch(
      billingSrc,
      /announce(?:Assertive|Polite)\([^)]*checkoutError/,
      'BillingPlansTab must not double-announce InlineAlert-rendered checkoutError',
    );

    const analyticsSrc = readSrc('src/pages/app/AnalyticsPage.tsx');
    assert.doesNotMatch(
      analyticsSrc,
      /announce(?:Assertive|Polite)\([^)]*bqError/,
      'AnalyticsPage must not double-announce InlineAlert-rendered bqError',
    );

    const railSrc = readSrc('src/components/agent/UnifiedIntelligenceRail.tsx');
    assert.doesNotMatch(
      railSrc,
      /announce(?:Assertive|Polite)\([^)]*connectionNotice/,
      'UnifiedIntelligenceRail must not double-announce InlineAlert-rendered connectionNotice',
    );
  });
});
