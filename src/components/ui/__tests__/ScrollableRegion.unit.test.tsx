/**
 * ============================================================
 * FILE: src/components/ui/__tests__/ScrollableRegion.unit.test.tsx
 * PURPOSE:
 *   Unit tests for ScrollableRegion and Table keyboard-scrolling
 *   semantics, plus a static repository regression test ensuring no
 *   scrollable table wrapper or scrollable <pre> code block in src/
 *   omits keyboard focusability and region semantics.
 *
 * RESPONSIBILITIES:
 *   - Verify ScrollableRegion renders role="region", tabIndex={0},
 *     aria-label / aria-labelledby, inset focus-visible ring classes,
 *     and polymorphic div / pre rendering with ref forwarding.
 *   - Verify Table wraps <table> in ScrollableRegion with accessible
 *     name fallbacks and preserves HTMLTableElement ref forwarding.
 *   - Enforce a static regression gate over src/ TSX files so future
 *     scrollable table wrappers and <pre> blocks remain WCAG 2.2
 *     SC 2.1.1 / SC 1.3.1 / SC 2.4.7 compliant.
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite wired into `npm run test:unit`.
 *
 * KEY ELEMENTS:
 *   - renderToString markup assertions for ScrollableRegion and Table
 *   - JSDOM ref-forwarding tests for ScrollableRegion (div/pre) and Table
 *   - Static source scan over src/ TSX files
 *
 * DEPENDENCIES:
 *   - react, react-dom/server, react-dom/client, jsdom
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ../ScrollableRegion, ../Table
 *
 * DATA FLOW:
 *   Input:  Component props and src/ TSX source files
 *   Output: Test assertions failing on missing keyboard scrolling semantics
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created unit and static regression tests for ScrollableRegion and Table.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/components/ui/__tests__/ScrollableRegion.unit.test.tsx`.
 * ============================================================
 */
import React, { act } from 'react';
import { renderToString } from 'react-dom/server';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ScrollableRegion } from '../ScrollableRegion';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../Table';

function withJsdom(fn: (dom: JSDOM, container: HTMLElement) => Promise<void> | void) {
  return async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevHTMLElement = globalThis.HTMLElement;
    const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

    (globalThis as Record<string, unknown>).window = dom.window;
    (globalThis as Record<string, unknown>).document = dom.window.document;
    (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

    const container = dom.window.document.getElementById('root')!;
    try {
      await fn(dom, container);
    } finally {
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  };
}

test('ScrollableRegion renders div with role="region", tabIndex={0}, aria-label, and inset focus ring', () => {
  const html = renderToString(
    <ScrollableRegion aria-label="POPIA Register">
      <table>
        <tbody>
          <tr>
            <td>Row 1</td>
          </tr>
        </tbody>
      </table>
    </ScrollableRegion>,
  );

  assert.ok(html.startsWith('<div '), 'default element should be <div>');
  assert.ok(html.includes('role="region"'), 'must render role="region"');
  assert.ok(html.includes('tabindex="0"'), 'must render tabindex="0"');
  assert.ok(html.includes('aria-label="POPIA Register"'), 'must render aria-label');
  assert.ok(html.includes('overflow-auto'), 'must default to overflow-auto when no overflow class is supplied');
  assert.ok(html.includes('focus-visible:outline-2'), 'must apply focus-visible outline');
  assert.ok(html.includes('focus-visible:-outline-offset-2'), 'must apply inset outline offset');
  assert.ok(html.includes('focus-visible:outline-focus-ring'), 'must use focus-ring design token');
});

test('ScrollableRegion supports aria-labelledby and preserves explicit overflow-x-auto without duplicating overflow-auto', () => {
  const html = renderToString(
    <ScrollableRegion aria-labelledby="table-heading" className="overflow-x-auto rounded-lg">
      <div>Table content</div>
    </ScrollableRegion>,
  );

  assert.ok(html.includes('aria-labelledby="table-heading"'), 'must render aria-labelledby');
  assert.ok(html.includes('overflow-x-auto'), 'must preserve overflow-x-auto');
  assert.ok(!html.includes('overflow-auto'), 'must not inject overflow-auto when overflow-x-auto is specified');
});

test('ScrollableRegion supports polymorphic as="pre" rendering for code and stack blocks', () => {
  const html = renderToString(
    <ScrollableRegion as="pre" aria-label="Generated Python script" className="max-h-60 overflow-auto font-mono">
      <code>print("CapeWise")</code>
    </ScrollableRegion>,
  );

  assert.ok(html.startsWith('<pre '), 'as="pre" must render <pre>');
  assert.ok(html.includes('role="region"'), 'pre region must render role="region"');
  assert.ok(html.includes('tabindex="0"'), 'pre region must render tabindex="0"');
  assert.ok(html.includes('aria-label="Generated Python script"'), 'pre region must render aria-label');
  assert.ok(html.includes('focus-visible:-outline-offset-2'), 'pre region must include inset focus ring');
});

test(
  'ScrollableRegion forwards refs to HTMLDivElement and HTMLPreElement',
  withJsdom(async (_dom, container) => {
    const divRef = React.createRef<HTMLDivElement>();
    const preRef = React.createRef<HTMLPreElement>();
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          <>
            <ScrollableRegion ref={divRef} aria-label="Div scroll region">
              <span>Div body</span>
            </ScrollableRegion>
            <ScrollableRegion ref={preRef} as="pre" aria-label="Pre scroll region">
              <span>Pre body</span>
            </ScrollableRegion>
          </>,
        );
      });

      assert.equal(divRef.current?.tagName, 'DIV', 'default ref should point to DIV');
      assert.equal(divRef.current?.getAttribute('tabindex'), '0');
      assert.equal(preRef.current?.tagName, 'PRE', 'as="pre" ref should point to PRE');
      assert.equal(preRef.current?.getAttribute('role'), 'region');
    } finally {
      await act(async () => {
        root.unmount();
      });
    }
  }),
);

