/**
 * ============================================================
 * FILE: src/components/map/__tests__/GoogleNearbyPlaces.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying GoogleNearbyPlaces aligns with the shared OSINT
 *   reliability envelope on HTTP 503 outages (never rendering "No POIs Found"
 *   on service unavailability), supports Retry recovery, renders "No POIs Found"
 *   on genuine HTTP 200 empty responses, and filters "Other" consistently with
 *   the shared POI taxonomy mapper.
 *
 * RESPONSIBILITIES:
 *   - Assert HTTP 503 renders an accessible outage alert banner and Retry button
 *   - Assert Retry re-fetches and recovers when upstream becomes available
 *   - Assert HTTP 200 empty list renders "No POIs Found"
 *   - Assert clicking "Other" filter displays only non-named-category POIs matching pill count
 *
 * ARCHITECTURE ROLE:
 *   Deterministic JSDOM component unit test executed via node:test + tsx.
 *
 * KEY ELEMENTS:
 *   - node:test cases mounting GoogleNearbyPlaces in JSDOM with mocked global fetch
 *
 * DEPENDENCIES:
 *   - react, react-dom/client, jsdom, node:assert/strict, node:test
 *   - ../GoogleNearbyPlaces
 *
 * DATA FLOW:
 *   Input:  Mocked POST /api/maps/placesNearby HTTP responses (503, 200 empty, 200 mixed)
 *   Output: Verified DOM outage banner, empty state, and category filtering
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for OSINT reliability envelope and shared POI taxonomy verification.
 * ============================================================
 */

import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { JSDOM } from "jsdom";
import assert from "node:assert/strict";
import test from "node:test";
import { GoogleNearbyPlaces } from "../GoogleNearbyPlaces";

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

function setupDom(): {
  container: HTMLElement;
  root: Root;
  cleanup: () => void;
} {
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
    url: "http://localhost:5173/",
  });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevActEnv = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);

  return {
    container,
    root,
    cleanup: () => {
      act(() => {
        root.unmount();
      });
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    },
  };
}

test("GoogleNearbyPlaces renders outage banner on HTTP 503 instead of No POIs Found and recovers on Retry", async () => {
  const prevFetch = globalThis.fetch;
  let calls = 0;

  globalThis.fetch = (async () => {
    calls += 1;
    if (calls === 1) {
      return new Response(
        JSON.stringify({
          places: [],
          status: "unavailable",
          error: "Nearby places service is temporarily unavailable.",
          reliability: {
            status: "unavailable",
            measurementState: "unavailable",
            data: null,
            provenance: {
              providerId: "google-places-nearby",
              source: "Google Places Nearby",
              attribution: "Google Maps Platform",
              retrievedAt: "2026-12-28T00:00:00Z",
              lifecycleState: "UNAVAILABLE",
            },
            error: {
              code: "OSINT_UPSTREAM_HTTP_ERROR",
              message: "Nearby places service is temporarily unavailable.",
              statusCode: 503,
              retryable: true,
            },
          },
        }),
        { status: 503, headers: { "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({
        status: "ok",
        places: [
          {
            id: "place-1",
            displayName: { text: "Civic Centre Bus Station" },
            formattedAddress: "12 Hertzog Blvd, Cape Town",
            primaryType: "bus_station",
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  }) as typeof fetch;

  const { container, root, cleanup } = setupDom();

  try {
    act(() => {
      root.render(<GoogleNearbyPlaces location={{ lat: -33.9249, lng: 18.4241 }} />);
    });
    await flushMicrotasks();

    const alertEl = container.querySelector('[role="alert"]');
    assert.ok(alertEl, "Expected an accessible role='alert' outage banner on HTTP 503");
    assert.ok(
      container.textContent?.includes("Nearby Places Service Unavailable"),
      "Expected outage heading on HTTP 503"
    );
    assert.equal(
      container.textContent?.includes("No POIs Found"),
      false,
      "Must never display 'No POIs Found' when backend returns HTTP 503"
    );

    const retryBtn = (
      Array.from(container.querySelectorAll("button")) as HTMLButtonElement[]
    ).find((b) => b.textContent?.includes("Retry"));
    assert.ok(retryBtn, "Expected Retry button in outage banner");

    act(() => {
      retryBtn.click();
    });
    await flushMicrotasks();

    assert.equal(calls, 2);
    assert.ok(
      container.textContent?.includes("Civic Centre Bus Station"),
      "Expected recovered place after Retry"
    );
  } finally {
    cleanup();
    globalThis.fetch = prevFetch;
  }
});

test("GoogleNearbyPlaces renders No POIs Found on HTTP 200 empty response", async () => {
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        status: "empty",
        places: [],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    )) as typeof fetch;

  const { container, root, cleanup } = setupDom();

  try {
    act(() => {
      root.render(<GoogleNearbyPlaces location={{ lat: -33.9249, lng: 18.4241 }} />);
    });
    await flushMicrotasks();

    assert.ok(
      container.textContent?.includes("No POIs Found"),
      "Expected 'No POIs Found' on genuine HTTP 200 empty response"
    );
    assert.equal(container.querySelector('[role="alert"]'), null);
  } finally {
    cleanup();
    globalThis.fetch = prevFetch;
  }
});

test("GoogleNearbyPlaces Other filter accurately matches shared POI taxonomy count", async () => {
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        status: "ok",
        places: [
          {
            id: "p-transit",
            displayName: { text: "MyCiTi Station" },
            primaryType: "bus_station",
          },
          {
            id: "p-food",
            displayName: { text: "Kloof Cafe" },
            primaryType: "coffee_shop",
          },
          {
            id: "p-other-1",
            displayName: { text: "Company's Garden" },
            primaryType: "national_park",
          },
          {
            id: "p-other-2",
            displayName: { text: "Central Bank Branch" },
            primaryType: "bank",
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    )) as typeof fetch;

  const { container, root, cleanup } = setupDom();

  try {
    act(() => {
      root.render(<GoogleNearbyPlaces location={{ lat: -33.9249, lng: 18.4241 }} />);
    });
    await flushMicrotasks();

    const otherBtn = (
      Array.from(container.querySelectorAll("button")) as HTMLButtonElement[]
    ).find((b) => b.textContent?.includes("Other") && b.textContent?.includes("(2)"));
    assert.ok(otherBtn, "Expected 'Other (2)' filter pill");

    act(() => {
      otherBtn.click();
    });

    const text = container.textContent ?? "";
    assert.ok(text.includes("Company's Garden"));
    assert.ok(text.includes("Central Bank Branch"));
    assert.equal(text.includes("MyCiTi Station"), false);
    assert.equal(text.includes("Kloof Cafe"), false);
  } finally {
    cleanup();
    globalThis.fetch = prevFetch;
  }
});
