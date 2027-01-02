/**
 * ============================================================
 * FILE: src/pages/__tests__/DevelopersPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for the public /developers MCP portal verifying the
 *   41-tool catalog parity with public/.well-known/mcp.json and
 *   src/mcp/mcpToolMetadata.ts, tier and category filtering, Claude Desktop
 *   & Cursor config snippets, ZAR plan quotas, and live sandbox execution.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { createRoot } from 'react-dom/client';
import { DevelopersPage, MCP_TOOL_CATALOG } from '../DevelopersPage.tsx';
import {
  CORE_MCP_TOOL_LIST,
  MCP_TOOL_METADATA,
} from '../../mcp/mcpToolMetadata.ts';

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
  it('renders all 41 MCP tools matching mcp.json, classifies only the 7 core tools as core, and supports tier/category filtering', async () => {
    const manifestPath = path.resolve(process.cwd(), 'public/.well-known/mcp.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      tiers: { coreTools: string[] };
      capabilities: { tools: string[] };
    };

    assert.equal(MCP_TOOL_CATALOG.length, 41);
    assert.deepEqual(
      MCP_TOOL_CATALOG.map((t) => t.name).sort(),
      [...manifest.capabilities.tools].sort(),
      '/developers MCP_TOOL_CATALOG must match public/.well-known/mcp.json capabilities.tools',
    );
    const catalogCoreTools = MCP_TOOL_CATALOG.filter((t) => t.tier === 'core')
      .map((t) => t.name)
      .sort();
    assert.deepEqual(
      catalogCoreTools,
      [...manifest.tiers.coreTools].sort(),
      '/developers core tools must match public/.well-known/mcp.json tiers.coreTools',
    );
    assert.deepEqual(catalogCoreTools, [...CORE_MCP_TOOL_LIST].sort());
    assert.equal(catalogCoreTools.length, 7);

    const devPipeline = MCP_TOOL_CATALOG.find((t) => t.name === 'development_pipeline');
    const gridCapacity = MCP_TOOL_CATALOG.find((t) => t.name === 'grid_capacity');
    assert.equal(devPipeline?.tier, 'all', 'development_pipeline must be in all tier');
    assert.equal(gridCapacity?.tier, 'all', 'grid_capacity must be in all tier');
    assert.equal(MCP_TOOL_CATALOG, MCP_TOOL_METADATA);

    await withDom(async ({ container }) => {
      const root = createRoot(container);
      await act(async () => {
        root.render(
          React.createElement(MemoryRouter, { initialEntries: ['/developers'] }, React.createElement(DevelopersPage)),
        );
      });

      const text = container.textContent || '';
      assert.ok(text.includes('41 Spatial Tools'));
      assert.ok(text.includes('41 Geospatial MCP Tools'));
      for (const tool of MCP_TOOL_CATALOG) {
        assert.ok(text.includes(tool.name), `Expected tool ${tool.name} to be listed on /developers`);
      }

      // Filter to Core tier (7 tools)
      const coreFilterBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Core · Free Sandbox (7)'),
      ) as HTMLButtonElement | undefined;
      assert.ok(coreFilterBtn, 'Core tier filter button must exist');
      await act(async () => {
        coreFilterBtn.click();
      });
      const coreCards = container.querySelectorAll('[data-mcp-tool-card]');
      assert.equal(coreCards.length, 7, 'Core filter must display exactly 7 tool cards');
      const coreCardNames = Array.from(coreCards).map((el) => el.getAttribute('data-mcp-tool-card'));
      assert.equal(coreCardNames.includes('development_pipeline'), false);
      assert.equal(coreCardNames.includes('grid_capacity'), false);

      // Filter to Paid / All-Tier (34 tools)
      const paidFilterBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Paid · All-Tier (34)'),
      ) as HTMLButtonElement | undefined;
      assert.ok(paidFilterBtn, 'Paid tier filter button must exist');
      await act(async () => {
        paidFilterBtn.click();
      });
      const paidCards = container.querySelectorAll('[data-mcp-tool-card]');
      assert.equal(paidCards.length, 34, 'Paid filter must display exactly 34 tool cards');
      const paidCardNames = Array.from(paidCards).map((el) => el.getAttribute('data-mcp-tool-card'));
      assert.equal(paidCardNames.includes('development_pipeline'), true);
      assert.equal(paidCardNames.includes('grid_capacity'), true);

      // Reset to All Tools and test category filter
      const allFilterBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('All Tools (41)'),
      ) as HTMLButtonElement | undefined;
      assert.ok(allFilterBtn, 'All Tools filter button must exist');
      await act(async () => {
        allFilterBtn.click();
      });
      assert.equal(container.querySelectorAll('[data-mcp-tool-card]').length, 41);

      const categorySelect = container.querySelector('#mcp-category-filter') as HTMLSelectElement | null;
      assert.ok(categorySelect, 'Category filter select must exist');
      await act(async () => {
        categorySelect.value = 'Spatial Geometry';
        categorySelect.dispatchEvent(new window.Event('change', { bubbles: true }));
      });
      assert.equal(
        container.querySelectorAll('[data-mcp-tool-card]').length,
        MCP_TOOL_CATALOG.filter((t) => t.category === 'Spatial Geometry').length,
      );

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
