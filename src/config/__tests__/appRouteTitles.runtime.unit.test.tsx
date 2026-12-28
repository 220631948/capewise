/**
 * ============================================================
 * FILE: src/config/__tests__/appRouteTitles.runtime.unit.test.tsx
 * PURPOSE:
 *   Runtime unit and JSDOM regression suite replacing
 *   `scripts/app-route-titles.static.test.ts` and
 *   `scripts/route-meta-coverage.static.test.ts`.
 *   Verifies manifest-to-title parity, title resolution edge cases,
 *   live `document.title` updates under MemoryRouter, `<meta name="description">`
 *   separation on `/app/*` routes, `useRouteTitleFallback` precedence, and
 *   `NotFoundPage` 404 title rendering.
 *
 * RESPONSIBILITIES:
 *   - Assert 100% parity between non-redirect `APP_ROUTE_MANIFEST` entries and
 *     `APP_ROUTE_TITLES`, with unique front-loaded titles
 *   - Verify `resolveAppRouteTitle` and `formatAppTitle` behavior across
 *     static, parameterized, trailing-slash, and fallback paths
 *   - Mount `useAppRouteTitle` inside `MemoryRouter` and verify `document.title`
 *     updates across route transitions without modifying `<meta name="description">`
 *   - Mount `useRouteTitleFallback` alongside a child using `useRouteMeta` and
 *     verify the fallback never overwrites a child page's title
 *   - Mount `NotFoundPage` in `MemoryRouter` and verify it sets a descriptive 404 title
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI-safe runtime unit test (`npm run test:discover`).
 *   Zero `fs.readFileSync` source-grep assertions; zero live network calls.
 *
 * KEY ELEMENTS:
 *   - APP_ROUTE_MANIFEST <-> APP_ROUTE_TITLES parity check
 *   - JSDOM + MemoryRouter runtime tests for useAppRouteTitle, useRouteTitleFallback, NotFoundPage
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/config/appRouteTitles, @/config/routeManifest
 *   - @/hooks/useAppRouteTitle, @/hooks/useRouteMeta, @/pages/NotFoundPage
 *
 * DATA FLOW:
 *   Input: route manifest entries and simulated MemoryRouter navigations
 *   Output: runtime assertions on document.title and meta[name="description"]
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to replace scripts/app-route-titles.static.test.ts and
 *     scripts/route-meta-coverage.static.test.ts with runtime DOM assertions.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router';
import {
  APP_FALLBACK_TITLE,
  APP_ROUTE_TITLES,
  APP_TITLE_SUFFIX,
  formatAppTitle,
  resolveAppRouteTitle,
} from '@/config/appRouteTitles';
import { APP_ROUTE_MANIFEST } from '@/config/routeManifest';
import { useAppRouteTitle } from '@/hooks/useAppRouteTitle';
import { useRouteMeta, useRouteTitleFallback } from '@/hooks/useRouteMeta';
import { NotFoundPage } from '@/pages/NotFoundPage';

function materializePattern(pattern: string): string {
  return pattern.replace(/:([A-Za-z0-9_]+)/g, (_, paramName: string) => `sample-${paramName}`);
}

interface DomEnv {
  container: HTMLElement;
  document: Document;
  cleanup: () => void;
}

function setupDom(initialDescription = 'Initial public SEO description'): DomEnv {
  const dom = new JSDOM(
    `<!doctype html><html><head><title>Initial</title><meta name="description" content="${initialDescription}"></head><body><div id="root"></div></body></html>`,
    { url: 'http://localhost/app/map' }
  );
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    container: dom.window.document.getElementById('root')!,
    document: dom.window.document,
    cleanup: () => {
      g.window = prev.window;
      g.document = prev.document;
      g.HTMLElement = prev.HTMLElement;
      g.Node = prev.Node;
      g.Event = prev.Event;
      g.MouseEvent = prev.MouseEvent;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    },
  };
}

describe('App route titles & route meta runtime contracts', () => {
  let env: DomEnv | null = null;
  let unmountRoot: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (unmountRoot) {
      await unmountRoot();
      unmountRoot = null;
    }
    if (env) {
      env.cleanup();
      env = null;
    }
  });

  it('registers every non-redirect APP_ROUTE_MANIFEST route in APP_ROUTE_TITLES with unique front-loaded titles', () => {
    const nonRedirectRoutes = APP_ROUTE_MANIFEST.filter((entry) => entry.disposition !== 'redirect');
    assert.ok(
      nonRedirectRoutes.length >= 40,
      `Expected at least 40 non-redirect /app/* manifest routes, found ${nonRedirectRoutes.length}`
    );

    const registeredPatterns = new Set(APP_ROUTE_TITLES.map((entry) => entry.pattern));
    const missing = nonRedirectRoutes
      .map((entry) => entry.fullPath)
      .filter((pattern) => !registeredPatterns.has(pattern));

    assert.deepStrictEqual(missing, [], `Unmapped /app/* manifest routes: ${missing.join(', ')}`);

    const seenPatterns = new Set<string>();
    const seenTitles = new Set<string>();
    for (const entry of APP_ROUTE_TITLES) {
      assert.ok(entry.pattern.startsWith('/app/'), `Pattern must start with /app/: ${entry.pattern}`);
      assert.ok(!seenPatterns.has(entry.pattern), `Duplicate pattern: ${entry.pattern}`);
      seenPatterns.add(entry.pattern);

      const trimmed = entry.title.trim();
      assert.ok(trimmed.length > 0, `Empty title for ${entry.pattern}`);
      assert.ok(
        !trimmed.startsWith('CapeWise'),
        `Title for ${entry.pattern} must be front-loaded with page topic: "${trimmed}"`
      );
      assert.ok(!seenTitles.has(trimmed), `Duplicate title "${trimmed}" for ${entry.pattern}`);
      seenTitles.add(trimmed);
    }

    for (const entry of nonRedirectRoutes) {
      const samplePath = materializePattern(entry.fullPath);
      const resolved = resolveAppRouteTitle(samplePath);
      assert.notStrictEqual(
        resolved,
        APP_FALLBACK_TITLE,
        `Route ${entry.fullPath} (sample ${samplePath}) fell back to default title`
      );
    }
  });

  it('resolveAppRouteTitle and formatAppTitle handle static-vs-param precedence, trailing slashes, and fallback', () => {
    assert.strictEqual(resolveAppRouteTitle('/app/map'), 'Map');
    assert.strictEqual(resolveAppRouteTitle('/app/map/'), 'Map');
    assert.strictEqual(resolveAppRouteTitle('/app/map3d'), '3D Map');
    assert.strictEqual(resolveAppRouteTitle('/app/team/invite'), 'Invite Team Member');
    assert.strictEqual(resolveAppRouteTitle('/app/team/user-42/edit'), 'Edit Team Member');
    assert.strictEqual(resolveAppRouteTitle('/app/roles/new'), 'New Role');
    assert.strictEqual(resolveAppRouteTitle('/app/roles/role-7/edit'), 'Edit Role');
    assert.strictEqual(resolveAppRouteTitle('/app/parcel/cct-104958'), 'Parcel Details');
    assert.strictEqual(resolveAppRouteTitle('/app/projects/proj-99'), 'Project Details');
    assert.strictEqual(resolveAppRouteTitle('/app/areas/cbd-precinct'), 'Area Analysis');
    assert.strictEqual(resolveAppRouteTitle('/app/unmapped-unknown-route'), APP_FALLBACK_TITLE);

    assert.strictEqual(formatAppTitle('Map'), `Map — ${APP_TITLE_SUFFIX}`);
    assert.strictEqual(formatAppTitle(`Map — ${APP_TITLE_SUFFIX}`), `Map — ${APP_TITLE_SUFFIX}`);
    assert.strictEqual(formatAppTitle('   '), `${APP_FALLBACK_TITLE} — ${APP_TITLE_SUFFIX}`);
  });

  it('useAppRouteTitle updates document.title across /app/* navigations without mutating meta[name="description"]', async () => {
    const initialDesc = 'Public landing page description must stay untouched';
    env = setupDom(initialDesc);
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    let navigateFn!: ReturnType<typeof useNavigate>;
    const Shell = () => {
      const { documentTitle } = useAppRouteTitle();
      navigateFn = useNavigate();
      return <div data-testid="doc-title">{documentTitle}</div>;
    };

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/map']}>
          <Routes>
            <Route path="/app/*" element={<Shell />} />
          </Routes>
        </MemoryRouter>
      );
    });

    assert.strictEqual(env.document.title, `Map — ${APP_TITLE_SUFFIX}`);
    assert.strictEqual(
      env.document.head.querySelector<HTMLMetaElement>('meta[name="description"]')?.content,
      initialDesc
    );

    await act(async () => {
      navigateFn('/app/parcel/cct-104958');
    });
    assert.strictEqual(env.document.title, `Parcel Details — ${APP_TITLE_SUFFIX}`);

    await act(async () => {
      navigateFn('/app/team/invite');
    });
    assert.strictEqual(env.document.title, `Invite Team Member — ${APP_TITLE_SUFFIX}`);
    assert.strictEqual(
      env.document.head.querySelector<HTMLMetaElement>('meta[name="description"]')?.content,
      initialDesc,
      'useAppRouteTitle must never mutate <meta name="description">'
    );
  });

  it('useRouteTitleFallback applies only when no child page holds a useRouteMeta claim', async () => {
    const initialDesc = 'Existing meta description';
    env = setupDom(initialDesc);
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const ChildWithMeta = () => {
      useRouteMeta({ title: 'Custom Child Title — CapeWise' });
      return <div>Child</div>;
    };

    const LayoutWithFallback = ({ showChild }: { showChild: boolean }) => {
      useRouteTitleFallback('Fallback Shell — CapeWise', showChild ? '/app/child' : '/app/loading');
      return <div>{showChild ? <ChildWithMeta /> : <span>Loading</span>}</div>;
    };

    await act(async () => {
      root.render(<LayoutWithFallback showChild={false} />);
    });
    assert.strictEqual(env.document.title, 'Fallback Shell — CapeWise');

    await act(async () => {
      root.render(<LayoutWithFallback showChild={true} />);
    });
    assert.strictEqual(env.document.title, 'Custom Child Title — CapeWise');
    assert.strictEqual(
      env.document.head.querySelector<HTMLMetaElement>('meta[name="description"]')?.content,
      initialDesc,
      'Authenticated useRouteMeta({ title }) must not overwrite <meta name="description">'
    );
  });

  it('NotFoundPage updates document.title to a descriptive 404 title at runtime', async () => {
    env = setupDom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/does-not-exist-404']}>
          <NotFoundPage />
        </MemoryRouter>
      );
    });

    assert.match(env.document.title, /not found|404/i, `Expected 404 title, got "${env.document.title}"`);
  });
});
