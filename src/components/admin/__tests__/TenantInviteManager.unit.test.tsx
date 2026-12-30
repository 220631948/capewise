/**
 * ============================================================
 * FILE: src/components/admin/__tests__/TenantInviteManager.unit.test.tsx
 * PURPOSE:
 *   Unit tests for TenantInviteManager verifying that revoking an
 *   organization invitation requires explicit confirmation through
 *   ConfirmDialog, displays invite details accurately, cancels cleanly
 *   with focus restoration, and keeps focus off document.body when
 *   confirmed revocation unmounts the row's revoke button.
 *
 * RESPONSIBILITIES:
 *   - Verify clicking revoke opens ConfirmDialog without issuing DELETE
 *   - Verify dialog description shows invite code, role, and email (or open fallback)
 *   - Verify Cancel closes ConfirmDialog without DELETE and restores focus to trigger
 *   - Verify Confirm issues DELETE /api/admin/invites/:code, refreshes table, and
 *     moves focus to the fallback container after the revoke button unmounts
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/components/admin/TenantInviteManager.tsx
 *   (WCAG 2.2 SC 3.3.4 / Technique G168).
 *
 * KEY ELEMENTS:
 *   - JSDOM + React 19 createRoot test harness with mocked fetch & Firebase auth
 *   - Behavioral assertions for dialog content, network calls, and focus management
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - ../TenantInviteManager, @/contexts/useProfile, @/lib/firebase
 *
 * DATA FLOW:
 *   Input: mocked GET/DELETE /api/admin/invites responses and simulated button clicks
 *   Output: assertions on AlertDialog DOM, fetch calls, and document.activeElement
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created unit test suite for ConfirmDialog-guarded invite revocation.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/components/admin/__tests__/TenantInviteManager.unit.test.tsx`.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { ProfileContext, type ProfileContextValue } from '@/contexts/useProfile';
import type { TenantInviteItem } from '../TenantInviteManager';

const mockProfileValue: ProfileContextValue = {
  profile: {
    uid: 'admin-1',
    fullName: 'Tenant Admin',
    role: 'tenant_admin',
    tenantId: 'tenant-1',
    defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
    defaultZoom: 14,
    defaultBasemap: 'streets',
    theme: 'light',
  },
  loading: false,
  error: null,
  updateProfile: async () => {},
  isAdmin: true,
  isSuperAdmin: false,
  isTenantAdmin: true,
  browseMode: 'admin',
  toggleBrowseMode: () => {},
  setBrowseMode: () => {},
};

const futureExpiry = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();

function makeInvites(): TenantInviteItem[] {
  return [
    {
      code: 'INV-LOCKED-1',
      tenantId: 'tenant-1',
      tenantName: 'Cape Urban Analytics',
      role: 'tenant_admin',
      targetEmail: 'analyst@capewise.co.za',
      active: true,
      usedCount: 0,
      maxUses: 1,
      createdAt: new Date().toISOString(),
      expiresAt: futureExpiry,
      revokedAt: null,
    },
    {
      code: 'INV-OPEN-2',
      tenantId: 'tenant-1',
      tenantName: 'Cape Urban Analytics',
      role: 'standard_user',
      targetEmail: null,
      email: null,
      active: true,
      usedCount: 0,
      maxUses: 5,
      createdAt: new Date().toISOString(),
      expiresAt: futureExpiry,
      revokedAt: null,
    },
  ];
}

interface FetchCall {
  url: string;
  method: string;
  authorization?: string;
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function withInviteManagerDom(
  initialInvites: TenantInviteItem[],
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    fetchCalls: FetchCall[];
  }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/users',
  });

  const globals = [
    'window',
    'document',
    'localStorage',
    'EventTarget',
    'Event',
    'CustomEvent',
    'MouseEvent',
    'KeyboardEvent',
    'FocusEvent',
    'PointerEvent',
    'NodeFilter',
    'HTMLElement',
    'HTMLButtonElement',
    'HTMLInputElement',
    'HTMLSelectElement',
    'HTMLFormElement',
    'SVGElement',
    'Element',
    'Node',
    'MutationObserver',
    'ResizeObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'fetch',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const saved = new Map<string, unknown>();
  for (const key of globals) {
    saved.set(key, (globalThis as Record<string, unknown>)[key]);
  }

  const g = globalThis as Record<string, unknown>;
  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.FocusEvent = dom.window.FocusEvent;
  g.PointerEvent = dom.window.MouseEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLSelectElement = dom.window.HTMLSelectElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame =
    dom.window.requestAnimationFrame?.bind(dom.window) ?? ((cb: FrameRequestCallback) => setTimeout(cb, 0));
  g.cancelAnimationFrame =
    dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id));
  g.IS_REACT_ACT_ENVIRONMENT = true;

  let currentInvites = initialInvites.map((inv) => ({ ...inv }));
  const fetchCalls: FetchCall[] = [];

  g.fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method || 'GET').toUpperCase();
    const headers = init?.headers as Record<string, string> | undefined;
    fetchCalls.push({
      url,
      method,
      authorization: headers?.Authorization,
    });

    if (method === 'GET' && url === '/api/admin/invites') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ invites: currentInvites }),
      } as Response;
    }

    if (method === 'DELETE' && url.startsWith('/api/admin/invites/')) {
      const code = decodeURIComponent(url.replace('/api/admin/invites/', ''));
      currentInvites = currentInvites.map((inv) =>
        inv.code === code
          ? { ...inv, active: false, revokedAt: new Date().toISOString() }
          : inv,
      );
      return {
        ok: true,
        status: 200,
        json: async () => ({ revoked: true, code }),
      } as Response;
    }

    return {
      ok: false,
      status: 404,
      json: async () => ({ error: 'Not found' }),
    } as Response;
  };

  const { auth } = await import('@/lib/firebase');
  const prevCurrentUserDescriptor = Object.getOwnPropertyDescriptor(auth, 'currentUser');
  const mockCurrentUser = {
    getIdToken: async () => 'test-id-token',
    _stopProactiveRefresh: () => {},
  };
  Object.defineProperty(auth, 'currentUser', {
    get: () => mockCurrentUser,
    set: () => {},
    configurable: true,
  });

  const { createRoot } = await import('react-dom/client');
  const { TenantInviteManager } = await import('../TenantInviteManager');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          ProfileContext.Provider,
          { value: mockProfileValue },
          React.createElement(TenantInviteManager),
        ),
      );
    });
    await flushMicrotasks();

    await fn({ dom, container, fetchCalls });
  } finally {
    await act(async () => {
      root.unmount();
    });
    if (prevCurrentUserDescriptor) {
      Object.defineProperty(auth, 'currentUser', prevCurrentUserDescriptor);
    } else {
      delete (auth as unknown as Record<string, unknown>).currentUser;
    }
    for (const [key, val] of saved.entries()) {
      (globalThis as Record<string, unknown>)[key] = val;
    }
    dom.window.close();
  }
}

test('TenantInviteManager opens ConfirmDialog with invite details on revoke click without issuing DELETE', async () => {
  await withInviteManagerDom(makeInvites(), async ({ dom, container, fetchCalls }) => {
    const revokeButtons = container.querySelectorAll<HTMLButtonElement>('[data-testid="revoke-invite-btn"]');
    assert.equal(revokeButtons.length, 2, 'Expected two active invite revoke buttons');

    await act(async () => {
      revokeButtons[0].focus();
      revokeButtons[0].click();
    });
    await flushMicrotasks();

    const dialog = dom.window.document.querySelector('[role="alertdialog"]');
    assert.ok(dialog, 'ConfirmDialog should open with role="alertdialog"');
    const dialogText = dialog.textContent || '';
    assert.match(dialogText, /Revoke Invitation/);
    assert.match(dialogText, /INV-LOCKED-1/);
    assert.match(dialogText, /tenant admin/i);
    assert.match(dialogText, /analyst@capewise\.co\.za/);

    const deleteCalls = fetchCalls.filter((c) => c.method === 'DELETE');
    assert.equal(deleteCalls.length, 0, 'Clicking revoke icon must not send DELETE before confirmation');
  });
});

test('TenantInviteManager renders open-email fallback without undefined for unlocked invites', async () => {
  await withInviteManagerDom(makeInvites(), async ({ dom, container }) => {
    const revokeButtons = container.querySelectorAll<HTMLButtonElement>('[data-testid="revoke-invite-btn"]');
    assert.equal(revokeButtons.length, 2);

    await act(async () => {
      revokeButtons[1].focus();
      revokeButtons[1].click();
    });
    await flushMicrotasks();

    const dialog = dom.window.document.querySelector('[role="alertdialog"]');
    assert.ok(dialog, 'ConfirmDialog should open for open invite');
    const dialogText = dialog.textContent || '';
    assert.match(dialogText, /INV-OPEN-2/);
    assert.match(dialogText, /standard user/i);
    assert.match(dialogText, /open to any email/i);
    assert.equal(dialogText.includes('undefined'), false, 'Dialog description must not render undefined');
  });
});

test('TenantInviteManager cancels revocation without DELETE and returns focus to the revoke button', async () => {
  await withInviteManagerDom(makeInvites(), async ({ dom, container, fetchCalls }) => {
    const revokeButton = container.querySelector<HTMLButtonElement>('[data-testid="revoke-invite-btn"]');
    assert.ok(revokeButton, 'Expected revoke button');

    await act(async () => {
      revokeButton.focus();
      revokeButton.click();
    });
    await flushMicrotasks();

    const dialog = dom.window.document.querySelector('[role="alertdialog"]');
    assert.ok(dialog, 'ConfirmDialog should be open');

    const cancelButton = (Array.from(dialog.querySelectorAll('button')) as HTMLButtonElement[]).find(
      (btn) => btn.textContent?.trim() === 'Cancel',
    );
    assert.ok(cancelButton, 'Expected Cancel button in ConfirmDialog');

    await act(async () => {
      cancelButton.click();
    });
    await flushMicrotasks();

    assert.equal(dom.window.document.querySelector('[role="alertdialog"]'), null, 'ConfirmDialog should close on Cancel');
    assert.equal(
      fetchCalls.filter((c) => c.method === 'DELETE').length,
      0,
      'Canceling confirmation must not call DELETE',
    );
    assert.equal(
      dom.window.document.activeElement,
      revokeButton,
      'Focus must return to the original revoke button after Cancel',
    );
  });
});

test('TenantInviteManager confirms revocation, sends DELETE, refreshes table, and keeps focus off document.body', async () => {
  await withInviteManagerDom(makeInvites(), async ({ dom, container, fetchCalls }) => {
    const initialRevokeButtons = container.querySelectorAll<HTMLButtonElement>('[data-testid="revoke-invite-btn"]');
    assert.equal(initialRevokeButtons.length, 2);
    const targetRevokeButton = initialRevokeButtons[0];

    await act(async () => {
      targetRevokeButton.focus();
      targetRevokeButton.click();
    });
    await flushMicrotasks();

    const dialog = dom.window.document.querySelector('[role="alertdialog"]');
    assert.ok(dialog, 'ConfirmDialog should be open');

    const confirmButton = (Array.from(dialog.querySelectorAll('button')) as HTMLButtonElement[]).find(
      (btn) => btn.textContent?.trim() === 'Revoke',
    );
    assert.ok(confirmButton, 'Expected Revoke confirm button in ConfirmDialog');

    await act(async () => {
      confirmButton.click();
    });
    await flushMicrotasks();

    assert.equal(dom.window.document.querySelector('[role="alertdialog"]'), null, 'ConfirmDialog should close after confirming');

    const deleteCalls = fetchCalls.filter((c) => c.method === 'DELETE');
    assert.equal(deleteCalls.length, 1, 'Confirming should issue exactly one DELETE call');
    assert.equal(deleteCalls[0].url, '/api/admin/invites/INV-LOCKED-1');
    assert.equal(deleteCalls[0].authorization, 'Bearer test-id-token');

    const getCalls = fetchCalls.filter((c) => c.method === 'GET' && c.url === '/api/admin/invites');
    assert.ok(getCalls.length >= 2, 'Table should refresh via GET /api/admin/invites after revocation');

    const remainingRevokeButtons = container.querySelectorAll<HTMLButtonElement>('[data-testid="revoke-invite-btn"]');
    assert.equal(remainingRevokeButtons.length, 1, 'Revoked row revoke button should be unmounted');
    assert.equal(targetRevokeButton.isConnected, false, 'Original revoke trigger should be detached from DOM');
    assert.match(container.textContent || '', /Revoked/, 'Revoked status badge should appear after refresh');

    const activeEl = dom.window.document.activeElement;
    assert.ok(activeEl, 'Document should have an activeElement after revocation');
    assert.notEqual(activeEl, dom.window.document.body, 'Focus must not fall back to document.body');
    assert.equal(container.contains(activeEl), true, 'Focus should land on a connected element inside TenantInviteManager');
    assert.equal(
      activeEl,
      remainingRevokeButtons[0],
      'useListDeletionFocus should move focus to the next active invite revoke button',
    );

    // Revoke the last remaining active invite and verify fallback focus moves to the section heading
    await act(async () => {
      remainingRevokeButtons[0].click();
    });
    await flushMicrotasks();

    const secondDialog = dom.window.document.querySelector('[role="alertdialog"]');
    assert.ok(secondDialog, 'ConfirmDialog should open for the last active invite');
    const secondConfirmButton = (Array.from(secondDialog.querySelectorAll('button')) as HTMLButtonElement[]).find(
      (btn) => btn.textContent?.trim() === 'Revoke',
    );
    assert.ok(secondConfirmButton, 'Expected Revoke confirm button for second invite');

    await act(async () => {
      secondConfirmButton.click();
    });
    await flushMicrotasks();

    assert.equal(container.querySelectorAll('[data-testid="revoke-invite-btn"]').length, 0);
    const heading = container.querySelector('h2');
    assert.ok(heading, 'Expected TenantInviteManager section heading');
    assert.equal(
      dom.window.document.activeElement,
      heading,
      'useListDeletionFocus should fall back to the invites heading when no active invites remain',
    );
  });
});
