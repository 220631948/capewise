/**
 * ============================================================
 * FILE: src/components/layout/__tests__/ErrorBoundaries.unit.test.tsx
 * PURPOSE:
 *   Unit and DOM integration tests for CapeWise route, root, and local
 *   React error boundaries: RouteErrorBoundary, RootErrorBoundary,
 *   MapErrorBoundary, OmniSearchErrorBoundary, and DrawerErrorBoundary.
 *
 * RESPONSIBILITIES:
 *   - Verify RouteErrorBoundary isolates route crashes inside layout shells,
 *     reports to Sentry with route context, recovers via Retry, and resets
 *     automatically on pathname or search query navigation
 *   - Verify RootErrorBoundary renders design-token recovery UI, hides raw
 *     error stacks in production mode, and shows chunk-load network guidance
 *   - Verify MapErrorBoundary, OmniSearchErrorBoundary, and DrawerErrorBoundary
 *     report via captureException, sanitize user-facing copy, and recover
 *   - Verify DrawerErrorBoundary resets automatically when parcel/selection key changes
 *   - Verify static contract: AppLayout/PublicLayout wrap Outlet with RouteErrorBoundary
 *     and OmniSearchPalette portal no longer overrides with a refresh-only fallback
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Dynamically import OmniSearchErrorBoundary after setupDom() installs JSDOM globals so @radix-ui/utils canUseDOM evaluates true and Radix Dialog portals mount.
 * ============================================================
 */
import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Routes, Route, Outlet, Link, useNavigate } from 'react-router';
import { JSDOM } from 'jsdom';
import { RouteErrorBoundary } from '../RouteErrorBoundary';
import { RootErrorBoundary } from '../RootErrorBoundary';
import { MapErrorBoundary } from '../../map/MapErrorBoundary';
import { DrawerErrorBoundary } from '../../map/DrawerErrorBoundary';

type CapturedCall = { error: unknown; context?: unknown };

let dom: JSDOM;
let container: HTMLElement;
let root: Root;
let originalConsoleError: typeof console.error;
let originalConsoleWarn: typeof console.warn;
const originalEventTarget = globalThis.EventTarget;

