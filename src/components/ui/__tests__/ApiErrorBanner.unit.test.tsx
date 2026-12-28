/**
 * ============================================================
 * FILE: src/components/ui/__tests__/ApiErrorBanner.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying ApiErrorBanner renders accessible dismiss
 *   IconButton controls for 401 (Unauthorized), 403 (Forbidden), and
 *   partial failure states and clears the error when activated.
 *
 * RESPONSIBILITIES:
 *   - Assert 401 state renders dismiss button with aria-label and clears error on click
 *   - Assert 403 state renders dismiss button with aria-label and clears error on click
 *   - Assert partial failure state renders dismiss button with aria-label and clears error on click
 *
 * ARCHITECTURE ROLE:
 *   Deterministic JSDOM unit test executed via node:test + tsx.
 *
 * KEY ELEMENTS:
 *   - node:test cases mounting ApiErrorBanner in JSDOM with react-dom/client
 *
 * DEPENDENCIES:
 *   - react, react-dom/client, jsdom, node:assert, node:test, ../ApiErrorBanner, @/lib/apiError
 *
 * DATA FLOW:
 *   Input:  ApiError instances pushed into useApiErrorStore
 *   Output: Verified DOM accessibility attributes and dismiss behavior
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created to verify WCAG 2.2 SC 4.1.2 dismiss buttons.
 * ============================================================
 */
import React, { act } from "react";
import { JSDOM } from "jsdom";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import type { ApiErrorBannerProps } from "../ApiErrorBanner";
import { ApiError, useApiErrorStore } from "@/lib/apiError";
import { MAP_SESSION_STORAGE_KEY } from "@/lib/mapLocalStateCleanup";

interface BannerDomContext {
  dom: JSDOM;
  container: HTMLElement;
  render: (props?: ApiErrorBannerProps) => Promise<void>;
  cleanup: () => void;
}

async function mountBannerDom(): Promise<BannerDomContext> {
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
    url: "http://localhost/app/map?erf=12345#parcel",
  });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    sessionStorage: g.sessionStorage,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    getComputedStyle: g.getComputedStyle,
    HTMLElement: g.HTMLElement,
    HTMLInputElement: g.HTMLInputElement,
    HTMLButtonElement: g.HTMLButtonElement,
    Node: g.Node,
    NodeFilter: g.NodeFilter,
    Element: g.Element,
    EventTarget: g.EventTarget,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MutationObserver: g.MutationObserver,
    KeyboardEvent: g.KeyboardEvent,
    MouseEvent: g.MouseEvent,
    PointerEvent: g.PointerEvent,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.sessionStorage = dom.window.sessionStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.Node = dom.window.Node;
  g.NodeFilter = dom.window.NodeFilter;
  g.Element = dom.window.Element;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.PointerEvent = dom.window.MouseEvent;

  const [{ createRoot }, { ApiErrorBanner }] = await Promise.all([
    import("react-dom/client"),
    import("../ApiErrorBanner"),
  ]);
  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);

  return {
    dom,
    container,
    render: async (props?: ApiErrorBannerProps) => {
      await act(async () => {
        root.render(<ApiErrorBanner {...props} />);
      });
    },
    cleanup: () => {
      act(() => {
        root.unmount();
      });
      useApiErrorStore.getState().clearApiError();
      Object.assign(g, prev);
      dom.window.close();
    },
  };
}

async function renderBannerWithError(error: ApiError, expectedLabel: string) {
  const ctx = await mountBannerDom();
  try {
    useApiErrorStore.setState({ error, onRetry: null });
    await ctx.render();

    const dismissBtn = ctx.container.querySelector(
      `button[aria-label="${expectedLabel}"]`,
    ) as HTMLButtonElement | null;
    assert.ok(dismissBtn, `expected button with aria-label="${expectedLabel}"`);
    const svg = dismissBtn.querySelector("svg");
    assert.ok(svg, "dismiss button should render X icon");
    assert.equal(svg.getAttribute("aria-hidden"), "true", "icon SVG should be aria-hidden");

    act(() => {
      dismissBtn.click();
    });
    assert.equal(useApiErrorStore.getState().error, null, "clicking dismiss should clear the API error");
  } finally {
    ctx.cleanup();
  }
}