test('Table renders ScrollableRegion wrapper with default fallback label and custom containerLabel / containerLabelledBy', () => {
  const defaultHtml = renderToString(
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Column A</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow>
          <TableCell>Value A</TableCell>
        </TableRow>
      </TableBody>
    </Table>,
  );

  assert.ok(defaultHtml.includes('role="region"'), 'Table wrapper must expose role="region"');
  assert.ok(defaultHtml.includes('tabindex="0"'), 'Table wrapper must expose tabindex="0"');
  assert.ok(defaultHtml.includes('aria-label="Scrollable data table"'), 'Table wrapper must have safe fallback label');
  assert.ok(defaultHtml.includes('focus-visible:-outline-offset-2'), 'Table wrapper must apply inset focus ring');

  const customLabelHtml = renderToString(
    <Table containerLabel="Municipal valuation bands">
      <TableBody>
        <TableRow>
          <TableCell>Band 1</TableCell>
        </TableRow>
      </TableBody>
    </Table>,
  );
  assert.ok(customLabelHtml.includes('aria-label="Municipal valuation bands"'), 'Table must forward containerLabel');

  const labelledByHtml = renderToString(
    <Table containerLabelledBy="bands-heading">
      <TableBody>
        <TableRow>
          <TableCell>Band 1</TableCell>
        </TableRow>
      </TableBody>
    </Table>,
  );
  assert.ok(labelledByHtml.includes('aria-labelledby="bands-heading"'), 'Table must forward containerLabelledBy');
});

test(
  'Table preserves HTMLTableElement ref forwarding to <table>',
  withJsdom(async (_dom, container) => {
    const tableRef = React.createRef<HTMLTableElement>();
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          <Table ref={tableRef} containerLabel="Parcels table">
            <TableBody>
              <TableRow>
                <TableCell>ERF 123</TableCell>
              </TableRow>
            </TableBody>
          </Table>,
        );
      });

      assert.equal(tableRef.current?.tagName, 'TABLE', 'Table ref must forward to HTMLTableElement');
      assert.equal(tableRef.current?.parentElement?.getAttribute('role'), 'region');
      assert.equal(tableRef.current?.parentElement?.getAttribute('tabindex'), '0');
    } finally {
      await act(async () => {
        root.unmount();
      });
    }
  }),
);

function walkTsxFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      results.push(...walkTsxFiles(fullPath));
    } else if (entry.name.endsWith('.tsx')) {
      results.push(fullPath);
    }
  }
  return results;
}

const OVERFLOW_SCROLL_RE = /\boverflow(?:-[xy])?-(?:auto|scroll)\b/;

test('Static regression: every scrollable table wrapper and scrollable <pre> in src/ exposes keyboard focus and region semantics', () => {
  const srcRoot = path.resolve(process.cwd(), 'src');
  const files = walkTsxFiles(srcRoot);
  const violations: string[] = [];

  for (const filePath of files) {
    const relPath = path.relative(process.cwd(), filePath);
    if (relPath === 'src/components/ui/ScrollableRegion.tsx') continue;

    const lines = fs.readFileSync(filePath, 'utf8').split('\n');

    // 1. Check scrollable wrappers around <table>
    for (let i = 0; i < lines.length; i++) {
      if (!/<table\b/.test(lines[i])) continue;

      for (let j = i - 1; j >= Math.max(0, i - 20); j--) {
        if (!OVERFLOW_SCROLL_RE.test(lines[j])) continue;

        // Inspect opening tag window around line j
        const tagWindow = lines.slice(Math.max(0, j - 4), Math.min(lines.length, j + 5)).join(' ');
        const usesScrollableRegion = /<ScrollableRegion\b/.test(tagWindow);
        const hasManualCompliance =
          /tabIndex=\{0\}/.test(tagWindow) &&
          /role=["']region["']/.test(tagWindow) &&
          /aria-label(?:ledby)?=/.test(tagWindow);

        if (!usesScrollableRegion && !hasManualCompliance) {
          violations.push(
            `${relPath}:${j + 1} — scrollable table wrapper missing ScrollableRegion (or tabIndex={0} + role="region" + aria-label/aria-labelledby)`,
          );
        }
        break;
      }
    }

    // 2. Check raw scrollable <pre> blocks
    for (let i = 0; i < lines.length; i++) {
      if (!/<pre\b/.test(lines[i])) continue;

      const tagWindow = lines.slice(i, Math.min(lines.length, i + 8)).join(' ');
      if (!OVERFLOW_SCROLL_RE.test(tagWindow)) continue;

      const hasManualCompliance =
        /tabIndex=\{0\}/.test(tagWindow) &&
        /role=["']region["']/.test(tagWindow) &&
        /aria-label(?:ledby)?=/.test(tagWindow);

      if (!hasManualCompliance) {
        violations.push(
          `${relPath}:${i + 1} — scrollable <pre> block missing ScrollableRegion as="pre" (or tabIndex={0} + role="region" + aria-label/aria-labelledby)`,
        );
      }
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Found scrollable table wrappers or <pre> blocks without keyboard access:\n${violations.join('\n')}`,
  );
});
