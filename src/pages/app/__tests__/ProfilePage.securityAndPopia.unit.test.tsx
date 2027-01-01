/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ProfilePage.securityAndPopia.unit.test.tsx
 * PURPOSE:
 *   Unit tests for self-serve account security (password rotation, Google-only
 *   provider guidance, MFA enroll/remove/unavailable fallback), POPIA data
 *   export download, re-authenticated account deletion (including partial-failure
 *   fallback ticket), and commercial dossier NO PI (Redacted) default selector.
 *
 * RESPONSIBILITIES:
 *   - Verify email/password users can rotate passwords after re-authentication
 *   - Verify Google-only users see read-only provider guidance + Google security link
 *   - Verify MFA enrollment, removal, and graceful Identity Platform unavailable notice
 *   - Verify Export My Data calls GET /api/account/export and triggers JSON download
 *   - Verify Delete Account re-authenticates, calls DELETE /api/account, and signs out
 *   - Verify partial cleanup failure logs a fallback account_deletion support ticket
 *   - Verify DossierTierComparisonTable defaults to NO PI (Redacted) with getPopiaWarrantyNotice
 *
 * ARCHITECTURE ROLE:
 *   Automated UI regression suite discovered by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - JSDOM + React 19 createRoot + act harness
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-router
 *   - @/pages/app/ProfilePage, @/components/commercial/DossierTierComparisonTable
 *
 * DATA FLOW:
 *   Input: Mock AuthContext users, injected securityActionsOverride, and mocked fetch
 *   Output: DOM assertions and side-effect verification
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Made emailVerified configurable in withProfileDom and added
 *     tests for email verification resend, refresh, rate-limit error handling,
 *     and unlocking TOTP MFA setup once verified.
 *   - 2026-12-31: Added component tests for account deletion pre-flight blockers
 *     (active paid subscription, sole workspace admin), pre-flight retry, and
 *     in-dialog HTTP 409 handling without fallback support tickets.
 *   - 2026-12-30: Created regression suite for Auth security, POPIA export/delete,
 *     and dossier privacy mode selector.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import type { TotpSecret, User } from 'firebase/auth';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { AuthContext } from '@/contexts/AuthContext';
