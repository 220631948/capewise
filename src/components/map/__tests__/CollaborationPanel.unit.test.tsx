/**
 * ============================================================
 * FILE: src/components/map/__tests__/CollaborationPanel.unit.test.tsx
 * PURPOSE:
 *   Unit tests for src/components/map/CollaborationPanel.tsx verifying real
 *   Google Meet API provisioning, missing-token Google Workspace prompts,
 *   API failure recovery, combined invite copying, and Share Current Map View
 *   controls.
 *
 * RESPONSIBILITIES:
 *   - Verify Create Video Meeting calls POST https://meet.googleapis.com/v2/spaces and renders meetingUri
 *   - Verify Copy, Join Now, and Copy Invite + Map Link controls work after provisioning
 *   - Verify missing Google Meet token triggers incremental requestGoogleMeetAccess consent and never generates fake URLs
 *   - Verify API failure (401, 500, network) shows inline error feedback and Retry recovery
 *   - Verify Share Current Map View copies the canonical map URL and shows confirmation
 *   - Verify unclickable Team Workspace / multiplayer canvas placeholder copy is absent
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/components/map/CollaborationPanel.tsx.
 *
 * KEY ELEMENTS:
 *   - CollaborationPanel
 *   - AuthContext mock provider
 *   - JSDOM + react-dom/client harness
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/components/map/CollaborationPanel, @/contexts/AuthContext, @/services/googleMeetService
 *
 * DATA FLOW:
 *   Input: mocked AuthContext, global fetch, navigator.clipboard, and share callbacks
 *   Output: DOM, fetch, clipboard, and callback assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created unit test suite for wired CollaborationPanel.
 *
 * AI AGENT NOTES:
 *   - Use low-entropy mock tokens only; clean up DOM, fetch, and clipboard globals in afterEach.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { User } from 'firebase/auth';
import { AuthContext } from '@/contexts/AuthContext';

let CollaborationPanel: typeof import('../CollaborationPanel').CollaborationPanel;
import {
  buildSpatialReviewInviteText,
  GOOGLE_MEET_SPACES_ENDPOINT,
} from '@/services/googleMeetService';

interface DomEnv {
  dom: JSDOM;
  container: HTMLElement;
  copiedTexts: string[];
  cleanup: () => void;
}

function setupDom(options: { clipboardFails?: boolean } = {}): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  const g = globalThis as Record<string, unknown>;
  const copiedTexts: string[] = [];

  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    Element: g.Element,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    EventTarget: g.EventTarget,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    SVGElement: g.SVGElement,
    MutationObserver: g.MutationObserver,
    NodeFilter: g.NodeFilter,
    getComputedStyle: g.getComputedStyle,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };
  const prevNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.Element = dom.window.Element;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.EventTarget = dom.window.EventTarget;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.SVGElement = dom.window.SVGElement;
  g.MutationObserver = dom.window.MutationObserver;
  g.NodeFilter = dom.window.NodeFilter;
  g.getComputedStyle = dom.window.getComputedStyle;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const mockClipboard = {
    writeText: async (text: string) => {
      if (options.clipboardFails) {
        throw new Error('Clipboard denied');
      }
      copiedTexts.push(text);
    },
  };

  Object.defineProperty(dom.window.navigator, 'clipboard', {
    configurable: true,
    value: mockClipboard,
  });

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: dom.window.navigator,
  });

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    copiedTexts,
    cleanup: () => {
      g.window = prev.window;
      g.document = prev.document;
      g.HTMLElement = prev.HTMLElement;
      g.Node = prev.Node;
      g.Element = prev.Element;
      g.Event = prev.Event;
      g.CustomEvent = prev.CustomEvent;
      g.EventTarget = prev.EventTarget;
      g.MouseEvent = prev.MouseEvent;
      g.KeyboardEvent = prev.KeyboardEvent;
      g.SVGElement = prev.SVGElement;
      g.MutationObserver = prev.MutationObserver;
      g.NodeFilter = prev.NodeFilter;
      g.getComputedStyle = prev.getComputedStyle;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      if (prevNavigatorDesc) {
        Object.defineProperty(globalThis, 'navigator', prevNavigatorDesc);
      }
      dom.window.close();
    },
  };
}

function makeAuthValue(overrides: {
  googleAccessToken?: string | null;
  signInWithGoogle?: () => Promise<User>;
  requestGoogleMeetAccess?: () => Promise<string | null>;
} = {}) {
  return {
    user: { uid: 'u-1', email: 'planner@capewise.test' } as User,
    claims: null,
    loading: false,
    isAuthReady: true,
    googleAccessToken: overrides.googleAccessToken ?? null,
    signInWithGoogle: overrides.signInWithGoogle ?? (async () => ({ uid: 'u-1' } as User)),
    requestGoogleMeetAccess: overrides.requestGoogleMeetAccess ?? (async () => null),
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    logout: async () => {},
    isSuperAdmin: () => false,
    hasPermission: () => true,
    role: 'standard_user',
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  };
}

function findButtonByText(container: HTMLElement, text: string): HTMLButtonElement | null {
  const buttons = Array.from(container.querySelectorAll('button'));
  return (
    (buttons.find((btn) => btn.textContent?.includes(text)) as HTMLButtonElement | undefined) ?? null
  );
}

describe('CollaborationPanel', () => {
  let env: DomEnv | null = null;
  let unmountRoot: (() => Promise<void>) | null = null;
  const originalFetch = globalThis.fetch;

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    if (unmountRoot) {
      await unmountRoot();
      unmountRoot = null;
    }
    if (env) {
      env.cleanup();
      env = null;
    }
  });

  async function mountPanel(options: {
    googleAccessToken?: string | null;
    signInWithGoogle?: () => Promise<User>;
    requestGoogleMeetAccess?: () => Promise<string | null>;
    getShareUrl?: () => string;
    onShareMapLink?: () => Promise<boolean | void> | boolean | void;
    onClose?: () => void;
    clipboardFails?: boolean;
  } = {}) {
    env = setupDom({ clipboardFails: options.clipboardFails });
    const [{ createRoot }, panelMod] = await Promise.all([
      import('react-dom/client'),
      import('../CollaborationPanel'),
    ]);
    CollaborationPanel = panelMod.CollaborationPanel;
    const root = createRoot(env.container);

    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const renderWithAuth = async (token: string | null) => {
      await act(async () => {
        root.render(
          <AuthContext.Provider
            value={makeAuthValue({
              googleAccessToken: token,
              signInWithGoogle: options.signInWithGoogle,
              requestGoogleMeetAccess: options.requestGoogleMeetAccess,
            })}
          >
            <CollaborationPanel
              onClose={options.onClose}
              getShareUrl={options.getShareUrl}
              onShareMapLink={options.onShareMapLink}
            />
          </AuthContext.Provider>
        );
      });
    };

    await renderWithAuth(options.googleAccessToken ?? null);

    return {
      container: env.container,
      copiedTexts: env.copiedTexts,
      rerenderWithToken: renderWithAuth,
    };
  }

  it('provisions a real Google Meet room via POST spaces API and supports Copy, Join Now, and combined invite copy', async () => {
    const mapShareUrl =
      'https://capewise.app/app/map?lat=-33.9249&lng=18.4241&z=15&layers=cadastre&base=streets';
    let fetchUrl = '';
    let fetchMethod = '';
    let authHeader = '';

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      fetchUrl = String(input);
      fetchMethod = init?.method ?? '';
      authHeader = (init?.headers as Record<string, string>)?.Authorization ?? '';
      return new Response(
        JSON.stringify({
          name: 'spaces/live-space-1',
          meetingUri: 'https://meet.google.com/abc-defg-hij',
          meetingCode: 'abc-defg-hij',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const { container, copiedTexts } = await mountPanel({
      googleAccessToken: 'mock-google-workspace-access-token',
      getShareUrl: () => mapShareUrl,
    });

    // Placeholder Team Workspace / multiplayer canvas copy must be completely removed
    assert.equal(container.textContent?.includes('Team Workspace'), false);
    assert.equal(container.textContent?.includes('multiplayer canvas'), false);

    const createBtn = findButtonByText(container, 'Create Video Meeting');
    assert.ok(createBtn, 'Create Video Meeting button should render');

    await act(async () => {
      createBtn.click();
    });

    assert.equal(fetchUrl, GOOGLE_MEET_SPACES_ENDPOINT);
    assert.equal(fetchMethod, 'POST');
    assert.equal(authHeader, 'Bearer mock-google-workspace-access-token');

    const meetUrlDisplay = container.querySelector(
      'span[title="https://meet.google.com/abc-defg-hij"]'
    );
    assert.equal(meetUrlDisplay?.textContent?.trim(), 'https://meet.google.com/abc-defg-hij');

    const joinLink = container.querySelector(
      'a[href="https://meet.google.com/abc-defg-hij"]'
    ) as HTMLAnchorElement | null;
    assert.ok(joinLink, 'Join Now anchor should point to provisioned meetingUri');
    assert.equal(joinLink.target, '_blank');

    const copyMeetBtn = container.querySelector(
      'button[aria-label="Copy meeting link to clipboard"]'
    ) as HTMLButtonElement | null;
    assert.ok(copyMeetBtn, 'Copy meeting link button should render');

    await act(async () => {
      copyMeetBtn.click();
    });
    assert.equal(copiedTexts[0], 'https://meet.google.com/abc-defg-hij');

    const copyInviteBtn = findButtonByText(container, 'Copy Invite + Map Link');
    assert.ok(copyInviteBtn, 'Copy Invite + Map Link button should render');

    await act(async () => {
      copyInviteBtn.click();
    });
    assert.equal(copiedTexts.length, 2);
    assert.equal(
      copiedTexts[1],
      buildSpatialReviewInviteText('https://meet.google.com/abc-defg-hij', mapShareUrl)
    );
  });

  it('requests incremental Meet-only consent when token is missing and provisions a room on approval', async () => {
    let consentCalls = 0;
    let authHeader = '';

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      authHeader = (init?.headers as Record<string, string>)?.Authorization ?? '';
      return new Response(
        JSON.stringify({
          name: 'spaces/incremental-1',
          meetingUri: 'https://meet.google.com/inc-meet-123',
          meetingCode: 'inc-meet-123',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const { container } = await mountPanel({
      googleAccessToken: null,
      requestGoogleMeetAccess: async () => {
        consentCalls += 1;
        return 'incremental-meet-only-session';
      },
    });

    const createBtn = findButtonByText(container, 'Create Video Meeting');
    assert.ok(createBtn);

    await act(async () => {
      createBtn.click();
    });

    assert.equal(consentCalls, 1, 'Create Video Meeting should request Meet-only incremental consent');
    assert.equal(authHeader, 'Bearer incremental-meet-only-session');
    const meetUrlDisplay = container.querySelector(
      'span[title="https://meet.google.com/inc-meet-123"]'
    );
    assert.equal(meetUrlDisplay?.textContent?.trim(), 'https://meet.google.com/inc-meet-123');
  });

  it('prompts user to connect Google Meet when incremental consent returns no token and never creates a fake URL', async () => {
    let fetchCalled = false;
    let meetConsentCalls = 0;

    globalThis.fetch = (async () => {
      fetchCalled = true;
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    const { container, rerenderWithToken } = await mountPanel({
      googleAccessToken: null,
      requestGoogleMeetAccess: async () => {
        meetConsentCalls += 1;
        return null;
      },
    });

    const createBtn = findButtonByText(container, 'Create Video Meeting');
    assert.ok(createBtn);

    await act(async () => {
      createBtn.click();
    });

    assert.equal(meetConsentCalls, 1, 'Create Video Meeting should invoke requestGoogleMeetAccess');
    assert.equal(fetchCalled, false, 'should not call Meet API without a token');
    assert.equal(
      container.querySelector('a[href]'),
      null,
      'must never render a join link without a token'
    );
    const renderedUrls = (container.textContent ?? '').match(/https?:\/\/\S+/g) ?? [];
    assert.deepEqual(renderedUrls, [], 'must never fabricate a fake meet URL');
    assert.ok(container.textContent?.includes('Google Meet access required'));

    const connectBtn = findButtonByText(container, 'Connect Google Meet');
    assert.ok(connectBtn, 'Connect Google Meet button should be shown');

    await act(async () => {
      connectBtn.click();
    });

    assert.equal(meetConsentCalls, 2, 'Connect Google Meet should invoke requestGoogleMeetAccess');

    // Once AuthContext supplies a token, the warning prompt clears
    await rerenderWithToken('newly-acquired-google-token');
    assert.equal(container.textContent?.includes('Google Meet access required'), false);
  });

  it('surfaces inline error feedback on API failure and recovers on Retry', async () => {
    let attempt = 0;

    globalThis.fetch = (async () => {
      attempt += 1;
      if (attempt === 1) {
        return new Response(
          JSON.stringify({ error: { message: 'Quota exceeded' } }),
          { status: 429, statusText: 'Too Many Requests', headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          name: 'spaces/recovered-1',
          meetingUri: 'https://meet.google.com/rec-over-123',
          meetingCode: 'rec-over-123',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const { container } = await mountPanel({
      googleAccessToken: 'mock-google-workspace-access-token',
    });

    const createBtn = findButtonByText(container, 'Create Video Meeting');
    assert.ok(createBtn);

    await act(async () => {
      createBtn.click();
    });

    assert.equal(attempt, 1);
    const alertEl = container.querySelector('[role="alert"]');
    assert.ok(alertEl, 'inline error alert should render on failure');
    assert.ok(alertEl.textContent?.includes('Google Meet creation limit reached'));

    const retryBtn = findButtonByText(container, 'Retry');
    assert.ok(retryBtn, 'Retry button should render for retryable Meet API error');

    await act(async () => {
      retryBtn.click();
    });

    assert.equal(attempt, 2);
    const recoveredUrlDisplay = container.querySelector(
      'span[title="https://meet.google.com/rec-over-123"]'
    );
    assert.equal(recoveredUrlDisplay?.textContent?.trim(), 'https://meet.google.com/rec-over-123');
  });

  it('shows Connect Google Meet prompt when Meet API returns 401 Unauthorized', async () => {
    let meetConsentCalled = false;

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: { message: 'Invalid Credentials' } }), {
        status: 401,
        statusText: 'Unauthorized',
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const { container } = await mountPanel({
      googleAccessToken: 'stale-access-token',
      requestGoogleMeetAccess: async () => {
        meetConsentCalled = true;
        return 'refreshed-meet-session';
      },
    });

    const createBtn = findButtonByText(container, 'Create Video Meeting');
    assert.ok(createBtn);

    await act(async () => {
      createBtn.click();
    });

    assert.ok(container.textContent?.includes('Google Workspace session has expired'));
    const connectBtn = findButtonByText(container, 'Connect Google Meet');
    assert.ok(connectBtn);

    await act(async () => {
      connectBtn.click();
    });
    assert.equal(meetConsentCalled, true);
  });

  it('copies the canonical map share link from Share Current Map View and shows confirmation', async () => {
    const canonicalUrl =
      'https://capewise.app/app/map?lat=-33.9249&lng=18.4241&z=14&layers=zoning&base=satellite';
    let shareHandlerCalls = 0;

    const { container } = await mountPanel({
      googleAccessToken: 'mock-google-workspace-access-token',
      getShareUrl: () => canonicalUrl,
      onShareMapLink: async () => {
        shareHandlerCalls += 1;
        await navigator.clipboard.writeText(canonicalUrl);
        return true;
      },
    });

    assert.ok(container.textContent?.includes('Share Current Map View'));
    const copyMapBtn = findButtonByText(container, 'Copy Map Link');
    assert.ok(copyMapBtn, 'Copy Map Link button should render');

    await act(async () => {
      copyMapBtn.click();
    });

    assert.equal(shareHandlerCalls, 1);
    assert.equal(env!.copiedTexts[0], canonicalUrl);
    assert.ok(container.textContent?.includes('Map Link Copied'));
  });

  it('renders as a non-modal Radix dialog, dismisses on Escape, and restores focus to trigger', async () => {
    env = setupDom();
    const [{ createRoot }, panelMod] = await Promise.all([
      import('react-dom/client'),
      import('../CollaborationPanel'),
    ]);
    CollaborationPanel = panelMod.CollaborationPanel;
    const authValue = makeAuthValue({ googleAccessToken: 'mock-token' });
    let closedCount = 0;

    function Harness() {
      const [open, setOpen] = React.useState(false);
      return (
        <div>
          <button type="button" data-testid="collab-trigger" onClick={() => setOpen(true)}>
            Spatial Meet
          </button>
          <AuthContext.Provider value={authValue as never}>
            <CollaborationPanel
              open={open}
              onClose={() => {
                closedCount += 1;
                setOpen(false);
              }}
            />
          </AuthContext.Provider>
        </div>
      );
    }

    const localRoot = createRoot(env.container);
    try {
      await act(async () => {
        localRoot.render(<Harness />);
      });

      const trigger = env.container.querySelector<HTMLButtonElement>('[data-testid="collab-trigger"]')!;
      assert.ok(trigger);

      await act(async () => {
        trigger.focus();
        trigger.click();
      });

      const dialog = env.container.querySelector('[role="dialog"]');
      assert.ok(dialog, 'CollaborationPanel must render role="dialog"');
      assert.equal(dialog.getAttribute('aria-modal'), null, 'Non-modal dialog must not set aria-modal="true"');
      assert.ok(dialog.getAttribute('aria-labelledby'), 'CollaborationPanel must have an accessible DialogTitle');

      await act(async () => {
        env!.dom.window.document.dispatchEvent(
          new env!.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        );
      });
      // Allow Radix FocusScope setTimeout(0) unmount auto-focus to complete
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 15));
      });

      assert.equal(closedCount, 1, 'Escape must dismiss CollaborationPanel once');
      assert.equal(env.container.querySelector('[role="dialog"]'), null, 'Dialog must close after Escape');
      assert.equal(
        env.dom.window.document.activeElement,
        trigger,
        'Focus must restore to the trigger button after Escape dismissal'
      );
    } finally {
      await act(async () => {
        localRoot.unmount();
      });
    }
  });

  it('maps auth/user-mismatch and auth/credential-already-in-use to actionable signed-in account guidance', async () => {
    const mismatchErr = Object.assign(new Error('Firebase: Error (auth/user-mismatch).'), {
      code: 'auth/user-mismatch',
    });
    const collisionErr = Object.assign(
      new Error('Firebase: Error (auth/credential-already-in-use).'),
      { code: 'auth/credential-already-in-use' }
    );
    let attempt = 0;

    const { container } = await mountPanel({
      googleAccessToken: null,
      requestGoogleMeetAccess: async () => {
        attempt += 1;
        throw attempt === 1 ? mismatchErr : collisionErr;
      },
    });

    const createBtn = findButtonByText(container, 'Create Video Meeting');
    assert.ok(createBtn);

    await act(async () => {
      createBtn.click();
    });

    assert.ok(
      container.textContent?.includes('planner@capewise.test'),
      'Mismatch error should guide user to authorize with their signed-in Google account email'
    );
    assert.ok(
      container.textContent?.includes('Selecting a different Google account is not allowed'),
      'Mismatch error should clearly explain why the account was rejected'
    );

    const connectBtn = findButtonByText(container, 'Connect Google Meet');
    assert.ok(connectBtn);

    await act(async () => {
      connectBtn.click();
    });

    assert.ok(
      container.textContent?.includes('already linked to another CapeWise account'),
      'Credential collision error should explain that the Google account belongs to another account'
    );
  });
});