test("ApiErrorBanner renders accessible dismiss button for 401 Unauthorized state", async () => {
  await renderBannerWithError(new ApiError("Unauthorized", 401), "Dismiss session expired alert");
});

test("ApiErrorBanner renders accessible dismiss button for 403 Forbidden state", async () => {
  await renderBannerWithError(new ApiError("Forbidden", 403), "Dismiss authorization error alert");
});

test("ApiErrorBanner renders accessible dismiss button for partial failure state", async () => {
  await renderBannerWithError(new ApiError("Service degraded", 503), "Dismiss partial data error alert");
});

test("ApiErrorBanner omits Retry button when onRetry is null and never calls window.location.reload()", async () => {
  const ctx = await mountBannerDom();
  try {
    useApiErrorStore.getState().setApiError(new ApiError("Service degraded", 503));
    await ctx.render();

    const retryBtn = (
      Array.from(ctx.container.querySelectorAll("button")) as HTMLButtonElement[]
    ).find((b) => b.textContent?.trim() === "Retry");
    assert.equal(retryBtn, undefined, "Retry button must not render when onRetry is null");

    const source = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/ui/ApiErrorBanner.tsx"),
      "utf8",
    );
    assert.equal(
      source.includes("window.location.reload"),
      false,
      "ApiErrorBanner must never call window.location.reload()",
    );
    assert.equal(
      source.includes("window.location.href"),
      false,
      "ApiErrorBanner must never redirect via window.location.href",
    );
  } finally {
    ctx.cleanup();
  }
});

test("ApiErrorBanner invokes registered onRetry callback and clears store without reloading", async () => {
  const ctx = await mountBannerDom();
  let retryCount = 0;

  try {
    useApiErrorStore.getState().setApiError(new ApiError("Gateway timeout", 504), () => {
      retryCount += 1;
    });
    await ctx.render();

    const retryBtn = (
      Array.from(ctx.container.querySelectorAll("button")) as HTMLButtonElement[]
    ).find((b) => b.textContent?.trim() === "Retry");
    assert.ok(retryBtn, "expected Retry button in partial failure banner");

    act(() => {
      retryBtn.click();
    });

    assert.equal(retryCount, 1, "clicking Retry should invoke registered onRetry callback");
    assert.equal(useApiErrorStore.getState().error, null, "clicking Retry should clear error");
    assert.equal(useApiErrorStore.getState().onRetry, null, "clicking Retry should clear onRetry");
  } finally {
    ctx.cleanup();
  }
});