import { ProfileContext, type ProfileContextValue } from '@/contexts/useProfile';
import type { AccountSecurityActions } from '@/components/profile/AccountSecurityCard';
import { MfaUnavailableError, reloadCurrentUserVerification } from '@/lib/firebase';
import {
  DossierTierComparisonTable,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';
import { WD_STAT_01_NO_PI_CLEARED } from '@/config/complianceFlags';

interface DomHarnessOptions {
  providerIds?: string[];
  emailVerified?: boolean;
  securityActionsOverride?: AccountSecurityActions;
  downloadBlobOverride?: (blob: Blob, filename: string) => void;
  logout?: () => Promise<void>;
  fetchImpl?: typeof fetch;
}

async function withProfileDom(
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>,
  options: DomHarnessOptions = {},
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/profile',
  });

  const savedGlobals: Record<string, unknown> = {
    window: globalThis.window,
    document: globalThis.document,
    localStorage: (globalThis as Record<string, unknown>).localStorage,
    getComputedStyle: (globalThis as Record<string, unknown>).getComputedStyle,
    HTMLElement: (globalThis as Record<string, unknown>).HTMLElement,
    Element: (globalThis as Record<string, unknown>).Element,
    Node: (globalThis as Record<string, unknown>).Node,
    NodeFilter: (globalThis as Record<string, unknown>).NodeFilter,
    MutationObserver: (globalThis as Record<string, unknown>).MutationObserver,
    ResizeObserver: (globalThis as Record<string, unknown>).ResizeObserver,
    Event: (globalThis as Record<string, unknown>).Event,
    EventTarget: (globalThis as Record<string, unknown>).EventTarget,
    CustomEvent: (globalThis as Record<string, unknown>).CustomEvent,
    MouseEvent: (globalThis as Record<string, unknown>).MouseEvent,
    KeyboardEvent: (globalThis as Record<string, unknown>).KeyboardEvent,
    HTMLInputElement: (globalThis as Record<string, unknown>).HTMLInputElement,
    HTMLButtonElement: (globalThis as Record<string, unknown>).HTMLButtonElement,
    HTMLFormElement: (globalThis as Record<string, unknown>).HTMLFormElement,
    SVGElement: (globalThis as Record<string, unknown>).SVGElement,
    requestAnimationFrame: (globalThis as Record<string, unknown>).requestAnimationFrame,
    cancelAnimationFrame: (globalThis as Record<string, unknown>).cancelAnimationFrame,
    fetch: globalThis.fetch,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT,
  };

  dom.window.scrollTo = () => {};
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

  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  const raf = (cb: FrameRequestCallback) => setTimeout(cb, 0);
  const caf = (id: number) => clearTimeout(id);
  (dom.window as unknown as Record<string, unknown>).ResizeObserver = ResizeObserverStub;
  (dom.window as unknown as Record<string, unknown>).requestAnimationFrame = raf;
  (dom.window as unknown as Record<string, unknown>).cancelAnimationFrame = caf;

  Object.assign(globalThis as Record<string, unknown>, {
    window: dom.window,
    document: dom.window.document,
    localStorage: dom.window.localStorage,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    NodeFilter: dom.window.NodeFilter,
    MutationObserver: dom.window.MutationObserver,
    ResizeObserver: ResizeObserverStub,
    Event: dom.window.Event,
    EventTarget: dom.window.EventTarget,
    CustomEvent: dom.window.CustomEvent,
    MouseEvent: dom.window.MouseEvent,
    KeyboardEvent: dom.window.KeyboardEvent,
    HTMLInputElement: dom.window.HTMLInputElement,
    HTMLButtonElement: dom.window.HTMLButtonElement,
    HTMLFormElement: dom.window.HTMLFormElement,
    SVGElement: dom.window.SVGElement,
    requestAnimationFrame: raf,
    cancelAnimationFrame: caf,
    IS_REACT_ACT_ENVIRONMENT: true,
    ...(options.fetchImpl ? { fetch: options.fetchImpl } : {}),
  });

  const { createRoot } = await import('react-dom/client');
  const { ProfilePage } = await import('@/pages/app/ProfilePage');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const profileValue: ProfileContextValue = {
    profile: {
      uid: 'user-1',
      fullName: 'Ada Planner',
      role: 'standard_user',
      tenantId: 'tenant-1',
      defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
      defaultZoom: 12,
      defaultBasemap: 'streets',
      preferredLayers: ['cct_open_data_portal'],
      theme: 'light',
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

  const providers = (options.providerIds ?? ['password']).map((providerId) => ({ providerId }));

  try {
    await act(async () => {
      root.render(
        React.createElement(
          AuthContext.Provider,
          {
            value: {
              user: {
                uid: 'user-1',
                displayName: 'Ada Planner',
                email: 'ada@example.com',
                emailVerified: options.emailVerified ?? true,
                providerData: providers,
                getIdToken: async () => 'mock-id-token',
              },
              logout: options.logout ?? (async () => {}),
              hasPermission: () => true,
            } as any,
          },
          React.createElement(
            ProfileContext.Provider,
            { value: profileValue },
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/app/profile'] },
              React.createElement(ProfilePage, {
                layerPreferencesOverride: {
                  preferences: { uid: 'user-1', defaultViews: ['cct_open_data_portal'], viewState: null },
                  updatePreferences: async () => {},
                },
                securityActionsOverride: options.securityActionsOverride,
                downloadBlobOverride: options.downloadBlobOverride,
              }),
            ),
          ),
        ),
      );
    });

    await fn({ dom, container });
  } finally {
    await act(async () => {
      root.unmount();
    });
    Object.assign(globalThis as Record<string, unknown>, savedGlobals);
    dom.window.close();
  }
}

function setInputValue(input: HTMLInputElement, value: string, dom: JSDOM) {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    dom.window.HTMLInputElement.prototype,
    'value',
  )?.set;
  nativeSetter?.call(input, value);
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  input.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
}

