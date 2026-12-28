/**
 * ============================================================
 * FILE: src/hooks/__tests__/useRouteMeta.test.ts
 * PURPOSE:
 *   Unit tests for useRouteMeta and useRouteTitleFallback verifying
 *   document.title updates, optional <meta name="description"> preservation,
 *   and parent/child effect-ordering safety during Suspense and auth-gate states.
 *
 * RESPONSIBILITIES:
 *   - Verify useRouteMeta({ title }) updates document.title without touching meta description
 *   - Verify useRouteMeta({ title, description }) updates both title and meta description
 *   - Verify useRouteTitleFallback clears stale public titles when no child is mounted
 *   - Verify useRouteTitleFallback never overwrites a synchronously mounted child's title
 *
 * ARCHITECTURE ROLE:
 *   Unit test for src/hooks/useRouteMeta.ts under node:test + jsdom.
 *
 * KEY ELEMENTS:
 *   - JSDOM harness with React 19 createRoot + act
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/hooks/useRouteMeta
 *
 * DATA FLOW:
 *   Input: synthetic React trees exercising useRouteMeta & useRouteTitleFallback
 *   Output: assertions against document.title and meta[name="description"]
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created to validate optional description and effect-order safety.
 *
 * AI AGENT NOTES:
 *   - Uses React.act with IS_REACT_ACT_ENVIRONMENT = true for deterministic effect flushing.
 * ============================================================
 */

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { useRouteMeta, useRouteTitleFallback } from '@/hooks/useRouteMeta';

let dom: JSDOM;
let container: HTMLDivElement;
let root: Root;

const INITIAL_TITLE = 'CapeWise GIS — Urban Property Intelligence';
const INITIAL_DESC = 'Initial public SEO description';

beforeEach(() => {
  dom = new JSDOM(
    `<!doctype html><html><head><title>${INITIAL_TITLE}</title><meta name="description" content="${INITIAL_DESC}" /></head><body><div id="root"></div></body></html>`,
    { url: 'http://localhost/' },
  );
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

  container = dom.window.document.getElementById('root') as HTMLDivElement;
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  dom.window.close();
  delete (globalThis as any).window;
  delete (globalThis as any).document;
  delete (globalThis as any).IS_REACT_ACT_ENVIRONMENT;
});

test('useRouteMeta({ title }) updates document.title and leaves meta description unchanged', async () => {
  const AuthPage = () => {
    useRouteMeta({ title: 'Dashboard — CapeWise GIS' });
    return React.createElement('div', null, 'Dashboard');
  };

  await act(async () => {
    root.render(React.createElement(AuthPage));
  });

  assert.strictEqual(document.title, 'Dashboard — CapeWise GIS');
  const meta = document.head.querySelector<HTMLMetaElement>('meta[name="description"]');
  assert.strictEqual(meta?.content, INITIAL_DESC);
});

test('useRouteMeta({ title, description }) updates both title and meta description', async () => {
  const PublicPage = () => {
    useRouteMeta({
      title: 'Page not found (404) — CapeWise GIS',
      description: 'The requested CapeWise page could not be found.',
    });
    return React.createElement('div', null, '404');
  };

  await act(async () => {
    root.render(React.createElement(PublicPage));
  });

  assert.strictEqual(document.title, 'Page not found (404) — CapeWise GIS');
  const meta = document.head.querySelector<HTMLMetaElement>('meta[name="description"]');
  assert.strictEqual(meta?.content, 'The requested CapeWise page could not be found.');
});

test('useRouteMeta({ title, description, canonicalPath }) upserts <link rel="canonical"> only when canonicalPath is provided', async () => {
  const SuburbPage = () => {
    useRouteMeta({
      title: 'Claremont — CapeWise GIS',
      description: 'Claremont GV2025 valuations.',
      canonicalPath: '/suburbs/claremont',
    });
    return React.createElement('div', null, 'Claremont');
  };

  await act(async () => {
    root.render(React.createElement(SuburbPage));
  });

  const canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  assert.ok(canonical, 'Expected <link rel="canonical"> to be created');
  assert.strictEqual(canonical.href, 'https://capewise.co.za/suburbs/claremont');

  const PrivatePage = () => {
    useRouteMeta({ title: 'Dashboard — CapeWise GIS' });
    return React.createElement('div', null, 'Dashboard');
  };

  await act(async () => {
    root.render(React.createElement(PrivatePage));
  });

  // Omitting canonicalPath must not clear or alter an existing canonical tag
  assert.strictEqual(canonical.href, 'https://capewise.co.za/suburbs/claremont');
});

test('useRouteTitleFallback clears stale public title while auth-gated or suspended, and never overwrites a child page title', async () => {
  const PublicPage = () => {
    useRouteMeta({
      title: 'Privacy Policy — CapeWise GIS',
      description: 'POPIA-aligned privacy policy.',
    });
    return React.createElement('div', null, 'Privacy');
  };

  const ChildAppPage = ({ title }: { title: string }) => {
    useRouteMeta({ title });
    return React.createElement('div', null, title);
  };

  const Shell = ({
    routeKey,
    childTitle,
  }: {
    routeKey: string;
    childTitle: string | null;
  }) => {
    useRouteTitleFallback('Workspace — CapeWise GIS', routeKey);
    if (!childTitle) {
      return React.createElement('div', null, 'Loading...');
    }
    return React.createElement(ChildAppPage, { title: childTitle });
  };

  // 1. Start on a public page
  await act(async () => {
    root.render(React.createElement(PublicPage));
  });
  assert.strictEqual(document.title, 'Privacy Policy — CapeWise GIS');

  // 2. Navigate into AppLayout while !isAuthReady (no child mounted)
  await act(async () => {
    root.render(React.createElement(Shell, { routeKey: '/app/map:false', childTitle: null }));
  });
  assert.strictEqual(
    document.title,
    'Workspace — CapeWise GIS',
    'AppLayout fallback must clear the stale public title during auth-gate/Suspense loading',
  );

  // 3. Auth becomes ready and child page mounts synchronously in the same commit
  await act(async () => {
    root.render(
      React.createElement(Shell, {
        routeKey: '/app/map:true',
        childTitle: 'Interactive Map — CapeWise GIS',
      }),
    );
  });
  assert.strictEqual(
    document.title,
    'Interactive Map — CapeWise GIS',
    'AppLayout fallback must not overwrite a synchronously mounted child page title',
  );

  // 4. Navigate to a second route that suspends (child unmounts)
  await act(async () => {
    root.render(React.createElement(Shell, { routeKey: '/app/dashboard:true', childTitle: null }));
  });
  assert.strictEqual(
    document.title,
    'Workspace — CapeWise GIS',
    'AppLayout fallback must reset title while the next lazy route is suspended',
  );

  // 5. Lazy route resolves and mounts
  await act(async () => {
    root.render(
      React.createElement(Shell, {
        routeKey: '/app/dashboard:true',
        childTitle: 'Dashboard — CapeWise GIS',
      }),
    );
  });
  assert.strictEqual(document.title, 'Dashboard — CapeWise GIS');
});
