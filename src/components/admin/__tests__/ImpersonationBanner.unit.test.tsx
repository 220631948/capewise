/**
 * ============================================================
 * FILE: src/components/admin/__tests__/ImpersonationBanner.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying ImpersonationBanner renders the read-only badge,
 *   ticking TTL countdown, justification reason, and stop-impersonation button
 *   when impersonation is active, and renders nothing when inactive.
 *
 * RESPONSIBILITIES:
 *   - Verify formatRemainingCountdown formatting for positive, zero, and null values
 *   - Verify ImpersonationBanner renders read-only indicator, countdown, and justification
 *   - Verify ImpersonationBanner renders nothing when isImpersonating is false
 *
 * ARCHITECTURE ROLE:
 *   Frontend unit test suite for admin impersonation safety banner.
 *
 * KEY ELEMENTS:
 *   - ImpersonationBanner, formatRemainingCountdown
 *   - ImpersonationContext, ProfileContext
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/components/admin/ImpersonationBanner, @/contexts/ImpersonationContext, @/contexts/useProfile
 *
 * DATA FLOW:
 *   Input: injected ImpersonationContext + ProfileContext values
 *   Output: DOM assertions on banner content and visibility
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for read-only impersonation banner & TTL countdown verification.
 *
 * AI AGENT NOTES:
 *   - Uses JSDOM and React 19 act() consistent with TenantDashboard.unit.test.tsx.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import {
  ImpersonationBanner,
  formatRemainingCountdown,
} from '@/components/admin/ImpersonationBanner';
import {
  ImpersonationContext,
  type ImpersonationContextType,
} from '@/contexts/ImpersonationContext';
import { AuthContext } from '@/contexts/AuthContext';
import { ProfileContext, type ProfileContextValue } from '@/contexts/useProfile';

interface DomEnv {
  dom: JSDOM;
  container: HTMLElement;
  cleanup: () => void;
}

function setupDom(): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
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
    dom,
    container: dom.window.document.getElementById('root')!,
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

function makeProfile(): ProfileContextValue {
  return {
    profile: {
      uid: 'target-1',
      fullName: 'Thabo Mokoena',
      role: 'standard_user',
      tenantId: 'tenant-1',
      tenantName: 'Cape Urban',
      defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
      defaultZoom: 14,
      defaultBasemap: 'hybrid',
      theme: 'analyst-neutral',
    },
    loading: false,
    error: null,
    updateProfile: async () => {},
    isAdmin: false,
    isSuperAdmin: false,
    isTenantAdmin: false,
    browseMode: 'general',
    toggleBrowseMode: () => {},
    setBrowseMode: () => {},
  };
}

function makeAuthContextValue() {
  return {
    user: { uid: 'target-1', email: 'thabo@capeurban.co.za' },
    isAuthReady: true,
    isSuperAdmin: () => false,
  } as unknown as React.ContextType<typeof AuthContext>;
}

describe('ImpersonationBanner — read-only badge, TTL countdown, and justification', () => {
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

  it('formatRemainingCountdown formats remaining MM:SS, Expired, and null', () => {
    const now = 1_750_000_000_000;
    const nowSec = Math.floor(now / 1000);
    assert.equal(formatRemainingCountdown(nowSec + 125, now), '02:05');
    assert.equal(formatRemainingCountdown(nowSec - 5, now), 'Expired');
    assert.equal(formatRemainingCountdown(null, now), null);
  });

  it('renders read-only mode, countdown, justification, and target identity when impersonating', async () => {
    env = setupDom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const expiresAt = Math.floor(Date.now() / 1000) + 1200;
    const impValue: ImpersonationContextType = {
      isImpersonating: true,
      impersonatingAdminUid: 'admin-1',
      impersonatorRole: 'super_admin',
      isReadOnly: true,
      impersonationExpiresAt: expiresAt,
      impersonationSessionId: 'sess-1',
      impersonationJustification: 'Support ticket #789',
      impersonateUser: async () => {},
      stopImpersonation: async () => {},
      error: null,
    };

    await act(async () => {
      root.render(
        <AuthContext.Provider value={makeAuthContextValue()}>
          <ProfileContext.Provider value={makeProfile()}>
            <ImpersonationContext.Provider value={impValue}>
              <ImpersonationBanner />
            </ImpersonationContext.Provider>
          </ProfileContext.Provider>
        </AuthContext.Provider>
      );
    });

    const text = env.container.textContent || '';
    assert.match(text, /Read-Only/i);
    assert.match(text, /thabo@capeurban\.co\.za/);
    assert.match(text, /Support ticket #789/);
    assert.match(text, /\d{2}:\d{2} left/);
    assert.match(text, /End Impersonation/);
  });

  it('renders nothing when isImpersonating is false', async () => {
    env = setupDom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const impValue: ImpersonationContextType = {
      isImpersonating: false,
      impersonatingAdminUid: null,
      impersonatorRole: null,
      isReadOnly: false,
      impersonationExpiresAt: null,
      impersonationSessionId: null,
      impersonationJustification: null,
      impersonateUser: async () => {},
      stopImpersonation: async () => {},
      error: null,
    };

    await act(async () => {
      root.render(
        <AuthContext.Provider value={makeAuthContextValue()}>
          <ProfileContext.Provider value={makeProfile()}>
            <ImpersonationContext.Provider value={impValue}>
              <ImpersonationBanner />
            </ImpersonationContext.Provider>
          </ProfileContext.Provider>
        </AuthContext.Provider>
      );
    });

    assert.equal(env.container.textContent, '');
  });
});
