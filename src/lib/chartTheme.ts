/**
 * ============================================================
 * FILE: src/lib/chartTheme.ts
 * PURPOSE:
 *   Shared Recharts theming helper exposing typed CSS custom-property
 *   references backed by src/index.css (--chart-* tokens) so all chart
 *   axes, grids, tooltips, and data series automatically adapt across
 *   light and dark modes under WCAG 2.2 Level AA.
 *
 * RESPONSIBILITIES:
 *   - Export semantic CSS variable references for chart axes, grids,
 *     tooltips, and six categorical data series (CHART_COLORS)
 *   - Export reusable Recharts prop objects (CHART_AXIS_TICK,
 *     CHART_GRID_PROPS, CHART_TOOLTIP_CONTENT_STYLE, etc.)
 *   - Never duplicate raw hex values; src/index.css is the sole source
 *     of truth for color literals
 *
 * ARCHITECTURE ROLE:
 *   Lightweight presentation utility imported by Recharts components
 *   across analytics, forecast, property, history, and admin views.
 *
 * KEY ELEMENTS:
 *   - CHART_COLORS, CHART_SERIES_PALETTE
 *   - CHART_AXIS_TICK, CHART_GRID_PROPS
 *   - CHART_TOOLTIP_CONTENT_STYLE, CHART_TOOLTIP_ITEM_STYLE,
 *     CHART_TOOLTIP_LABEL_STYLE, CHART_TOOLTIP_CURSOR
 *
 * DEPENDENCIES:
 *   - react (CSSProperties type only)
 *   - src/index.css (--chart-* and --bg-* custom properties)
 *
 * DATA FLOW:
 *   Input: Static CSS variable names
 *   Output: Typed Recharts style/prop objects resolved by the browser
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial creation to eliminate hardcoded hex colors
 *     across Recharts components and enforce WCAG 2.2 SC 1.4.3 / 1.4.11.
 *
 * AI AGENT NOTES:
 *   - Keep this module free of raw hex literals and runtime Recharts
 *     imports so lazy chunk boundaries remain intact.
 * ============================================================
 */

import type { CSSProperties } from 'react';

export const CHART_COLORS = {
  axis: 'var(--chart-axis)',
  grid: 'var(--chart-grid)',
  tooltipBg: 'var(--chart-tooltip-bg)',
  tooltipBorder: 'var(--chart-tooltip-border)',
  tooltipFg: 'var(--chart-tooltip-fg)',
  surfaceElevated: 'var(--bg-elevated)',
  surfaceMuted: 'var(--bg-muted)',
  series1: 'var(--chart-series-1)',
  series2: 'var(--chart-series-2)',
  series3: 'var(--chart-series-3)',
  series4: 'var(--chart-series-4)',
  series5: 'var(--chart-series-5)',
  series6: 'var(--chart-series-6)',
} as const;

export type ChartColorToken = (typeof CHART_COLORS)[keyof typeof CHART_COLORS];

export const CHART_SERIES_PALETTE = [
  CHART_COLORS.series1,
  CHART_COLORS.series2,
  CHART_COLORS.series3,
  CHART_COLORS.series4,
  CHART_COLORS.series5,
  CHART_COLORS.series6,
] as const;

export const CHART_AXIS_TICK = {
  fill: CHART_COLORS.axis,
  fontSize: 10,
} as const;

export const CHART_GRID_PROPS = {
  strokeDasharray: '3 3',
  vertical: false,
  stroke: CHART_COLORS.grid,
} as const;

export const CHART_TOOLTIP_CONTENT_STYLE: CSSProperties = {
  backgroundColor: CHART_COLORS.tooltipBg,
  border: `1px solid ${CHART_COLORS.tooltipBorder}`,
  borderRadius: '8px',
  color: CHART_COLORS.tooltipFg,
  fontSize: '11px',
};

export const CHART_TOOLTIP_ITEM_STYLE: CSSProperties = {
  color: CHART_COLORS.tooltipFg,
};

export const CHART_TOOLTIP_LABEL_STYLE: CSSProperties = {
  color: CHART_COLORS.tooltipFg,
  marginBottom: '4px',
};

export const CHART_TOOLTIP_CURSOR = {
  fill: CHART_COLORS.surfaceMuted,
  fillOpacity: 0.35,
} as const;
