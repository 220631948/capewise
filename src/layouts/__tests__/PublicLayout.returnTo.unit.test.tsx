/**
 * ============================================================
 * FILE: src/layouts/__tests__/PublicLayout.returnTo.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying that PublicLayout desktop and mobile auth links
 *   (Sign In and Get Started) append validated ?returnTo= query parameters
 *   preserving the current pathname and search string.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { JSDOM } from 'jsdom';
import { AuthContext } from '@/contexts/AuthContext';
import { PublicLayout } from '@/layouts/PublicLayout';

describe('PublicLayout ?returnTo= auth links', () => {
  it('appends ?returnTo= with current pathname and search to desktop and mobile Sign In / Get Started links', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/rates?val=3500000&cat=commercial',
    });

    const g = globalThis as Record<string, unknown>;
    const prev = {
      window: g.window,
      document: g.document,
      localStorage: g.localStorage,
      matchMedia: g.matchMedia,
      ResizeObserver: g.ResizeObserver,
      IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    };

    Object.defineProperty(dom.window, 'matchMedia', {
      writable: true,
      value: () => ({
        matches: false,
        media: '',
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    });

    g.window = dom.window;
    g.document = dom.window.document;
    g.localStorage = dom.window.localStorage;
    g.matchMedia = dom.window.matchMedia;
    g.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    g.IS_REACT_ACT_ENVIRONMENT = true;

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    const guestAuthValue = {
      user: null,
      claims: null,
      loading: false,
      isProvisioningWorkspace: false,
      isAuthReady: true,
      googleAccessToken: null,
      signInWithGoogle: async () => null,
      signUpWithEmail: async () => {},
      signInWithEmail: async () => {},
      provisionPersonalWorkspace: async () => {},
      logout: async () => {},
      isSuperAdmin: () => false,
      hasPermission: () => false,
      role: 'guest',
      refreshCustomClaims: async () => {},
      logPermissionDeniedError: () => {},
    };

    const expectedReturn = encodeURIComponent('/rates?val=3500000&cat=commercial');

    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: guestAuthValue as unknown as React.ContextType<typeof AuthContext> },
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/rates?val=3500000&cat=commercial'] },
              React.createElement(
                Routes,
                null,
                React.createElement(
                  Route,
                  { element: React.createElement(PublicLayout) },
                  React.createElement(Route, {
                    path: '/rates',
                    element: React.createElement('div', null, 'Rates Body'),
                  })
                )
              )
            )
          )
        );
      });

      const desktopSignIn = (Array.from(container.querySelectorAll('a')) as HTMLAnchorElement[]).find(
        (a) => a.textContent?.trim() === 'Sign In'
      );
      const desktopGetStarted = (Array.from(container.querySelectorAll('a')) as HTMLAnchorElement[]).find(
        (a) => a.textContent?.trim() === 'Get Started'
      );

      assert.equal(desktopSignIn?.getAttribute('href'), `/sign-in?returnTo=${expectedReturn}`);
      assert.equal(desktopGetStarted?.getAttribute('href'), `/sign-up?returnTo=${expectedReturn}`);

      // Open mobile nav menu and verify mobile Sign In link
      const menuBtn = container.querySelector('button[aria-controls="public-mobile-nav"]') as HTMLButtonElement;
      assert.ok(menuBtn, 'Mobile navigation menu toggle must render');
      await act(async () => {
        menuBtn.click();
      });

      const mobileNav = container.querySelector('#public-mobile-nav');
      assert.ok(mobileNav, 'Mobile navigation menu must open');
      const mobileSignIn = (Array.from(mobileNav.querySelectorAll('a')) as HTMLAnchorElement[]).find(
        (a) => a.textContent?.trim() === 'Sign In'
      );
      assert.equal(mobileSignIn?.getAttribute('href'), `/sign-in?returnTo=${expectedReturn}`);
    } finally {
      await act(async () => {
        root.unmount();
      });
      g.window = prev.window;
      g.document = prev.document;
      g.localStorage = prev.localStorage;
      g.matchMedia = prev.matchMedia;
      g.ResizeObserver = prev.ResizeObserver;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    }
  });
});