describe('ProfilePage Security, POPIA Export & Self-Serve Account Deletion', () => {
  it('allows email/password users to rotate their password after re-authentication', async () => {
    let changedArgs: { current: string; next: string } | null = null;
    await withProfileDom(
      async ({ dom, container }) => {
        const currentInput = container.querySelector('#security-current-password') as HTMLInputElement;
        const newInput = container.querySelector('#security-new-password') as HTMLInputElement;
        const confirmInput = container.querySelector('#security-confirm-password') as HTMLInputElement;
        assert.ok(currentInput && newInput && confirmInput, 'Password rotation inputs must render');

        await act(async () => {
          setInputValue(currentInput, 'OldPass123!', dom);
          setInputValue(newInput, 'NewPass456!', dom);
          setInputValue(confirmInput, 'NewPass456!', dom);
        });

        const submitBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Update Password'),
        );
        assert.ok(submitBtn, 'Update Password submit button must render');

        await act(async () => {
          submitBtn.click();
        });

        assert.deepStrictEqual(changedArgs, { current: 'OldPass123!', next: 'NewPass456!' });
        assert.ok(container.textContent?.includes('Your password has been updated'));
      },
      {
        providerIds: ['password'],
        securityActionsOverride: {
          getEnrolledFactors: () => [],
          changePassword: async (_user, current, next) => {
            changedArgs = { current, next };
          },
        },
      },
    );
  });

  it('shows read-only Google provider badge and security link for Google-only users', async () => {
    await withProfileDom(
      async ({ container }) => {
        assert.strictEqual(container.querySelector('#security-current-password'), null);
        assert.ok(container.textContent?.includes('Signed in with Google'));
        const googleLink = container.querySelector(
          'a[href="https://myaccount.google.com/security"]',
        ) as HTMLAnchorElement | null;
        assert.ok(googleLink, 'Google Account security link must render for Google-only users');
      },
      {
        providerIds: ['google.com'],
        securityActionsOverride: {
          getEnrolledFactors: () => [],
        },
      },
    );
  });

  it('enrolls and removes a TOTP second factor and handles MFA unavailable gracefully', async () => {
    // 1. Happy path: enroll + unenroll
    let enrolled = false;
    await withProfileDom(
      async ({ dom, container }) => {
        const reauthInput = container.querySelector('#security-mfa-reauth-password') as HTMLInputElement;
        await act(async () => {
          setInputValue(reauthInput, 'MyPass123!', dom);
        });

        const setupBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Set Up Authenticator App'),
        );
        assert.ok(setupBtn);
        await act(async () => {
          setupBtn.click();
        });

        assert.ok(container.textContent?.includes('JBSWY3DPEHPK3PXP'));
        const codeInput = container.querySelector('#security-mfa-code') as HTMLInputElement;
        await act(async () => {
          setInputValue(codeInput, '123456', dom);
        });

        const verifyBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Verify & Enable MFA'),
        );
        assert.ok(verifyBtn);
        await act(async () => {
          verifyBtn.click();
        });

        assert.strictEqual(enrolled, true);
        assert.ok(container.textContent?.includes('MFA Active'));
        assert.ok(container.textContent?.includes('Work Phone'));

        // Remove factor
        const reauthInput2 = container.querySelector('#security-mfa-reauth-password') as HTMLInputElement;
        await act(async () => {
          setInputValue(reauthInput2, 'MyPass123!', dom);
        });
        const removeBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.trim() === 'Remove',
        );
        assert.ok(removeBtn);
        await act(async () => {
          removeBtn.click();
        });

        assert.ok(container.textContent?.includes('Second factor removed'));
      },
      {
        providerIds: ['password'],
        securityActionsOverride: {
          getEnrolledFactors: () => [],
          reauthenticate: async () => 'fresh-token',
          startTotpEnrollment: async () => ({
            secret: {} as any,
            secretKey: 'JBSWY3DPEHPK3PXP',
            qrCodeUrl: 'otpauth://totp/CapeWise:ada@example.com?secret=JBSWY3DPEHPK3PXP',
          }),
          completeTotpEnrollment: async () => {
            enrolled = true;
            return [
              {
                uid: 'factor-1',
                factorId: 'totp',
                displayName: 'Work Phone',
                enrollmentTime: '2026-12-30',
              },
            ];
          },
          unenrollFactor: async () => [],
        },
      },
    );

    // 2. MFA unavailable fallback
    await withProfileDom(
      async ({ dom, container }) => {
        const reauthInput = container.querySelector('#security-mfa-reauth-password') as HTMLInputElement;
        await act(async () => {
          setInputValue(reauthInput, 'MyPass123!', dom);
        });
        const setupBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Set Up Authenticator App'),
        );
        await act(async () => {
          setupBtn!.click();
        });
        assert.ok(container.textContent?.includes('Firebase Identity Platform MFA'));
      },
      {
        providerIds: ['password'],
        securityActionsOverride: {
          getEnrolledFactors: () => [],
          reauthenticate: async () => 'fresh-token',
          startTotpEnrollment: async () => {
            throw new MfaUnavailableError(
              'Multi-factor authentication requires Firebase Identity Platform MFA to be enabled for this environment.',
            );
          },
        },
      },
    );
  });

  it('guides unverified users to resend verification email, handles rate limits, refreshes status, and unlocks TOTP MFA setup', async () => {
    let sendCalls = 0;
    let reloadCalls = 0;
    let serverVerified = false;
    let totpStarted = false;

    await withProfileDom(
      async ({ dom, container }) => {
        // Unverified badge and recovery controls appear in both header and MFA card
        assert.ok(container.textContent?.includes('Unverified'));
        assert.ok(
          container.textContent?.includes('Verify your email address before enrolling multi-factor authentication'),
        );

        const sendButtons = Array.from(container.querySelectorAll('button')).filter((b) =>
          b.textContent?.includes('Send verification email'),
        ) as HTMLButtonElement[];
        const refreshButtons = Array.from(container.querySelectorAll('button')).filter((b) =>
          b.textContent?.includes('Refresh status'),
        ) as HTMLButtonElement[];
        assert.strictEqual(sendButtons.length, 2, 'Send verification email must appear in header and MFA section');
        assert.strictEqual(refreshButtons.length, 2, 'Refresh status must appear in header and MFA section');

        const setupBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Set Up Authenticator App'),
        ) as HTMLButtonElement | undefined;
        assert.ok(setupBtn, 'TOTP setup button must render');
        assert.strictEqual(setupBtn.disabled, true, 'TOTP setup button must be disabled while email is unverified');

        // 1. Send verification email from profile header
        await act(async () => {
          sendButtons[0].click();
        });
        assert.strictEqual(sendCalls, 1);
        assert.ok(container.textContent?.includes('Verification email sent. Check your inbox'));

        // 2. Second send hits auth/too-many-requests rate limit -> surfaces clear retry message
        await act(async () => {
          sendButtons[1].click();
        });
        assert.strictEqual(sendCalls, 2);
        assert.ok(container.textContent?.includes('Too many verification requests were sent recently'));

        // 3. Refresh while still unverified -> stays unverified and keeps MFA locked
        await act(async () => {
          refreshButtons[0].click();
        });
        assert.strictEqual(reloadCalls, 1);
        assert.ok(container.textContent?.includes('Your email is still unverified'));
        assert.strictEqual(setupBtn.disabled, true);

        // 4. User verifies email externally and clicks Refresh status in MFA card -> badge updates and MFA unlocks
        serverVerified = true;
        await act(async () => {
          refreshButtons[1].click();
        });
        assert.strictEqual(reloadCalls, 2);
        assert.ok(container.textContent?.includes('Email Verified'));
        assert.strictEqual(
          Array.from(container.querySelectorAll('button')).filter((b) =>
            b.textContent?.includes('Send verification email'),
          ).length,
          0,
          'Unverified resend buttons must disappear once verified',
        );
        assert.strictEqual(setupBtn.disabled, false, 'TOTP setup button must unlock after verification refresh');

        // 5. Unlocked TOTP setup proceeds normally
        const reauthInput = container.querySelector('#security-mfa-reauth-password') as HTMLInputElement;
        assert.strictEqual(reauthInput.disabled, false);
        await act(async () => {
          setInputValue(reauthInput, 'MyPass123!', dom);
        });
        await act(async () => {
          setupBtn.click();
        });
        assert.strictEqual(totpStarted, true);
        assert.ok(container.textContent?.includes('JBSWY3DPEHPK3PXP'));
      },
      {
        providerIds: ['password'],
        emailVerified: false,
        securityActionsOverride: {
          getEnrolledFactors: () => [],
          sendVerificationEmail: async () => {
            sendCalls += 1;
            if (sendCalls === 2) {
              const rateLimitErr = Object.assign(new Error('Too many requests'), {
                code: 'auth/too-many-requests',
              });
              throw rateLimitErr;
            }
          },
          reloadVerificationStatus: async () => {
            reloadCalls += 1;
            return serverVerified;
          },
          reauthenticate: async () => 'fresh-token',
          startTotpEnrollment: async () => {
            totpStarted = true;
            return {
              secret: {} as unknown as TotpSecret,
              secretKey: 'JBSWY3DPEHPK3PXP',
              qrCodeUrl: 'otpauth://totp/CapeWise:ada@example.com?secret=JBSWY3DPEHPK3PXP',
            };
          },
        },
      },
    );
  });

  it('does not render email verification recovery controls when the user is already verified', async () => {
    await withProfileDom(
      async ({ container }) => {
        assert.ok(container.textContent?.includes('Email Verified'));
        assert.strictEqual(
          Array.from(container.querySelectorAll('button')).some((b) =>
            b.textContent?.includes('Send verification email'),
          ),
          false,
        );
        assert.strictEqual(
          Array.from(container.querySelectorAll('button')).some((b) =>
            b.textContent?.includes('Refresh status'),
          ),
          false,
        );
      },
      {
        providerIds: ['password'],
        emailVerified: true,
        securityActionsOverride: {
          getEnrolledFactors: () => [],
        },
      },
    );
  });

  it('disables verification buttons while a request is in flight and reloadCurrentUserVerification reloads user and refreshes ID token', async () => {
    let resolveSend: (() => void) | null = null;
    await withProfileDom(
      async ({ container }) => {
        const sendButtons = Array.from(container.querySelectorAll('button')).filter((b) =>
          b.textContent?.includes('Send verification email'),
        ) as HTMLButtonElement[];
        const refreshButtons = Array.from(container.querySelectorAll('button')).filter((b) =>
          b.textContent?.includes('Refresh status'),
        ) as HTMLButtonElement[];

        await act(async () => {
          sendButtons[0].click();
        });

        // Header send and refresh buttons are both disabled while send is in flight
        assert.strictEqual(sendButtons[0].disabled, true);
        assert.strictEqual(refreshButtons[0].disabled, true);

        await act(async () => {
          resolveSend?.();
        });

        assert.strictEqual(sendButtons[0].disabled, false);
        assert.strictEqual(refreshButtons[0].disabled, false);
      },
      {
        providerIds: ['password'],
        emailVerified: false,
        securityActionsOverride: {
          getEnrolledFactors: () => [],
          sendVerificationEmail: () =>
            new Promise<void>((resolve) => {
              resolveSend = resolve;
            }),
        },
      },
    );

    // Directly test reloadCurrentUserVerification sequence: reload() -> getIdToken(true) -> emailVerified
    const callOrder: string[] = [];
    const mockUser = {
      uid: 'user-reload-1',
      emailVerified: false,
      reload: async () => {
        callOrder.push('reload');
        mockUser.emailVerified = true;
      },
      getIdToken: async (forceRefresh?: boolean) => {
        callOrder.push(`getIdToken:${String(forceRefresh)}`);
        return 'refreshed-token';
      },
    };
    const verified = await reloadCurrentUserVerification(mockUser as unknown as User);
    assert.strictEqual(verified, true);
    assert.deepStrictEqual(callOrder, ['reload', 'getIdToken:true']);
  });

  it('downloads a POPIA JSON archive when clicking Export My Data', async () => {
    const downloads: Array<{ filename: string; text: string }> = [];
    const fetchedUrls: string[] = [];

    await withProfileDom(
      async ({ container }) => {
        const exportBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Export My Data'),
        );
        assert.ok(exportBtn, 'Export My Data button must render');

        await act(async () => {
          exportBtn.click();
        });

        assert.deepStrictEqual(fetchedUrls, ['/api/account/export']);
        assert.strictEqual(downloads.length, 1);
        assert.match(downloads[0].filename, /^capewise-data-export-\d{4}-\d{2}-\d{2}\.json$/);
        assert.ok(downloads[0].text.includes('"uid":"user-1"'));
        assert.ok(container.textContent?.includes('Your personal data archive has been downloaded.'));
      },
      {
        fetchImpl: (async (input: RequestInfo | URL) => {
          fetchedUrls.push(String(input));
          return new Response(JSON.stringify({ uid: 'user-1', savedProjects: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }) as typeof fetch,
        downloadBlobOverride: (blob, filename) => {
          void blob.text().then((text) => {
            downloads.push({ filename, text });
          });
        },
        securityActionsOverride: {
          getEnrolledFactors: () => [],
        },
      },
    );
  });

  it('deletes account via re-authenticated DELETE /api/account and signs out cleanly', async () => {
    const calls: Array<{ url: string; method: string; auth: string | null }> = [];
    let loggedOut = false;

    await withProfileDom(
      async ({ dom, container }) => {
        const openDeleteBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.trim() === 'Delete Account',
        );
        assert.ok(openDeleteBtn);
        await act(async () => {
          openDeleteBtn.click();
        });

        const pwInput = dom.window.document.querySelector('#delete-account-password') as HTMLInputElement;
        assert.ok(pwInput, 'Re-auth password input must appear in delete dialog');
        await act(async () => {
          setInputValue(pwInput, 'CurrentPass123!', dom);
        });

        const confirmBtn = (Array.from(dom.window.document.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
          b.textContent?.includes('Delete Account Permanently'),
        );
        assert.ok(confirmBtn);
        await act(async () => {
          confirmBtn.click();
        });

        assert.strictEqual(calls.length, 2);
        assert.strictEqual(calls[0].url, '/api/account/deletion-preflight');
        assert.strictEqual(calls[0].method, 'GET');
        assert.strictEqual(calls[1].url, '/api/account');
        assert.strictEqual(calls[1].method, 'DELETE');
        assert.strictEqual(calls[1].auth, 'Bearer fresh-reauth-token');
        assert.strictEqual(loggedOut, true);
      },
      {
        providerIds: ['password'],
        logout: async () => {
          loggedOut = true;
        },
        securityActionsOverride: {
          getEnrolledFactors: () => [],
          reauthenticate: async () => 'fresh-reauth-token',
        },
        fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          const headers = new Headers(init?.headers);
          calls.push({
            url,
            method: init?.method || 'GET',
            auth: headers.get('Authorization'),
          });
          if (url === '/api/account/deletion-preflight') {
            return new Response(JSON.stringify({ success: true, canDelete: true, blockers: [] }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return new Response(JSON.stringify({ success: true, deleted: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }) as typeof fetch,
      },
    );
  });

  it('logs a fallback account_deletion support ticket only when DELETE /api/account partially fails', async () => {
    const calls: Array<{ url: string; method: string }> = [];

    await withProfileDom(
      async ({ dom, container }) => {
        const openDeleteBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.trim() === 'Delete Account',
        );
        await act(async () => {
          openDeleteBtn!.click();
        });

        const pwInput = dom.window.document.querySelector('#delete-account-password') as HTMLInputElement;
        await act(async () => {
          setInputValue(pwInput, 'CurrentPass123!', dom);
        });

        const confirmBtn = (Array.from(dom.window.document.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
          b.textContent?.includes('Delete Account Permanently'),
        );
        await act(async () => {
          confirmBtn!.click();
        });

        assert.deepStrictEqual(calls, [
          { url: '/api/account/deletion-preflight', method: 'GET' },
          { url: '/api/account', method: 'DELETE' },
          { url: '/api/support/tickets', method: 'POST' },
        ]);
        assert.ok(container.textContent?.includes('TKT-FALLBACK-99'));
      },
      {
        providerIds: ['password'],
        securityActionsOverride: {
          getEnrolledFactors: () => [],
          reauthenticate: async () => 'fresh-reauth-token',
        },
        fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          calls.push({ url, method: init?.method || 'GET' });
          if (url === '/api/account/deletion-preflight') {
            return new Response(JSON.stringify({ success: true, canDelete: true, blockers: [] }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          if (url === '/api/account') {
            return new Response(
              JSON.stringify({
                success: false,
                code: 'PARTIAL_CLEANUP_FAILURE',
                error: 'Partial storage failure.',
                failedSteps: ['storage:azure_blobs'],
              }),
              { status: 500, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response(
            JSON.stringify({ success: true, id: 'TKT-FALLBACK-99', referenceId: 'TKT-FALLBACK-99' }),
            { status: 201, headers: { 'Content-Type': 'application/json' } },
          );
        }) as typeof fetch,
      },
    );
  });

  it('shows active paid subscription blocker with /app/services/billing link and disables deletion', async () => {
    await withProfileDom(
      async ({ dom, container }) => {
        const openDeleteBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.trim() === 'Delete Account',
        );
        await act(async () => {
          openDeleteBtn!.click();
        });

        const dialogText = dom.window.document.body.textContent || '';
        assert.ok(dialogText.includes('Cancel your Enterprise subscription first'));
        assert.ok(dialogText.includes('Active plan: Enterprise'));

        const billingLink = dom.window.document.querySelector(
          'a[href="/app/services/billing"]',
        ) as HTMLAnchorElement | null;
        assert.ok(billingLink, 'Billing remediation link must render inside delete dialog');

        const confirmBtn = (Array.from(dom.window.document.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
          b.textContent?.includes('Delete Account Permanently'),
        );
        assert.ok(confirmBtn);
        assert.strictEqual(confirmBtn.disabled, true, 'Submit button must be disabled while billing blocker exists');
        assert.strictEqual(dom.window.document.querySelector('#delete-account-password'), null);
      },
      {
        providerIds: ['password'],
        securityActionsOverride: {
          getEnrolledFactors: () => [],
        },
        fetchImpl: (async (input: RequestInfo | URL) => {
          assert.strictEqual(String(input), '/api/account/deletion-preflight');
          return new Response(
            JSON.stringify({
              success: true,
              canDelete: false,
              blockers: [
                {
                  code: 'ACTIVE_PAID_SUBSCRIPTION',
                  title: 'Cancel your Enterprise subscription first',
                  message: 'Your workspace is on an active Enterprise plan with recurring PayFast billing.',
                  remediationPath: '/app/services/billing',
                  remediationLabel: 'Go to Billing to Cancel Plan',
                  planId: 'enterprise',
                  planName: 'Enterprise',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }) as typeof fetch,
      },
    );
  });

  it('shows sole workspace admin blocker with /app/team link and disables deletion', async () => {
    await withProfileDom(
      async ({ dom, container }) => {
        const openDeleteBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.trim() === 'Delete Account',
        );
        await act(async () => {
          openDeleteBtn!.click();
        });

        const dialogText = dom.window.document.body.textContent || '';
        assert.ok(dialogText.includes('Assign another workspace admin first'));

        const teamLink = dom.window.document.querySelector('a[href="/app/team"]') as HTMLAnchorElement | null;
        assert.ok(teamLink, 'Team remediation link must render inside delete dialog');

        const confirmBtn = (Array.from(dom.window.document.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
          b.textContent?.includes('Delete Account Permanently'),
        );
        assert.ok(confirmBtn);
        assert.strictEqual(confirmBtn.disabled, true, 'Submit button must be disabled while sole admin blocker exists');
      },
      {
        providerIds: ['password'],
        securityActionsOverride: {
          getEnrolledFactors: () => [],
        },
        fetchImpl: (async () =>
          new Response(
            JSON.stringify({
              success: true,
              canDelete: false,
              blockers: [
                {
                  code: 'SOLE_WORKSPACE_ADMIN',
                  title: 'Assign another workspace admin first',
                  message: 'Promote another teammate to Workspace Admin before deleting your account.',
                  remediationPath: '/app/team',
                  remediationLabel: 'Manage Team Roles',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )) as typeof fetch,
      },
    );
  });

  it('handles HTTP 409 blocker from DELETE /api/account inside the dialog without opening a support ticket', async () => {
    const calls: Array<{ url: string; method: string }> = [];

    await withProfileDom(
      async ({ dom, container }) => {
        const openDeleteBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.trim() === 'Delete Account',
        );
        await act(async () => {
          openDeleteBtn!.click();
        });

        const pwInput = dom.window.document.querySelector('#delete-account-password') as HTMLInputElement;
        assert.ok(pwInput);
        await act(async () => {
          setInputValue(pwInput, 'CurrentPass123!', dom);
        });

        const confirmBtn = (Array.from(dom.window.document.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
          b.textContent?.includes('Delete Account Permanently'),
        );
        await act(async () => {
          confirmBtn!.click();
        });

        // Must NOT call /api/support/tickets
        assert.deepStrictEqual(calls, [
          { url: '/api/account/deletion-preflight', method: 'GET' },
          { url: '/api/account', method: 'DELETE' },
        ]);

        // Dialog must remain open showing the blocker and remediation link
        const dialogText = dom.window.document.body.textContent || '';
        assert.ok(dialogText.includes('Delete account permanently?'));
        assert.ok(dialogText.includes('Cancel your Pro subscription first'));
        assert.ok(dom.window.document.querySelector('a[href="/app/services/billing"]'));
        assert.strictEqual(confirmBtn!.disabled, true);
      },
      {
        providerIds: ['password'],
        securityActionsOverride: {
          getEnrolledFactors: () => [],
          reauthenticate: async () => 'fresh-reauth-token',
        },
        fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          calls.push({ url, method: init?.method || 'GET' });
          if (url === '/api/account/deletion-preflight') {
            return new Response(JSON.stringify({ success: true, canDelete: true, blockers: [] }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return new Response(
            JSON.stringify({
              success: false,
              code: 'ACTIVE_PAID_SUBSCRIPTION',
              error: 'Your workspace is on an active Pro plan with recurring PayFast billing.',
              canDelete: false,
              blockers: [
                {
                  code: 'ACTIVE_PAID_SUBSCRIPTION',
                  title: 'Cancel your Pro subscription first',
                  message: 'Your workspace is on an active Pro plan with recurring PayFast billing.',
                  remediationPath: '/app/services/billing',
                  remediationLabel: 'Go to Billing to Cancel Plan',
                  planId: 'pro',
                  planName: 'Pro',
                },
              ],
            }),
            { status: 409, headers: { 'Content-Type': 'application/json' } },
          );
        }) as typeof fetch,
      },
    );
  });

  it('shows pre-flight error with Retry Check button and unlocks deletion when retry succeeds', async () => {
    let attempts = 0;

    await withProfileDom(
      async ({ dom, container }) => {
        const openDeleteBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.trim() === 'Delete Account',
        );
        await act(async () => {
          openDeleteBtn!.click();
        });

        assert.ok(dom.window.document.body.textContent?.includes('Service unavailable'));
        const confirmBtn = (Array.from(dom.window.document.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
          b.textContent?.includes('Delete Account Permanently'),
        );
        assert.strictEqual(confirmBtn!.disabled, true);

        const retryBtn = (Array.from(dom.window.document.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
          b.textContent?.includes('Retry Check'),
        );
        assert.ok(retryBtn, 'Retry Check button must render on pre-flight error');
        await act(async () => {
          retryBtn.click();
        });

        assert.strictEqual(attempts, 2);
        assert.ok(dom.window.document.querySelector('#delete-account-password'));
        assert.strictEqual(confirmBtn!.disabled, false);
      },
      {
        providerIds: ['password'],
        securityActionsOverride: {
          getEnrolledFactors: () => [],
        },
        fetchImpl: (async () => {
          attempts += 1;
          if (attempts === 1) {
            return new Response(JSON.stringify({ success: false, error: 'Service unavailable' }), {
              status: 503,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return new Response(JSON.stringify({ success: true, canDelete: true, blockers: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }) as typeof fetch,
      },
    );
  });

  it('renders NO PI (Redacted) default selector alongside getPopiaWarrantyNotice in DossierTierComparisonTable', async () => {
    assert.strictEqual(WD_STAT_01_NO_PI_CLEARED, false);
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
    (globalThis as Record<string, unknown>).window = dom.window;
    (globalThis as Record<string, unknown>).document = dom.window.document;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    try {
      let selectedMode: string = 'no_pi';
      await act(async () => {
        root.render(
          React.createElement(DossierTierComparisonTable, {
            selectedProfile: 'TIER_1_FACTUAL',
            privacyMode: 'no_pi',
            onSelectPrivacyMode: (mode) => {
              selectedMode = mode;
            },
          }),
        );
      });

      const radios = Array.from(container.querySelectorAll('[role="radio"]')) as HTMLButtonElement[];
      assert.strictEqual(radios.length, 2);
      const noPiRadio = radios.find((r) => r.textContent?.includes('NO PI (Redacted)'));
      const standardRadio = radios.find((r) => r.textContent?.includes('Standard'));
      assert.ok(noPiRadio && standardRadio);
      assert.strictEqual(noPiRadio.getAttribute('aria-checked'), 'true');
      assert.strictEqual(standardRadio.getAttribute('aria-checked'), 'false');
      assert.ok(container.textContent?.includes(getPopiaWarrantyNotice()));

      await act(async () => {
        standardRadio.click();
      });
      assert.strictEqual(selectedMode, 'standard');
    } finally {
      await act(async () => {
        root.unmount();
      });
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });
});
