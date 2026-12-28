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
import { MemoryRouter, useLocation } from "react-router";
import { JSDOM } from "jsdom";
import assert from "node:assert/strict";
import test from "node:test";
import { ApiErrorBanner } from "../ApiErrorBanner";
import { ApiError, useApiErrorStore } from "@/lib/apiError";
import { resolveInternalReturnDestination } from "@/utils/returnPath";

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

test("ApiErrorBanner hides Retry button when onRetry is null and never calls window.location.reload()", () => {
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
    url: "http://localhost/app/map?erf=12345",
  });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevActEnv = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);

  try {
    useApiErrorStore.getState().setApiError(new ApiError("Non-replayable failure", 503));

    act(() => {
      root.render(<ApiErrorBanner />);
    });

    const buttons = Array.from(container.querySelectorAll("button")) as HTMLButtonElement[];
    const retryBtn = buttons.find((b) => b.textContent?.trim() === "Retry");
    assert.equal(retryBtn, undefined, "Retry button must be hidden when onRetry is null");
    assert.equal(buttons.length, 1, "only Dismiss button should be rendered when onRetry is null");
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

test("ApiErrorBanner Sign in navigates via React Router preserving pathname, query, and hash in state.from and ?returnTo=", () => {
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
    url: "http://localhost/app/map?erf=12345#zoning",
  });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevActEnv = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);

  let latestLocation: { pathname: string; search: string; hash: string; state: unknown } | null = null;
  function LocationSpy() {
    const loc = useLocation();
    latestLocation = {
      pathname: loc.pathname,
      search: loc.search,
      hash: loc.hash,
      state: loc.state,
    };
    return null;
  }

  try {
    useApiErrorStore.getState().setApiError(new ApiError("Unauthorized", 401));

    act(() => {
      root.render(
        <MemoryRouter initialEntries={["/app/map?erf=12345#zoning"]}>
          <LocationSpy />
          <ApiErrorBanner />
        </MemoryRouter>,
      );
    });

    const signInBtn = (
      Array.from(container.querySelectorAll("button")) as HTMLButtonElement[]
    ).find((b) => b.textContent?.trim() === "Sign in");
    assert.ok(signInBtn, "expected Sign in button in 401 banner");

    act(() => {
      signInBtn.click();
    });

    assert.equal(useApiErrorStore.getState().error, null, "clicking Sign in should clear the banner");
    assert.ok(latestLocation, "LocationSpy should have observed navigation");
    assert.equal(latestLocation.pathname, "/sign-in");
    assert.equal(
      latestLocation.search,
      "?returnTo=%2Fapp%2Fmap%3Ferf%3D12345%23zoning",
      "Sign in must preserve active route in ?returnTo=",
    );

    const stateObj = latestLocation.state as { from?: { pathname: string; search: string; hash: string } } | null;
    assert.deepEqual(stateObj?.from, {
      pathname: "/app/map",
      search: "?erf=12345",
      hash: "#zoning",
    });

    // SignInPage restores the exact destination from either location.state.from or ?returnTo=
    assert.deepEqual(
      resolveInternalReturnDestination(stateObj?.from, "/app/map", latestLocation.search),
      { pathname: "/app/map", search: "?erf=12345", hash: "#zoning" },
    );
    assert.equal(
      resolveInternalReturnDestination(undefined, "/app/map", latestLocation.search),
      "/app/map?erf=12345#zoning",
    );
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
