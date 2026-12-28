/**
 * ============================================================
 * FILE: src/components/auth/__tests__/buyerContextRouting.unit.test.tsx
 * PURPOSE:
 *   Unit and static tests verifying end-to-end buyer and parcel context
 *   preservation across auth aliases (/signin, /login, /signup), auth page
 *   toggles (/sign-in <-> /sign-up), ApiErrorBanner sign-in redirect, and
 *   in-parcel sign-in gates (PermitRightsMatrixView, ParcelPlanningTab,
 *   OmniSearchPalette, ApiErrorBanner).
 *
 * RESPONSIBILITIES:
 *   - Verify AuthAliasRedirect forwards search, hash, and router state
 *   - Verify buildApiErrorSignInUrl preserves current route as returnTo
 *   - Verify in-parcel sign-in triggers encode current location via buildAuthUrl
 *   - Verify App.tsx mounts AuthAliasRedirect for /signin, /login, and /signup
 *
 * ARCHITECTURE ROLE:
 *   Deterministic JSDOM + static verification suite run via tsx --test.
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to cover buyer context preservation across all
 *     acquisition, paywall, alias, and in-parcel sign-in handoff paths.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import { AuthAliasRedirect } from '@/components/auth/AuthAliasRedirect';
import { buildApiErrorSignInUrl } from '@/components/ui/ApiErrorBanner';

function TargetProbe() {
  const loc = useLocation();
  return React.createElement(
    'div',
    { 'data-testid': 'target-probe' },
    JSON.stringify({
      pathname: loc.pathname,
      search: loc.search,
      hash: loc.hash,
      state: loc.state,
    }),
  );
}

async function renderAliasRedirect(
  initialEntry: { pathname: string; search?: string; hash?: string; state?: unknown },
  aliasPath: string,
  targetPath: '/sign-in' | '/sign-up',
): Promise<{ pathname: string; search: string; hash: string; state: unknown }> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: [initialEntry] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: aliasPath,
              element: React.createElement(AuthAliasRedirect, { to: targetPath }),
            }),
            React.createElement(Route, {
              path: targetPath,
              element: React.createElement(TargetProbe),
            }),
          ),
        ),
      );
    });

    const probe = container.querySelector('[data-testid="target-probe"]');
    assert.ok(probe?.textContent, `expected redirect to ${targetPath}`);
    return JSON.parse(probe.textContent);
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('AuthAliasRedirect', () => {
  it('forwards search, hash, and state from /signin to /sign-in', async () => {
    const state = { from: { pathname: '/app/map', search: '?erf=1029', hash: '#planning' } };
    const landed = await renderAliasRedirect(
      {
        pathname: '/signin',
        search: '?returnTo=%2Fapp%2Fmap%3Ferf%3D1029',
        hash: '#section',
        state,
      },
      '/signin',
      '/sign-in',
    );

    assert.strictEqual(landed.pathname, '/sign-in');
    assert.strictEqual(landed.search, '?returnTo=%2Fapp%2Fmap%3Ferf%3D1029');
    assert.strictEqual(landed.hash, '#section');
    assert.deepStrictEqual(landed.state, state);
  });

  it('forwards search, hash, and state from /login to /sign-in', async () => {
    const state = { from: '/app/parcel/42' };
    const landed = await renderAliasRedirect(
      {
        pathname: '/login',
        search: '?returnTo=%2Fapp%2Fparcel%2F42&tenantId=t1',
        hash: '#rights',
        state,
      },
      '/login',
      '/sign-in',
    );

    assert.strictEqual(landed.pathname, '/sign-in');
    assert.strictEqual(landed.search, '?returnTo=%2Fapp%2Fparcel%2F42&tenantId=t1');
    assert.strictEqual(landed.hash, '#rights');
    assert.deepStrictEqual(landed.state, state);
  });

  it('forwards search, hash, and state from /signup to /sign-up', async () => {
    const state = { from: { pathname: '/app/settings', search: '?tab=billing&plan=team', hash: '' } };
    const landed = await renderAliasRedirect(
      {
        pathname: '/signup',
        search: '?returnTo=%2Fapp%2Fsettings%3Ftab%3Dbilling%26plan%3Dteam&plan=team',
        hash: '#checkout',
        state,
      },
      '/signup',
      '/sign-up',
    );

    assert.strictEqual(landed.pathname, '/sign-up');
    assert.strictEqual(
      landed.search,
      '?returnTo=%2Fapp%2Fsettings%3Ftab%3Dbilling%26plan%3Dteam&plan=team',
    );
    assert.strictEqual(landed.hash, '#checkout');
    assert.deepStrictEqual(landed.state, state);
  });
});

describe('ApiErrorBanner sign-in URL builder', () => {
  it('encodes current pathname, search, and hash as validated returnTo', () => {
    const url = buildApiErrorSignInUrl({
      pathname: '/app/map',
      search: '?erf=1029&tab=planning',
      hash: '#rights',
    });
    const parsed = new URL(url, 'http://localhost');
    assert.strictEqual(parsed.pathname, '/sign-in');
    assert.strictEqual(parsed.searchParams.get('returnTo'), '/app/map?erf=1029&tab=planning#rights');
  });

  it('rejects unsafe paths and avoids auth loops', () => {
    assert.strictEqual(buildApiErrorSignInUrl({ pathname: '//evil.com', search: '', hash: '' }), '/sign-in');
    assert.strictEqual(buildApiErrorSignInUrl({ pathname: '/sign-in', search: '?x=1', hash: '' }), '/sign-in');
  });
});

describe('Static verification of buyer context wiring', () => {
  it('App.tsx wires /signin, /login, and /signup through AuthAliasRedirect', () => {
    const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    assert.ok(appSrc.includes('path="/signin" element={<AuthAliasRedirect to="/sign-in" />}'));
    assert.ok(appSrc.includes('path="/login" element={<AuthAliasRedirect to="/sign-in" />}'));
    assert.ok(appSrc.includes('path="/signup" element={<AuthAliasRedirect to="/sign-up" />}'));
  });

  it('in-parcel sign-in triggers encode current location with buildAuthUrl', () => {
    const files = [
      'src/components/planning/permitwise/PermitRightsMatrixView.tsx',
      'src/components/planning/ParcelPlanningTab.tsx',
      'src/components/search/OmniSearchPalette.tsx',
      'src/components/ui/ApiErrorBanner.tsx',
    ];
    for (const relPath of files) {
      const src = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
      assert.ok(src.includes('buildAuthUrl'), `${relPath} must use buildAuthUrl`);
      assert.ok(!src.includes("navigate('/signin')"), `${relPath} must not call bare navigate('/signin')`);
      assert.ok(!src.includes("navigate('/sign-in')"), `${relPath} must not call bare navigate('/sign-in')`);
      assert.ok(
        !src.includes("window.location.href = '/sign-in'"),
        `${relPath} must not assign bare '/sign-in' to window.location.href`,
      );
    }
  });

  it('SignInPage and SignUpPage preserve returnTo and location.state when toggling', () => {
    const signInSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/SignInPage.tsx'), 'utf8');
    const signUpSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/SignUpPage.tsx'), 'utf8');
    assert.ok(signInSrc.includes("buildAuthSwitchTo('/sign-up', location.search)"));
    assert.ok(signInSrc.includes('state={location.state}'));
    assert.ok(signUpSrc.includes("buildAuthSwitchTo('/sign-in', location.search)"));
    assert.ok(signUpSrc.includes('state={location.state}'));
  });
});
