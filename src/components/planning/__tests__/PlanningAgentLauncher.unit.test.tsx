/**
 * ============================================================
 * FILE: src/components/planning/__tests__/PlanningAgentLauncher.unit.test.tsx
 * PURPOSE:
 *   JSDOM unit tests for PlanningAgentLauncher verifying bounded
 *   implemented tool execution against POST /api/planning/agent/execute,
 *   disabled deferred tools with unavailable badges, live output rendering,
 *   activity list prepending, and Null-Island [0,0] coordinate rejection.
 *
 * RESPONSIBILITIES:
 *   - Verify implemented tools invoke POST /api/planning/agent/execute.
 *   - Verify deferred tools render disabled and cannot trigger NOT_IMPLEMENTED.
 *   - Verify output and prepended activity appear without page reload.
 *
 * ARCHITECTURE ROLE:
 *   Offline JSDOM component test for Planning Studio Agent Activity launcher.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - ../PlanningAgentLauncher.tsx
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial creation for PlanningAgentLauncher verification.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PlanningAgentActivity } from '../../../types/planning.ts';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let dom: JSDOM;
let container: HTMLDivElement;
let root: Root;

function installDom(): void {
  dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost:3000/app/planning',
  });
  globalThis.window = dom.window as unknown as Window & typeof globalThis;
  globalThis.document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
  });
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Node = dom.window.Node;
  globalThis.Element = dom.window.Element;
  globalThis.Event = dom.window.Event;
  globalThis.MouseEvent = dom.window.MouseEvent;
  globalThis.SVGElement = dom.window.SVGElement;
  container = dom.window.document.getElementById('root') as HTMLDivElement;
  root = createRoot(container);
}

function teardownDom(): void {
  if (root) {
    act(() => {
      root.unmount();
    });
  }
  dom?.window.close();
}

describe('PlanningAgentLauncher', () => {
  beforeEach(() => {
    installDom();
  });

  afterEach(() => {
    teardownDom();
  });

  it('executes an implemented tool via POST /api/planning/agent/execute, renders output, and disables deferred tools', async () => {
    const { PlanningAgentLauncher } = await import('../PlanningAgentLauncher.tsx');

    const recorded: PlanningAgentActivity[] = [];
    const fetchCalls: Array<{ url: string; body: unknown }> = [];

    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      fetchCalls.push({
        url: String(input),
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return new Response(
        JSON.stringify({
          success: true,
          result: {
            id: 'capetown_urban_extent',
            name: 'Cape Town Urban Extent',
            version: '2024.1',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    await act(async () => {
      root.render(
        React.createElement(PlanningAgentLauncher, {
          implementedTools: ['retrieve_dataset_metadata', 'calculate_spatial_buffer'],
          deferredTools: ['retrieve_parcel', 'run_development_prescreen'],
          activities: recorded,
          selectedGeography: 'Claremont',
          activeParcelCenter: [18.465, -33.98],
          onActivityRecorded: (entry) => {
            recorded.unshift(entry);
          },
          fetchImpl: mockFetch,
        })
      );
    });

    // Deferred tools must be disabled and labeled Unavailable
    const deferredGroup = container.querySelector('[aria-label="Deferred planning tools"]');
    assert.ok(deferredGroup, 'deferred tools container must exist');
    const deferredButtons = Array.from(deferredGroup.querySelectorAll('button'));
    assert.equal(deferredButtons.length, 2);
    for (const btn of deferredButtons) {
      assert.equal(btn.disabled, true);
      assert.match(btn.textContent ?? '', /Unavailable/i);
    }

    // Click Run button for retrieve_dataset_metadata
    const runBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      (b.textContent ?? '').includes('Run Dataset Metadata')
    );
    assert.ok(runBtn, 'Run button must exist');

    await act(async () => {
      runBtn.click();
    });

    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0].url, '/api/planning/agent/execute');
    assert.deepEqual(fetchCalls[0].body, {
      toolName: 'retrieve_dataset_metadata',
      params: { datasetId: 'capetown_urban_extent' },
    });

    const outputBox = container.querySelector('[data-testid="planning-agent-output"]');
    assert.ok(outputBox, 'tool output box must render');
    assert.match(outputBox.textContent ?? '', /Cape Town Urban Extent/);
    assert.equal(recorded.length, 1);
    assert.equal(recorded[0].toolInvoked, 'retrieve_dataset_metadata');
    assert.equal(recorded[0].status, 'success');
  });

  it('blocks Null Island [0,0] coordinates before calling /api/planning/agent/execute', async () => {
    const { PlanningAgentLauncher } = await import('../PlanningAgentLauncher.tsx');

    let fetchCount = 0;
    const mockFetch = (async () => {
      fetchCount += 1;
      return new Response(JSON.stringify({ success: true, result: {} }), { status: 200 });
    }) as typeof fetch;

    await act(async () => {
      root.render(
        React.createElement(PlanningAgentLauncher, {
          implementedTools: ['calculate_spatial_buffer'],
          deferredTools: [],
          activities: [],
          selectedGeography: 'Claremont',
          activeParcelCenter: [0, 0],
          fetchImpl: mockFetch,
        })
      );
    });

    const runBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      (b.textContent ?? '').includes('Run Spatial Buffer')
    );
    assert.ok(runBtn);

    await act(async () => {
      runBtn.click();
    });

    assert.equal(fetchCount, 0, 'Null Island [0,0] must not dispatch fetch');
    const alert = container.querySelector('[role="alert"]');
    assert.ok(alert);
    assert.match(alert.textContent ?? '', /Null Island/i);
  });
});