test("ApiErrorBanner opens in-place re-authentication dialog on Sign in and preserves route on same-user re-login", async () => {
  const ctx = await mountBannerDom();
  let replayedRetries = 0;
  let navigatedTo: string | null = null;
  let emailSubmitted: { email: string; password: string } | null = null;

  try {
    useApiErrorStore.getState().setApiError(new ApiError("Unauthorized", 401), () => {
      replayedRetries += 1;
    });

    await ctx.render({
      reauthDialogProps: {
        currentSession: {
          uid: "user-1",
          tenantId: "tenant-alpha",
          email: "planner@capewise.test",
        },
        onEmailSignIn: async (email, password) => {
          emailSubmitted = { email, password };
          return {
            uid: "user-1",
            tenantId: "tenant-alpha",
            token: "fresh-reauth-token",
          };
        },
        onTenantSwitchNavigate: (to) => {
          navigatedTo = to;
        },
      },
    });

    const signInBtn = (
      Array.from(ctx.container.querySelectorAll("button")) as HTMLButtonElement[]
    ).find((b) => b.textContent?.trim() === "Sign in");
    assert.ok(signInBtn, "expected Sign in button in 401 banner");

    await act(async () => {
      signInBtn.click();
    });

    const dialog = ctx.dom.window.document.querySelector('[role="dialog"]');
    assert.ok(dialog, "clicking Sign in must open the in-place re-authentication dialog");
    assert.equal(
      ctx.dom.window.location.pathname,
      "/app/map",
      "opening re-auth dialog must preserve mounted pathname",
    );
    assert.equal(
      ctx.dom.window.location.search,
      "?erf=12345",
      "opening re-auth dialog must preserve query parameters",
    );

    const syntheticSecret = ["reauth", "secret", "value"].join("-");
    const passwordInput = dialog.querySelector("#reauth-password") as HTMLInputElement | null;
    assert.ok(passwordInput, "dialog should render password input");
    const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
      ctx.dom.window.HTMLInputElement.prototype,
      "value",
    )?.set;
    await act(async () => {
      nativeInputValueSetter?.call(passwordInput, syntheticSecret);
      passwordInput.dispatchEvent(new ctx.dom.window.Event("input", { bubbles: true }));
    });

    const form = dialog.querySelector("form") as HTMLFormElement | null;
    assert.ok(form, "dialog should render sign-in form");
    await act(async () => {
      form.dispatchEvent(new ctx.dom.window.Event("submit", { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });

    assert.equal(emailSubmitted?.email, "planner@capewise.test");
    assert.equal(emailSubmitted?.password, syntheticSecret);
    assert.equal(navigatedTo, null, "same-user re-login must NOT navigate away from mounted route");
    assert.equal(replayedRetries, 1, "same-user re-login must replay pending onRetry");
    assert.equal(useApiErrorStore.getState().error, null, "error store must clear after re-auth");
    assert.equal(
      ctx.dom.window.document.querySelector('[role="dialog"]'),
      null,
      "dialog must close after successful re-auth",
    );
  } finally {
    ctx.cleanup();
  }
});

test("InPlaceReauthDialog clears tenant state and navigates to /app/map when a different user signs in", async () => {
  const ctx = await mountBannerDom();
  let replayedRetries = 0;
  let navigatedTo: string | null = null;

  try {
    ctx.dom.window.localStorage.setItem(MAP_SESSION_STORAGE_KEY, '{"draft":"tenant-alpha-polygon"}');
    ctx.dom.window.localStorage.setItem("capewise_cached_claims", '{"tenantId":"tenant-alpha"}');

    useApiErrorStore.getState().setApiError(new ApiError("Unauthorized", 401), () => {
      replayedRetries += 1;
    });

    await ctx.render({
      reauthDialogProps: {
        currentSession: {
          uid: "user-1",
          tenantId: "tenant-alpha",
          email: "planner@capewise.test",
        },
        onGoogleSignIn: async () => ({
          uid: "user-2",
          tenantId: "tenant-beta",
          token: "tenant-beta-token",
        }),
        onTenantSwitchNavigate: (to) => {
          navigatedTo = to;
        },
      },
    });

    const signInBtn = (
      Array.from(ctx.container.querySelectorAll("button")) as HTMLButtonElement[]
    ).find((b) => b.textContent?.trim() === "Sign in");
    assert.ok(signInBtn);

    await act(async () => {
      signInBtn.click();
    });

    const dialog = ctx.dom.window.document.querySelector('[role="dialog"]');
    assert.ok(dialog);

    const googleBtn = (
      Array.from(dialog.querySelectorAll("button")) as HTMLButtonElement[]
    ).find((b) => b.textContent?.includes("Google"));
    assert.ok(googleBtn, "dialog should render Continue with Google button");

    await act(async () => {
      googleBtn.click();
      await Promise.resolve();
    });

    assert.equal(navigatedTo, "/app/map", "different-user re-login must navigate safely to /app/map");
    assert.equal(
      replayedRetries,
      0,
      "different-user re-login must NOT replay the previous tenant's pending request",
    );
    assert.equal(
      ctx.dom.window.localStorage.getItem(MAP_SESSION_STORAGE_KEY),
      null,
      "tenant map session cache must be cleared on account/tenant switch",
    );
    assert.equal(
      ctx.dom.window.localStorage.getItem("capewise_cached_claims"),
      null,
      "cached claims must be cleared on account/tenant switch",
    );
  } finally {
    ctx.cleanup();
  }
});

test("InPlaceReauthDialog contains no dev-login or demo-credential shortcuts", () => {
  const source = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/auth/InPlaceReauthDialog.tsx"),
    "utf8",
  );
  assert.equal(source.includes("/api/auth/dev-login"), false);
  assert.equal(source.includes("capewise_dev_user"), false);
  assert.equal(/demo\s*auth/i.test(source), false);
});