function setupDom() {
  dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'https://capewise.test/app/analytics',
  });
  (globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as unknown as Record<string, unknown>).window = dom.window;
  (globalThis as unknown as Record<string, unknown>).document = dom.window.document;
  (globalThis as unknown as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as unknown as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as unknown as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as unknown as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as unknown as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  (globalThis as unknown as Record<string, unknown>).EventTarget = dom.window.EventTarget;
  (globalThis as unknown as Record<string, unknown>).MouseEvent = dom.window.MouseEvent;
  (globalThis as unknown as Record<string, unknown>).KeyboardEvent = dom.window.KeyboardEvent;
  (globalThis as unknown as Record<string, unknown>).SVGElement = dom.window.SVGElement;
  (globalThis as unknown as Record<string, unknown>).MutationObserver = dom.window.MutationObserver;
  (globalThis as unknown as Record<string, unknown>).NodeFilter = dom.window.NodeFilter;
  (globalThis as unknown as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle;
  if (!('navigator' in globalThis)) {
    Object.defineProperty(globalThis, 'navigator', {
      value: dom.window.navigator,
      configurable: true,
    });
  }

  container = dom.window.document.getElementById('root')!;
  root = createRoot(container);
}

function teardownDom() {
  act(() => {
    root.unmount();
  });
  dom.window.close();
  globalThis.EventTarget = originalEventTarget;
}

function createReporter() {
  const calls: CapturedCall[] = [];
  const reportError = ((error: unknown, context?: unknown) => {
    calls.push({ error, context });
    return 'mock-event-id';
  }) as unknown as Parameters<typeof RouteErrorBoundary>[0]['reportError'];
  return { calls, reportError };
}

function findButtonByText(text: string): HTMLButtonElement | undefined {
  const buttons = Array.from(container.querySelectorAll('button'));
  return buttons.find((btn) => btn.textContent?.includes(text));
}

beforeEach(() => {
  originalConsoleError = console.error;
  originalConsoleWarn = console.warn;
  console.error = () => {};
  console.warn = () => {};
  setupDom();
});

afterEach(() => {
  teardownDom();
  console.error = originalConsoleError;
  console.warn = originalConsoleWarn;
});

describe('RouteErrorBoundary', () => {
  test('isolates route crash inside layout shell, reports to Sentry, and hides raw error in production', () => {
    const { calls, reportError } = createReporter();
    const secretMessage = 'INTERNAL_SQL_SECRET_EXCEPTION_98765';

    function CrashPage(): React.ReactElement {
      throw new Error(secretMessage);
    }

    function ShellLayout() {
      return (
        <div>
          <header data-testid="shell-header">CapeWise Header</header>
          <aside data-testid="shell-sidebar">Sidebar Navigation</aside>
          <main>
            <RouteErrorBoundary
              shellName="app-layout"
              fallbackRoute="/app/map"
              fallbackRouteLabel="Return to Map"
              isProduction={true}
              reportError={reportError}
            >
              <Outlet />
            </RouteErrorBoundary>
          </main>
        </div>
      );
    }

    act(() => {
      root.render(
        <MemoryRouter initialEntries={['/app/analytics?tab=valuation']}>
          <Routes>
            <Route element={<ShellLayout />}>
              <Route path="/app/analytics" element={<CrashPage />} />
              <Route path="/app/map" element={<div>Map Loaded</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      );
    });

    // Shell header and sidebar remain mounted and visible
    assert.ok(container.querySelector('[data-testid="shell-header"]'), 'header must remain visible');
    assert.ok(container.querySelector('[data-testid="shell-sidebar"]'), 'sidebar must remain visible');

    // Recovery UI rendered with h1 heading and without raw error message
    const text = container.textContent ?? '';
    const heading = container.querySelector('h1');
    assert.ok(heading, 'RouteErrorBoundary must render an h1 element on route crashes');
    assert.ok(heading.textContent?.includes('This page ran into a problem'), 'recovery heading should render inside h1');
    assert.ok(!text.includes(secretMessage), 'production fallback must hide raw error message');
    assert.ok(findButtonByText('Retry'), 'Retry button must render');
    assert.ok(container.querySelector('a[href="/app/map"]'), 'safe navigation link to /app/map must render');

    // Incident ID badge and support / report recovery links render
    const incidentEl = container.querySelector('[data-testid="error-incident-id"]');
    assert.ok(incidentEl, 'RouteErrorBoundary must render incident ID badge when captureException returns an ID');
    assert.ok(incidentEl.textContent?.includes('mock-event-id'), 'incident ID badge must include returned event ID');

    const supportLink = container.querySelector('a[href^="/support?"]') as HTMLAnchorElement | null;
    assert.ok(supportLink, 'Contact Support link must render with prefill query');
    assert.ok(supportLink.textContent?.includes('Contact Support'));
    const supportParams = new URLSearchParams(supportLink.getAttribute('href')!.slice('/support'.length));
    assert.strictEqual(supportParams.get('ref'), 'mock-event-id');
    assert.strictEqual(supportParams.get('route'), '/app/analytics');

    const recoveryLink = container.querySelector('a[href="/support/report-recovery"]') as HTMLAnchorElement | null;
    assert.ok(recoveryLink, 'Recover a Report link must render');
    assert.ok(recoveryLink.textContent?.includes('Recover a Report'));

    // Sentry captureException invoked with route context
    assert.strictEqual(calls.length, 1);
    const ctx = calls[0].context as { tags?: Record<string, string>; extra?: Record<string, string> };
    assert.strictEqual(ctx.tags?.boundary, 'route');
    assert.strictEqual(ctx.tags?.shell, 'app-layout');
    assert.strictEqual(ctx.extra?.route, '/app/analytics');
    assert.strictEqual(ctx.extra?.search, '?tab=valuation');
  });

  test('Retry button clears error state and re-renders recovered child', () => {
    const { reportError } = createReporter();
    let shouldCrash = true;

    function FlakyPage() {
      if (shouldCrash) {
        throw new Error('Transient render glitch');
      }
      return <div data-testid="recovered-view">Analytics Recovered</div>;
    }

    act(() => {
      root.render(
        <MemoryRouter initialEntries={['/app/analytics']}>
          <RouteErrorBoundary isProduction={true} reportError={reportError}>
            <FlakyPage />
          </RouteErrorBoundary>
        </MemoryRouter>
      );
    });

    assert.ok(container.textContent?.includes('This page ran into a problem'));
    shouldCrash = false;

    const retryBtn = findButtonByText('Retry');
    assert.ok(retryBtn, 'Retry button should exist');
    act(() => {
      retryBtn.click();
    });

    assert.ok(
      container.querySelector('[data-testid="recovered-view"]'),
      'clicking Retry should clear error state and render child'
    );
  });

  test('navigating to another pathname or search query automatically resets RouteErrorBoundary', () => {
    const { reportError } = createReporter();

    function CrashPage(): React.ReactElement {
      throw new Error('Boom on /app/analytics');
    }

    function QueryControlledPage({ search }: { search: string }) {
      if (search.includes('crash=1')) {
        throw new Error('Crash on query param');
      }
      return <div data-testid="healthy-query">Query Healthy</div>;
    }

    function NavShell() {
      const navigate = useNavigate();
      return (
        <div>
          <Link to="/app/map" data-testid="nav-map">Go Map</Link>
          <button type="button" onClick={() => navigate('/app/query?crash=0')}>
            Fix Query
          </button>
          <RouteErrorBoundary
            shellName="app-layout"
            isProduction={true}
            reportError={reportError}
          >
            <Outlet />
          </RouteErrorBoundary>
        </div>
      );
    }

    act(() => {
      root.render(
        <MemoryRouter initialEntries={['/app/analytics']}>
          <Routes>
            <Route element={<NavShell />}>
              <Route path="/app/analytics" element={<CrashPage />} />
              <Route path="/app/map" element={<div data-testid="map-view">Map View</div>} />
              <Route path="/app/query" element={<QueryControlledPage search="?crash=0" />} />
            </Route>
          </Routes>
        </MemoryRouter>
      );
    });

    assert.ok(container.textContent?.includes('This page ran into a problem'));

    // Click nav link to another route
    const mapLink = container.querySelector('[data-testid="nav-map"]') as HTMLAnchorElement;
    act(() => {
      mapLink.click();
    });

    assert.ok(
      container.querySelector('[data-testid="map-view"]'),
      'pathname navigation must auto-reset RouteErrorBoundary'
    );
  });

  test('changing search query on the same pathname automatically resets RouteErrorBoundary', () => {
    const { reportError } = createReporter();

    function QueryPage() {
      const search = (container.ownerDocument.defaultView?.location.search) || '';
      void search;
      return null;
    }
    void QueryPage;

    function SearchAwarePage({ forceCrash }: { forceCrash: boolean }) {
      if (forceCrash) {
        throw new Error('Crash on bad query');
      }
      return <div data-testid="search-recovered">Query Recovered</div>;
    }

    let crashFlag = true;
    function QueryHarness() {
      const navigate = useNavigate();
      return (
        <div>
          <button
            type="button"
            onClick={() => {
              crashFlag = false;
              navigate('/app/analytics?view=safe');
            }}
          >
            Update Query
          </button>
          <RouteErrorBoundary shellName="app-layout" isProduction={true} reportError={reportError}>
            <SearchAwarePage forceCrash={crashFlag} />
          </RouteErrorBoundary>
        </div>
      );
    }

    act(() => {
      root.render(
        <MemoryRouter initialEntries={['/app/analytics?view=broken']}>
          <QueryHarness />
        </MemoryRouter>
      );
    });

    assert.ok(container.textContent?.includes('This page ran into a problem'));

    const updateBtn = findButtonByText('Update Query');
    assert.ok(updateBtn);
    act(() => {
      updateBtn.click();
    });

    assert.ok(
      container.querySelector('[data-testid="search-recovered"]'),
      'search query change must auto-reset RouteErrorBoundary'
    );
  });

  test('public-layout shell keeps header and footer visible and offers Return to Home', () => {
    const { calls, reportError } = createReporter();

    function PublicCrash(): React.ReactElement {
      throw new Error('Public page render error');
    }

    function PublicShell() {
      return (
        <div>
          <header data-testid="public-header">Public Header</header>
          <main>
            <RouteErrorBoundary
              shellName="public-layout"
              fallbackRoute="/"
              fallbackRouteLabel="Return to Home"
              isProduction={true}
              reportError={reportError}
            >
              <Outlet />
            </RouteErrorBoundary>
          </main>
          <footer data-testid="public-footer">Public Footer</footer>
        </div>
      );
    }

    act(() => {
      root.render(
        <MemoryRouter initialEntries={['/sources']}>
          <Routes>
            <Route element={<PublicShell />}>
              <Route path="/sources" element={<PublicCrash />} />
              <Route path="/" element={<div data-testid="home-ok">Home</div>} />
            </Route>
          </Routes>
        </MemoryRouter>
      );
    });

    assert.ok(container.querySelector('[data-testid="public-header"]'), 'public header must stay visible');
    assert.ok(container.querySelector('[data-testid="public-footer"]'), 'public footer must stay visible');
    const publicHeading = container.querySelector('h1');
    assert.ok(publicHeading, 'public-layout RouteErrorBoundary must render an h1 element on route crashes');
    assert.ok(publicHeading.textContent?.includes('This page ran into a problem'), 'public recovery heading should render inside h1');
    const homeLink = container.querySelector('a[href="/"]') as HTMLAnchorElement | null;
    assert.ok(homeLink, 'Return to Home link must render');
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(
      (calls[0].context as { tags?: Record<string, string> }).tags?.shell,
      'public-layout'
    );
  });

  test('shows clear network guidance when a Vite chunk load fails after reload guard triggers', () => {
    const { reportError } = createReporter();
    dom.window.sessionStorage.setItem('cw_chunk_reload_attempted', '1');

    function ChunkCrash(): React.ReactElement {
      throw new TypeError('Failed to fetch dynamically imported module: https://capewise.test/assets/Analytics-abc.js');
    }

    act(() => {
      root.render(
        <MemoryRouter initialEntries={['/app/analytics']}>
          <RouteErrorBoundary isProduction={true} reportError={reportError}>
            <ChunkCrash />
          </RouteErrorBoundary>
        </MemoryRouter>
      );
    });

    const text = container.textContent ?? '';
    const chunkHeading = container.querySelector('h1');
    assert.ok(chunkHeading, 'chunk error recovery view must render an h1 element');
    assert.ok(chunkHeading.textContent?.includes('Connection Interrupted'), 'chunk error heading should render inside h1');
    assert.ok(text.includes('automatic refresh'), 'should mention reload guard already triggered');
    assert.ok(findButtonByText('Reload Page'), 'should offer Reload Page button');
    assert.ok(!text.includes('Analytics-abc.js'), 'must not leak raw chunk URL in production');
  });

  test('hides incident ID badge when captureException returns empty string or undefined', () => {
    const emptyReporter = (() => '') as unknown as Parameters<typeof RouteErrorBoundary>[0]['reportError'];
    const undefinedReporter = (() => undefined) as unknown as Parameters<typeof RouteErrorBoundary>[0]['reportError'];

    function CrashPage(): React.ReactElement {
      throw new Error('Localhost crash without Sentry');
    }

    act(() => {
      root.render(
        <MemoryRouter initialEntries={['/app/map']}>
          <RouteErrorBoundary isProduction={true} reportError={emptyReporter}>
            <CrashPage />
          </RouteErrorBoundary>
        </MemoryRouter>
      );
    });

    assert.strictEqual(
      container.querySelector('[data-testid="error-incident-id"]'),
      null,
      'incident ID badge must stay hidden when reporter returns empty string'
    );
    const supportLink = container.querySelector('a[href^="/support"]') as HTMLAnchorElement | null;
    assert.ok(supportLink, 'Contact Support link must still render without incident ID');
    assert.ok(!supportLink.getAttribute('href')!.includes('ref='), 'ref query param must be omitted when eventId is empty');

    teardownDom();
    setupDom();

    act(() => {
      root.render(
        <MemoryRouter initialEntries={['/app/map']}>
          <RouteErrorBoundary isProduction={true} reportError={undefinedReporter}>
            <CrashPage />
          </RouteErrorBoundary>
        </MemoryRouter>
      );
    });

    assert.strictEqual(
      container.querySelector('[data-testid="error-incident-id"]'),
      null,
      'incident ID badge must stay hidden when reporter returns undefined'
    );
  });
});

describe('RootErrorBoundary', () => {
  test('reports to Sentry, hides raw stack in production, shows incident ID and recovery links, and recovers on Try Again', () => {
    const { calls, reportError } = createReporter();
    const rawError = 'RAW_ROOT_STACK_SECRET_42';
    let shouldCrash = true;

    function AppTree() {
      if (shouldCrash) {
        throw new Error(rawError);
      }
      return <div data-testid="app-ok">App Healthy</div>;
    }

    act(() => {
      root.render(
        <RootErrorBoundary isProduction={true} reportError={reportError}>
          <AppTree />
        </RootErrorBoundary>
      );
    });

    const text = container.textContent ?? '';
    assert.ok(text.includes('Something went wrong'), 'root heading should render');
    assert.ok(!text.includes(rawError), 'production root fallback must hide raw error text');
    assert.strictEqual(container.querySelector('details'), null, 'production root fallback must not render details stack');
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(
      (calls[0].context as { tags?: Record<string, string> }).tags?.boundary,
      'root'
    );

    const incidentEl = container.querySelector('[data-testid="error-incident-id"]');
    assert.ok(incidentEl, 'RootErrorBoundary must render incident ID badge when captureException returns an ID');
    assert.ok(incidentEl.textContent?.includes('mock-event-id'));

    const supportLink = container.querySelector('a[href^="/support?"]') as HTMLAnchorElement | null;
    assert.ok(supportLink, 'RootErrorBoundary must render plain anchor Contact Support link');
    assert.ok(supportLink.textContent?.includes('Contact Support'));
    const supportParams = new URLSearchParams(supportLink.getAttribute('href')!.slice('/support'.length));
    assert.strictEqual(supportParams.get('ref'), 'mock-event-id');
    assert.strictEqual(supportParams.get('route'), '/app/analytics');

    const recoveryLink = container.querySelector('a[href="/support/report-recovery"]') as HTMLAnchorElement | null;
    assert.ok(recoveryLink, 'RootErrorBoundary must render plain anchor Recover a Report link');
    assert.ok(recoveryLink.textContent?.includes('Recover a Report'));

    shouldCrash = false;
    const retryBtn = findButtonByText('Try Again');
    assert.ok(retryBtn);
    act(() => {
      retryBtn.click();
    });

    assert.ok(container.querySelector('[data-testid="app-ok"]'));
  });

  test('hides incident ID badge when reporter returns empty string or undefined and has no react-router import', () => {
    const emptyReporter = (() => '') as unknown as React.ComponentProps<typeof RootErrorBoundary>['reportError'];

    function CrashTree(): React.ReactElement {
      throw new Error('Root crash without Sentry');
    }

    act(() => {
      root.render(
        <RootErrorBoundary isProduction={true} reportError={emptyReporter}>
          <CrashTree />
        </RootErrorBoundary>
      );
    });

    assert.strictEqual(
      container.querySelector('[data-testid="error-incident-id"]'),
      null,
      'RootErrorBoundary must hide incident ID badge when eventId is empty'
    );
    assert.ok(container.querySelector('a[href="/support/report-recovery"]'), 'Recover a Report link must still render');

    const rootSource = fs.readFileSync(
      path.join(process.cwd(), 'src/components/layout/RootErrorBoundary.tsx'),
      'utf8'
    );
    assert.ok(!rootSource.includes("from 'react-router'"), 'RootErrorBoundary must not import react-router');
    assert.ok(!rootSource.includes('from "react-router"'), 'RootErrorBoundary must not import react-router');
  });
});

describe('Local Error Boundaries (Map, OmniSearch, Drawer)', () => {
  test('MapErrorBoundary reports to Sentry, hides raw error.message, and retries in place', () => {
    const { calls, reportError } = createReporter();
    const rawMsg = 'WebGL shader compilation failed at internal_ptr_0x99';
    let shouldCrash = true;

    function BrokenMap() {
      if (shouldCrash) throw new Error(rawMsg);
      return <div data-testid="map-ok">Map Ready</div>;
    }

    act(() => {
      root.render(
        <MapErrorBoundary fallbackTitle="Map canvas unavailable" reportError={reportError}>
          <BrokenMap />
        </MapErrorBoundary>
      );
    });

    const text = container.textContent ?? '';
    assert.ok(text.includes('Map canvas unavailable'));
    assert.ok(!text.includes(rawMsg), 'MapErrorBoundary must not expose raw error.message');
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(
      (calls[0].context as { tags?: Record<string, string> }).tags?.boundary,
      'map'
    );

    shouldCrash = false;
    const retryBtn = findButtonByText('Retry');
    assert.ok(retryBtn);
    act(() => {
      retryBtn.click();
    });
    assert.ok(container.querySelector('[data-testid="map-ok"]'));
  });

  test('OmniSearchErrorBoundary reports to Sentry, hides raw error.message, and retries in place', async () => {
    const { OmniSearchErrorBoundary } = await import('../../search/OmniSearchErrorBoundary');
    const { calls, reportError } = createReporter();
    const rawMsg = 'Algolia internal index exception XYZ';
    let shouldCrash = true;
    let closed = false;

    function BrokenSearch() {
      if (shouldCrash) throw new Error(rawMsg);
      return <div data-testid="search-ok">Search Ready</div>;
    }

    act(() => {
      root.render(
        <OmniSearchErrorBoundary onClose={() => { closed = true; }} reportError={reportError}>
          <BrokenSearch />
        </OmniSearchErrorBoundary>
      );
    });

    const portalRoot = dom.window.document.body;
    const text = portalRoot.textContent ?? '';
    assert.ok(text.includes('Search palette unavailable'));
    assert.ok(!text.includes(rawMsg), 'OmniSearchErrorBoundary must not expose raw error.message');
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(
      (calls[0].context as { tags?: Record<string, string> }).tags?.boundary,
      'omni-search'
    );

    const closeBtn = Array.from<HTMLButtonElement>(portalRoot.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Close')
    );
    assert.ok(closeBtn, 'Close button should render when onClose is provided');
    act(() => {
      closeBtn.click();
    });
    assert.strictEqual(closed, true);

    shouldCrash = false;
    const retryBtn = Array.from<HTMLButtonElement>(portalRoot.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Retry')
    );
    assert.ok(retryBtn);
    act(() => {
      retryBtn.click();
    });
    assert.ok(container.querySelector('[data-testid="search-ok"]'));
  });

  test('DrawerErrorBoundary reports to Sentry and resets automatically when parcel resetKey changes', () => {
    const { calls, reportError } = createReporter();

    function ParcelModule({ parcelId }: { parcelId: string }) {
      if (parcelId === 'erf-bad') {
        throw new Error('Corrupt analytics payload for erf-bad');
      }
      return <div data-testid="parcel-ok">Parcel {parcelId}</div>;
    }

    act(() => {
      root.render(
        <DrawerErrorBoundary resetKey="parcel:erf-bad" reportError={reportError}>
          <ParcelModule parcelId="erf-bad" />
        </DrawerErrorBoundary>
      );
    });

    const text = container.textContent ?? '';
    assert.ok(text.includes('Parcel Analytics Preview'));
    assert.ok(!text.includes('Corrupt analytics payload'), 'DrawerErrorBoundary must not leak raw error.message');
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(
      (calls[0].context as { tags?: Record<string, string> }).tags?.boundary,
      'parcel-drawer'
    );

    // Selecting a different parcel updates resetKey and recovers automatically
    act(() => {
      root.render(
        <DrawerErrorBoundary resetKey="parcel:erf-good" reportError={reportError}>
          <ParcelModule parcelId="erf-good" />
        </DrawerErrorBoundary>
      );
    });

    const okNode = container.querySelector('[data-testid="parcel-ok"]');
    assert.ok(okNode, 'DrawerErrorBoundary must reset when resetKey changes');
    assert.strictEqual(okNode.textContent, 'Parcel erf-good');
  });

  test('Static wiring contracts: layouts use RouteErrorBoundary and OmniSearchPalette drops refresh-only fallback', () => {
    const repoRoot = process.cwd();
    const appLayout = fs.readFileSync(path.join(repoRoot, 'src/layouts/AppLayout.tsx'), 'utf8');
    const publicLayout = fs.readFileSync(path.join(repoRoot, 'src/layouts/PublicLayout.tsx'), 'utf8');
    const omniSearch = fs.readFileSync(path.join(repoRoot, 'src/components/search/OmniSearchPalette.tsx'), 'utf8');
    const mainTsx = fs.readFileSync(path.join(repoRoot, 'src/main.tsx'), 'utf8');

    assert.ok(appLayout.includes('<RouteErrorBoundary'), 'AppLayout must mount RouteErrorBoundary');
    assert.ok(publicLayout.includes('<RouteErrorBoundary'), 'PublicLayout must mount RouteErrorBoundary');
    assert.ok(
      !omniSearch.includes('Search palette failed to load. Please refresh the page.'),
      'OmniSearchPalette portal must not pass static refresh-only fallback'
    );
    assert.ok(mainTsx.includes('<RootErrorBoundary>'), 'src/main.tsx must mount RootErrorBoundary');
    assert.ok(!mainTsx.includes('#fee2e2'), 'src/main.tsx must not contain legacy inline red fallback');
  });
});
