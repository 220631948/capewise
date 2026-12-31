/**
 * ============================================================
 * FILE: src/components/workspace/__tests__/PropertyWorkspacePanel.workspaceCompliance.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying POPIA/ECTA compliance and incremental Google Workspace
 *   consent in PropertyWorkspacePanel:
 *   - Zero calls to people.googleapis.com, chat.googleapis.com, or keep.googleapis.com on mount
 *   - Saving a property note only posts to /api/db/property-notes/${propId} (no silent Keep push)
 *   - Explicit "Load Google Contacts" requests only contacts.readonly and never pre-selects a contact
 *   - Explicit "Load Chat Spaces" requests only chat.spaces.readonly
 *   - Workspace actions request only their minimum required scope incrementally
 *   - Gmail dispatch is gated on recipient consent, omits hardcoded Flood Hazards Verification: CLEAR,
 *     appends POPIA Section 69 & ECTA Section 45 opt-out notice, and writes a metadata-only audit entry
 * ============================================================
 */

import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { User } from 'firebase/auth';
import { GOOGLE_WORKSPACE_SCOPES } from '@/lib/googleWorkspaceScopes';

function makeJsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Error',
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost:5173/app/parcel/101',
  });
  const g = globalThis as unknown as Record<string, unknown>;
  const saved: Record<string, unknown> = {
    window: g.window,
    document: g.document,
    EventTarget: g.EventTarget,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    PointerEvent: g.PointerEvent,
    KeyboardEvent: g.KeyboardEvent,
    FocusEvent: g.FocusEvent,
    Node: g.Node,
    NodeFilter: g.NodeFilter,
    Element: g.Element,
    HTMLElement: g.HTMLElement,
    HTMLFormElement: g.HTMLFormElement,
    HTMLSelectElement: g.HTMLSelectElement,
    HTMLInputElement: g.HTMLInputElement,
    HTMLTextAreaElement: g.HTMLTextAreaElement,
    HTMLButtonElement: g.HTMLButtonElement,
    SVGElement: g.SVGElement,
    DocumentFragment: g.DocumentFragment,
    MutationObserver: g.MutationObserver,
    ResizeObserver: g.ResizeObserver,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.PointerEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.FocusEvent = dom.window.FocusEvent;
  g.Node = dom.window.Node;
  g.NodeFilter = dom.window.NodeFilter;
  g.Element = dom.window.Element;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.HTMLSelectElement = dom.window.HTMLSelectElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.SVGElement = dom.window.SVGElement;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  const rAF = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const cAF = (id: number) => clearTimeout(id);
  g.requestAnimationFrame = rAF;
  g.cancelAnimationFrame = cAF;
  (dom.window as unknown as Record<string, unknown>).requestAnimationFrame = rAF;
  (dom.window as unknown as Record<string, unknown>).cancelAnimationFrame = cAF;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const [key, value] of Object.entries(saved)) {
        g[key] = value;
      }
      dom.window.close();
    },
  };
}

function setReactInputValue(
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string,
  dom: JSDOM
) {
  const proto =
    element instanceof dom.window.HTMLTextAreaElement
      ? dom.window.HTMLTextAreaElement.prototype
      : dom.window.HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  descriptor?.set?.call(element, value);
  element.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  element.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
}

function decodeBase64Url(raw: string): string {
  const padded = raw.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (raw.length % 4)) % 4);
  return Buffer.from(padded, 'base64').toString('utf8');
}

async function flushMicrotasks(turns = 8) {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
}

function getButtons(root: ParentNode): HTMLButtonElement[] {
  return Array.from(root.querySelectorAll('button')) as HTMLButtonElement[];
}

