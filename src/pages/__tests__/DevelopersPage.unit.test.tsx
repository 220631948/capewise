/**
 * ============================================================
 * FILE: src/pages/__tests__/DevelopersPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for the public /developers MCP portal verifying the
 *   11-tool catalog, Claude Desktop & Cursor config snippets, ZAR plan
 *   quotas, and live sandbox query execution.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { createRoot } from 'react-dom/client';
import { DevelopersPage, MCP_TOOL_CATALOG } from '../DevelopersPage.tsx';

async function withDom(fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/developers',
  });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root') as HTMLElement;
  try {
    await fn({ dom, container });
  } finally {
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('DevelopersPage (/developers)', () => {
  it('renders all 13 MCP tools, Claude Desktop and Cursor configs, and ZAR plan quotas', async () => {
    await withDom(async ({ container }) => {
      const root = createRoot(container);
      await act(async () => {
        root.render(
          React.createElement(MemoryRouter, { initialEntries: ['/developers'] }, React.createElement(DevelopersPage)),
        );
      });

      const text = container.textContent || '';
      assert.equal(MCP_TOOL_CATALOG.length, 13);
      for (const tool of MCP_TOOL_CATALOG) {
        assert.ok(text.includes(tool.name), `Expected tool ${tool.name} to be listed on /developers`);
      }
      assert.ok(text.includes('industrial_siting_scorecard'));
      assert.ok(text.includes('infrastructure_siting_screen'));

      // Claude Desktop snippet visible by default
      assert.ok(text.includes('claude_desktop_config.json'));
      assert.ok(text.includes('mcp-remote'));

      // Switch to Cursor tab
      const cursorTab = Array.from(container.querySelectorAll('button[role="tab"]')).find((b) =>
        b.textContent?.includes('Cursor'),
      ) as HTMLButtonElement | undefined;
      assert.ok(cursorTab, 'Cursor config tab must exist');
      await act(async () => {
        cursorTab.click();
      });
      const afterTabText = container.textContent || '';
      assert.ok(afterTabText.includes('.cursor/mcp.json'));

      // Verify ZAR plan prices and MCP monthly quotas
      assert.ok(afterTabText.includes('R0'));
      assert.ok(afterTabText.includes('R299'));
      assert.ok(afterTabText.includes('R660'));
      assert.match(afterTabText, /R1[\s,\u00a0]?990/);

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('submits a live sandbox query to POST /api/mcp/sandbox and displays the JSON response', async () => {
    const prevFetch = globalThis.fetch;
    let capturedBody: Record<string, unknown> | null = null;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          ok: true,
          tool: 'compute_zoning_envelope',
          sandbox: true,
          responseBytes: 312,
          budgetLimitBytes: 32000,
          truncated: false,
          result: { envelope: { maxBulkAreaM2: 650 } },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      await withDom(async ({ container }) => {
        const root = createRoot(container);
        await act(async () => {
          root.render(
            React.createElement(MemoryRouter, { initialEntries: ['/developers'] }, React.createElement(DevelopersPage)),
          );
        });

        const form = container.querySelector('form') as HTMLFormElement | null;
        assert.ok(form, 'Sandbox form must exist');

        await act(async () => {
          form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
        });

        assert.equal(capturedBody?.tool, 'compute_zoning_envelope');
        const text = container.textContent || '';
        assert.ok(text.includes('200 OK'), 'Expected 200 OK status badge after sandbox query');
        assert.ok(text.includes('maxBulkAreaM2'), 'Expected sandbox JSON output to render');

        await act(async () => {
          root.unmount();
        });
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});
