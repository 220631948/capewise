/**
 * ============================================================
 * FILE: src/lib/__tests__/chartTheme.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying WCAG 2.2 Level AA contrast compliance of
 *   the semantic --chart-* CSS tokens in src/index.css, verifying
 *   zero hardcoded hex values in src/lib/chartTheme.ts, and ensuring
 *   all 11 Recharts components in src/ contain zero raw hex color
 *   literals.
 *
 * RESPONSIBILITIES:
 *   - Parse :root and .dark blocks from src/index.css
 *   - Assert --chart-axis >= 4.5:1 (SC 1.4.3) on light and dark surfaces
 *   - Assert --chart-tooltip-fg on --chart-tooltip-bg >= 4.5:1
 *   - Assert --chart-series-1..6 >= 3.0:1 (SC 1.4.11) on light and dark surfaces
 *   - Assert src/lib/chartTheme.ts exports CSS variable references only
 *   - Assert all 11 Recharts components contain zero hardcoded hex colors
 *
 * ARCHITECTURE ROLE:
 *   Automated regression gate protecting chart contrast and theme parity.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @/lib/chartTheme
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial creation for semantic chart token migration.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CHART_AXIS_TICK,
  CHART_COLORS,
  CHART_GRID_PROPS,
  CHART_SERIES_PALETTE,
  CHART_TOOLTIP_CONTENT_STYLE,
  CHART_TOOLTIP_ITEM_STYLE,
  CHART_TOOLTIP_LABEL_STYLE,
} from '@/lib/chartTheme';

const CSS_PATH = path.resolve(process.cwd(), 'src/index.css');
const THEME_HELPER_PATH = path.resolve(process.cwd(), 'src/lib/chartTheme.ts');

const RECHARTS_COMPONENTS = [
  'src/pages/app/AnalyticsPage.tsx',
  'src/components/charts/PriceForecastChart.tsx',
  'src/components/charts/ValuationTrendChart.tsx',
  'src/components/forecast/PriceForecastChart.tsx',
  'src/components/property/FutureValuationMLPanel.tsx',
  'src/components/admin/TenantUsageChart.tsx',
  'src/components/audit/SuperAdminAuditDashboard.tsx',
  'src/components/history/TransactionTimeline.tsx',
  'src/pages/app/FeatureVerificationPage.tsx',
  'src/components/map/ValuationTrendMiniChart.tsx',
  'src/components/map/drawer/DealsTab.tsx',
] as const;

const REQUIRED_CHART_TOKENS = [
  'chart-axis',
  'chart-grid',
  'chart-tooltip-bg',
  'chart-tooltip-border',
  'chart-tooltip-fg',
  'chart-series-1',
  'chart-series-2',
  'chart-series-3',
  'chart-series-4',
  'chart-series-5',
  'chart-series-6',
] as const;

const SERIES_TOKENS = [
  'chart-series-1',
  'chart-series-2',
  'chart-series-3',
  'chart-series-4',
  'chart-series-5',
  'chart-series-6',
] as const;

const LIGHT_SURFACES = ['#FFFFFF', '#F8FAFC', '#F1F5F9'] as const;
const DARK_SURFACES = ['#0F172A', '#1E293B'] as const;

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const linear = [r / 255, g / 255, b / 255].map((channel) =>
    channel <= 0.03928 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4),
  );
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(hexToRgb(fgHex));
  const l2 = relativeLuminance(hexToRgb(bgHex));
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

function readCssBlock(css: string, selectorRegex: string): string {
  const start = css.search(new RegExp(`(^|\\n)${selectorRegex}\\s*\\{`));
  assert.notEqual(start, -1, `Expected ${selectorRegex} block in src/index.css`);
  const open = css.indexOf('{', start);
  const close = css.indexOf('\n}', open);
  return css.slice(open + 1, close);
}

function parseHexDeclarations(block: string): Record<string, string> {
  const tokens: Record<string, string> = {};
  for (const match of block.matchAll(/--([a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,8})\s*;/g)) {
    tokens[match[1]] = match[2];
  }
  return tokens;
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

describe('Semantic chart tokens in src/index.css', () => {
  const css = fs.readFileSync(CSS_PATH, 'utf8');
  const rootTokens = parseHexDeclarations(readCssBlock(css, ':root'));
  const darkTokens = parseHexDeclarations(readCssBlock(css, '\\.dark'));

  it('defines all required --chart-* tokens in both :root and .dark', () => {
    for (const token of REQUIRED_CHART_TOKENS) {
      assert.ok(rootTokens[token], `Missing --${token} in :root`);
      assert.ok(darkTokens[token], `Missing --${token} in .dark`);
    }
  });

  it('meets WCAG 2.2 SC 1.4.3 (>= 4.5:1) for --chart-axis on light and dark surfaces', () => {
    for (const surface of LIGHT_SURFACES) {
      const ratio = contrastRatio(rootTokens['chart-axis'], surface);
      assert.ok(
        ratio >= 4.5,
        `Light --chart-axis (${rootTokens['chart-axis']}) on ${surface} = ${ratio.toFixed(2)}:1 < 4.5:1`,
      );
    }

    for (const surface of DARK_SURFACES) {
      const ratio = contrastRatio(darkTokens['chart-axis'], surface);
      assert.ok(
        ratio >= 4.5,
        `Dark --chart-axis (${darkTokens['chart-axis']}) on ${surface} = ${ratio.toFixed(2)}:1 < 4.5:1`,
      );
    }
  });

  it('meets WCAG 2.2 SC 1.4.3 (>= 4.5:1) for chart tooltip foreground on tooltip background', () => {
    const lightRatio = contrastRatio(rootTokens['chart-tooltip-fg'], rootTokens['chart-tooltip-bg']);
    assert.ok(
      lightRatio >= 4.5,
      `Light tooltip contrast = ${lightRatio.toFixed(2)}:1 < 4.5:1`,
    );

    const darkRatio = contrastRatio(darkTokens['chart-tooltip-fg'], darkTokens['chart-tooltip-bg']);
    assert.ok(
      darkRatio >= 4.5,
      `Dark tooltip contrast = ${darkRatio.toFixed(2)}:1 < 4.5:1`,
    );
  });

  it('meets WCAG 2.2 SC 1.4.11 (>= 3.0:1) for --chart-series-1..6 on light and dark surfaces', () => {
    for (const token of SERIES_TOKENS) {
      for (const surface of LIGHT_SURFACES) {
        const ratio = contrastRatio(rootTokens[token], surface);
        assert.ok(
          ratio >= 3.0,
          `Light --${token} (${rootTokens[token]}) on ${surface} = ${ratio.toFixed(2)}:1 < 3.0:1`,
        );
      }

      for (const surface of DARK_SURFACES) {
        const ratio = contrastRatio(darkTokens[token], surface);
        assert.ok(
          ratio >= 3.0,
          `Dark --${token} (${darkTokens[token]}) on ${surface} = ${ratio.toFixed(2)}:1 < 3.0:1`,
        );
      }
    }
  });
});

describe('src/lib/chartTheme.ts helper contract', () => {
  it('exports CSS custom property references with zero raw hex values', () => {
    const rawSource = stripComments(fs.readFileSync(THEME_HELPER_PATH, 'utf8'));
    assert.equal(
      /#[0-9a-fA-F]{3,8}\b/.test(rawSource),
      false,
      'src/lib/chartTheme.ts must not contain hardcoded hex colors',
    );

    for (const [key, value] of Object.entries(CHART_COLORS)) {
      assert.match(value, /^var\(--[a-z0-9-]+\)$/, `CHART_COLORS.${key} must reference a CSS custom property`);
    }

    assert.equal(CHART_SERIES_PALETTE.length, 6);
    assert.equal(CHART_AXIS_TICK.fill, CHART_COLORS.axis);
    assert.equal(CHART_GRID_PROPS.stroke, CHART_COLORS.grid);
    assert.equal(CHART_TOOLTIP_CONTENT_STYLE.backgroundColor, CHART_COLORS.tooltipBg);
    assert.equal(CHART_TOOLTIP_CONTENT_STYLE.color, CHART_COLORS.tooltipFg);
    assert.equal(CHART_TOOLTIP_ITEM_STYLE.color, CHART_COLORS.tooltipFg);
    assert.equal(CHART_TOOLTIP_LABEL_STYLE.color, CHART_COLORS.tooltipFg);
  });
});

describe('Recharts component hex-free contract', () => {
  it('all 11 Recharts components contain zero hardcoded hex color literals', () => {
    const hexColorRe = /['"`]#[0-9a-fA-F]{3,8}['"`]/g;
    const violations: string[] = [];

    for (const relPath of RECHARTS_COMPONENTS) {
      const absPath = path.resolve(process.cwd(), relPath);
      const source = stripComments(fs.readFileSync(absPath, 'utf8'));
      const matches = source.match(hexColorRe);
      if (matches) {
        violations.push(`${relPath}: ${matches.join(', ')}`);
      }
    }

    assert.deepEqual(
      violations,
      [],
      `Found hardcoded hex color literals in Recharts components:\n${violations.join('\n')}`,
    );
  });
});