function parseRequestUrl(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

function isGoogleApisHost(hostname: string): boolean {
  return hostname === 'googleapis.com' || hostname.endsWith('.googleapis.com');
}

function makeMockUser(): User {
  return {
    uid: 'user-compliance-1',
    email: 'analyst@capewise.test',
    displayName: 'Analyst',
    getIdToken: async () => 'firebase-session-credential',
  } as unknown as User;
}

describe('PropertyWorkspacePanel incremental consent & Gmail compliance', () => {
  it('makes zero googleapis.com calls on mount or note save', async () => {
    const { dom, container, cleanup } = setupDom();
    const originalFetch = globalThis.fetch;
    const calledRequests: Array<{ method: string; url: string }> = [];

    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      calledRequests.push({ method, url });
      if (url.startsWith('/api/db/property-notes/') && method === 'POST') {
        return Promise.resolve(makeJsonResponse({ id: 'note-1' }, 201));
      }
      return Promise.resolve(makeJsonResponse([]));
    }) as typeof fetch;

    try {
      const { createRoot } = await import('react-dom/client');
      const { AuthContext } = await import('@/contexts/AuthContext');
      const { PropertyWorkspacePanel } = await import('@/components/workspace/PropertyWorkspacePanel');

      const root = createRoot(container);
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            {
              value: {
                user: makeMockUser(),
                claims: { tenantId: 'tenant-1' },
                loading: false,
                isAuthReady: true,
                googleAccessToken: 'baseline-profile-email-token',
                grantedGoogleScopes: ['profile', 'email'],
                hasGoogleScopes: () => false,
                requestGoogleScopes: async () => 'scoped-token',
                signInWithGoogle: async () => makeMockUser(),
                signUpWithEmail: async () => {},
                signInWithEmail: async () => {},
                logout: async () => {},
                isSuperAdmin: () => false,
                hasPermission: () => true,
                role: 'standard_user',
                refreshCustomClaims: async () => {},
                logPermissionDeniedError: () => {},
              },
            },
            React.createElement(PropertyWorkspacePanel, {
              parcel: { id: 'p-1', erfNumber: 'ERF-101', allotmentArea: 'Sea Point' },
              valuation: null,
              risk: null,
            })
          )
        );
        await flushMicrotasks();
      });

      // Zero googleapis.com calls on mount
      const googleApiCallsOnMount = calledRequests.filter(({ url }) => {
        const parsed = parseRequestUrl(url);
        return parsed !== null && isGoogleApisHost(parsed.hostname);
      });
      assert.deepEqual(googleApiCallsOnMount, [], 'Mount must not call any googleapis.com endpoints');

      // Save a property note and assert zero Keep API calls
      const noteTitleInput = container.querySelector('input[placeholder="Note Title"]') as HTMLInputElement;
      const noteBodyInput = container.querySelector(
        'textarea[placeholder="Notes body, site characteristics..."]'
      ) as HTMLTextAreaElement;
      const saveNoteBtn = getButtons(container).find((b) => b.textContent?.includes('Save Note'));
      assert.ok(noteTitleInput && noteBodyInput && saveNoteBtn);

      await act(async () => {
        setReactInputValue(noteTitleInput, 'Site Inspection Note', dom);
        setReactInputValue(noteBodyInput, 'Boundary wall verified.', dom);
      });
      await act(async () => {
        saveNoteBtn.closest('form')!.dispatchEvent(
          new dom.window.Event('submit', { bubbles: true, cancelable: true })
        );
        await flushMicrotasks(10);
      });

      assert.ok(
        calledRequests.some(
          ({ method, url }) => method === 'POST' && url === '/api/db/property-notes/ERF-101'
        ),
        'Note save must POST to /api/db/property-notes/ERF-101'
      );
      const keepCalls = calledRequests.filter(({ url }) => {
        const parsed = parseRequestUrl(url);
        return parsed !== null && parsed.hostname === 'keep.googleapis.com';
      });
      assert.deepEqual(keepCalls, [], 'Note save must never silently POST to Google Keep');

      await act(async () => {
        root.unmount();
      });
    } finally {
      globalThis.fetch = originalFetch;
      cleanup();
    }
  });

  it('requests minimal scopes on explicit Contacts and Chat loads without pre-selecting a contact', async () => {
    const { container, cleanup } = setupDom();
    const originalFetch = globalThis.fetch;
    const requestedScopes: string[][] = [];
    const calledUrls: string[] = [];

    globalThis.fetch = ((input: RequestInfo | URL) => {
      const url = String(input);
      calledUrls.push(url);
      const parsed = parseRequestUrl(url);
      if (parsed?.hostname === 'people.googleapis.com') {
        return Promise.resolve(
          makeJsonResponse({
            connections: [
              {
                names: [{ displayName: 'Jane Surveyor' }],
                emailAddresses: [{ value: 'jane@surveyors.example' }],
              },
            ],
          })
        );
      }
      if (parsed?.hostname === 'chat.googleapis.com' && parsed.pathname === '/v1/spaces') {
        return Promise.resolve(
          makeJsonResponse({
            spaces: [{ name: 'spaces/AAA123', displayName: 'Ops Room' }],
          })
        );
      }
      return Promise.resolve(makeJsonResponse([]));
    }) as typeof fetch;

    try {
      const { createRoot } = await import('react-dom/client');
      const { AuthContext } = await import('@/contexts/AuthContext');
      const { PropertyWorkspacePanel } = await import('@/components/workspace/PropertyWorkspacePanel');

      const root = createRoot(container);
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            {
              value: {
                user: makeMockUser(),
                claims: { tenantId: 'tenant-1' },
                loading: false,
                isAuthReady: true,
                googleAccessToken: 'baseline-token',
                grantedGoogleScopes: ['profile', 'email'],
                hasGoogleScopes: () => false,
                requestGoogleScopes: async (scopes) => {
                  requestedScopes.push([...scopes]);
                  return 'incremental-feature-token';
                },
                signInWithGoogle: async () => makeMockUser(),
                signUpWithEmail: async () => {},
                signInWithEmail: async () => {},
                logout: async () => {},
                isSuperAdmin: () => false,
                hasPermission: () => true,
                role: 'standard_user',
                refreshCustomClaims: async () => {},
                logPermissionDeniedError: () => {},
              },
            },
            React.createElement(PropertyWorkspacePanel, {
              parcel: { id: 'p-2', erfNumber: 'ERF-202', allotmentArea: 'Gardens' },
              valuation: null,
              risk: null,
            })
          )
        );
        await flushMicrotasks();
      });

      const loadContactsBtn = getButtons(container).find((b) =>
        b.textContent?.includes('Load Google Contacts')
      );
      assert.ok(loadContactsBtn, 'Explicit Load Google Contacts button must render');

      await act(async () => {
        loadContactsBtn.click();
        await flushMicrotasks();
      });

      assert.deepEqual(requestedScopes[0], [...GOOGLE_WORKSPACE_SCOPES.CONTACTS_READ]);
      const emailInput = container.querySelector(
        'input[placeholder="Enter recipient email address..."]'
      ) as HTMLInputElement | null;
      assert.equal(emailInput?.value, '', 'Contacts load must never pre-select a third-party email');

      const loadSpacesBtn = getButtons(container).find((b) =>
        b.textContent?.includes('Load Chat Spaces')
      );
      assert.ok(loadSpacesBtn, 'Explicit Load Chat Spaces button must render');

      await act(async () => {
        loadSpacesBtn.click();
        await flushMicrotasks();
      });

      assert.deepEqual(requestedScopes[1], [...GOOGLE_WORKSPACE_SCOPES.CHAT_READ]);
      assert.ok(
        calledUrls.some((u) => {
          const parsed = parseRequestUrl(u);
          return parsed?.hostname === 'chat.googleapis.com' && parsed.pathname === '/v1/spaces';
        })
      );

      await act(async () => {
        root.unmount();
      });
    } finally {
      globalThis.fetch = originalFetch;
      cleanup();
    }
  });

  it('gates Gmail dispatch on consent, includes POPIA/ECTA opt-out, removes hardcoded CLEAR flood claim, and logs audit metadata', async () => {
    const { dom, container, cleanup } = setupDom();
    const originalFetch = globalThis.fetch;
    const requestedScopes: string[][] = [];
    let gmailPayloadRaw = '';
    let auditPayload: Record<string, unknown> | null = null;
    let gmailCallCount = 0;

    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url === 'https://gmail.googleapis.com/v1/users/me/messages/send' && method === 'POST') {
        gmailCallCount += 1;
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { raw?: string };
        gmailPayloadRaw = parsed.raw ?? '';
        return Promise.resolve(makeJsonResponse({ id: 'msg-1' }));
      }
      if (url === '/api/admin/audit-log' && method === 'POST') {
        auditPayload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return Promise.resolve(makeJsonResponse({ success: true, id: 'audit-1' }));
      }
      return Promise.resolve(makeJsonResponse([]));
    }) as typeof fetch;

    try {
      const { createRoot } = await import('react-dom/client');
      const { AuthContext } = await import('@/contexts/AuthContext');
      const { PropertyWorkspacePanel } = await import('@/components/workspace/PropertyWorkspacePanel');

      const root = createRoot(container);
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            {
              value: {
                user: makeMockUser(),
                claims: { tenantId: 'tenant-1' },
                loading: false,
                isAuthReady: true,
                googleAccessToken: 'baseline-token',
                grantedGoogleScopes: ['profile', 'email'],
                hasGoogleScopes: () => false,
                requestGoogleScopes: async (scopes) => {
                  requestedScopes.push([...scopes]);
                  return 'gmail-send-scoped-token';
                },
                signInWithGoogle: async () => makeMockUser(),
                signUpWithEmail: async () => {},
                signInWithEmail: async () => {},
                logout: async () => {},
                isSuperAdmin: () => false,
                hasPermission: () => true,
                role: 'standard_user',
                refreshCustomClaims: async () => {},
                logPermissionDeniedError: () => {},
              },
            },
            React.createElement(PropertyWorkspacePanel, {
              parcel: { id: 'p-3', erfNumber: 'ERF-303', allotmentArea: 'Claremont', zoning: 'SR1' },
              valuation: { estimatedValue: 4500000 },
              risk: null,
            })
          )
        );
        await flushMicrotasks();
      });

      const emailInput = container.querySelector(
        'input[placeholder="Enter recipient email address..."]'
      ) as HTMLInputElement;
      const sendBtn = getButtons(container).find((b) =>
        b.textContent?.includes('Dispatch Gmail Summary')
      );
      assert.ok(emailInput && sendBtn);

      await act(async () => {
        setReactInputValue(emailInput, 'client@buyer.example', dom);
      });

      // Blocked before consent is checked
      assert.equal(sendBtn.disabled, true, 'Dispatch button must be disabled until recipient consent is checked');
      await act(async () => {
        sendBtn.click();
        await flushMicrotasks();
      });
      assert.equal(gmailCallCount, 0, 'Gmail API must not be called without recipient consent');

      // Check consent checkbox
      const consentCheckbox = container.querySelector('#gmail-consent-chk') as HTMLButtonElement | null;
      assert.ok(consentCheckbox, 'Recipient consent checkbox must render');
      await act(async () => {
        consentCheckbox.click();
        await flushMicrotasks();
      });
      assert.equal(sendBtn.disabled, false, 'Dispatch button should enable once consent is confirmed');

      // Open confirmation dialog and confirm send
      await act(async () => {
        sendBtn.click();
        await flushMicrotasks();
      });

      const confirmSendBtn = getButtons(dom.window.document).find(
        (b) => b.textContent?.trim() === 'Send Email'
      );
      assert.ok(confirmSendBtn, 'Confirm Send Email button should appear');

      await act(async () => {
        confirmSendBtn.click();
        await flushMicrotasks(12);
      });

      assert.deepEqual(requestedScopes, [[...GOOGLE_WORKSPACE_SCOPES.GMAIL_SEND]]);
      assert.equal(gmailCallCount, 1);

      const decodedRfc = decodeBase64Url(gmailPayloadRaw);
      assert.equal(
        decodedRfc.includes('Flood Hazards Verification: CLEAR'),
        false,
        'Outbound email must never contain hardcoded Flood Hazards Verification: CLEAR'
      );
      assert.ok(
        decodedRfc.includes('Not verified'),
        'Outbound email must show Not verified when parcel flood data is absent'
      );
      assert.ok(
        decodedRfc.includes('POPIA Section 69') && decodedRfc.includes('ECTA Section 45'),
        'Outbound email must include POPIA Section 69 and ECTA Section 45 opt-out notice'
      );

      assert.ok(auditPayload, 'Gmail dispatch must post a metadata-only audit entry to /api/admin/audit-log');
      assert.equal(auditPayload.action, 'gmail_appraisal_dispatched');
      assert.equal(auditPayload.targetId, 'ERF-303');
      const metadata = auditPayload.metadata as Record<string, unknown>;
      assert.equal(metadata.recipientDomain, 'buyer.example');
      assert.equal(metadata.consentConfirmed, true);
      assert.equal(metadata.optOutNoticeIncluded, true);
      assert.equal(metadata.floodVerificationStatus, 'Not verified');

      await act(async () => {
        root.unmount();
      });
    } finally {
      globalThis.fetch = originalFetch;
      cleanup();
    }
  });
});
