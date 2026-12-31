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
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import assert from "node:assert/strict";
import test from "node:test";
import { ApiErrorBanner, buildSessionExpiredSignInUrl } from "../ApiErrorBanner";
import { ApiError, useApiErrorStore } from "@/lib/apiError";

function renderBannerWithError(error: ApiError, expectedLabel: string) {
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>");
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevActEnv = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);

  try {
    useApiErrorStore.setState({ error });
    act(() => {
      root.render(<ApiErrorBanner />);
    });

    const dismissBtn = container.querySelector(`button[aria-label="${expectedLabel}"]`) as HTMLButtonElement | null;
    assert.ok(dismissBtn, `expected button with aria-label="${expectedLabel}"`);
    const svg = dismissBtn.querySelector("svg");
    assert.ok(svg, "dismiss button should render X icon");
    assert.equal(svg.getAttribute("aria-hidden"), "true", "icon SVG should be aria-hidden");

    act(() => {
      dismissBtn.click();
    });
    assert.equal(useApiErrorStore.getState().error, null, "clicking dismiss should clear the API error");
  } finally {
    act(() => {
      root.unmount();
    });
    useApiErrorStore.setState({ error: null });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevActEnv;
  }
}

test("ApiErrorBanner renders accessible dismiss button for 401 Unauthorized state", () => {
  renderBannerWithError(new ApiError("Unauthorized", 401), "Dismiss session expired alert");
});

test("ApiErrorBanner renders accessible dismiss button for 403 Forbidden state", () => {
  renderBannerWithError(new ApiError("Forbidden", 403), "Dismiss authorization error alert");
});

test("ApiErrorBanner renders accessible dismiss button for partial failure state", () => {
  renderBannerWithError(new ApiError("Service degraded", 503), "Dismiss partial data error alert");
});

test("ApiErrorBanner invokes registered onRetry callback and clears store without reloading", () => {
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>");
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevActEnv = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);

  let retryCount = 0;

  try {
    useApiErrorStore.getState().setApiError(new ApiError("Gateway timeout", 504), () => {
      retryCount += 1;
    });

    act(() => {
      root.render(<ApiErrorBanner />);
    });

    const retryBtn = (
      Array.from(container.querySelectorAll("button")) as HTMLButtonElement[]
    ).find((b) => b.textContent?.trim() === "Retry");
    assert.ok(retryBtn, "expected Retry button in partial failure banner");

    act(() => {
      retryBtn.click();
    });

    assert.equal(retryCount, 1, "clicking Retry should invoke registered onRetry callback");
    assert.equal(useApiErrorStore.getState().error, null, "clicking Retry should clear error");
    assert.equal(useApiErrorStore.getState().onRetry, null, "clicking Retry should clear onRetry");
  } finally {
    act(() => {
      root.unmount();
    });
    useApiErrorStore.getState().clearApiError();
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    dom.window.close();
  }
});

test("buildSessionExpiredSignInUrl preserves pathname, search, and hash as validated returnTo", () => {
  assert.equal(
    buildSessionExpiredSignInUrl({
      pathname: "/app/map",
      search: "?erf=1029&tab=planning",
      hash: "#rights",
    }),
    "/sign-in?returnTo=%2Fapp%2Fmap%3Ferf%3D1029%26tab%3Dplanning%23rights",
  );
  assert.equal(
    buildSessionExpiredSignInUrl({
      pathname: "/sign-in",
      search: "?plan=pro",
      hash: "",
    }),
    "/sign-in",
  );
});
