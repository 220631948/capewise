/**
 * ============================================================
 * FILE: src/components/charts/ThemedChartPrimitives.tsx
 * PURPOSE:
 *   Shared themed Recharts frame and tooltip primitives backed by
 *   semantic CSS custom properties (--chart-*) from src/lib/chartTheme.ts
 *   and src/index.css so all municipal services charts maintain WCAG 2.2
 *   Level AA contrast (>= 4.5:1) across light and dark modes.
 *
 * RESPONSIBILITIES:
 *   - Provide ThemedChartFrame wrapping <ResponsiveContainer> inside
 *     <AccessibleChartContainer> (WCAG 2.2 SC 1.1.1 & accessibility guard)
 *   - Provide ThemedChartTooltip consuming --chart-tooltip-bg,
 *     --chart-tooltip-border, and --chart-tooltip-fg
 *   - Export THEMED_TOOLTIP_PROPS for declarative Recharts <Tooltip> usage
 *
 * ARCHITECTURE ROLE:
 *   Shared chart presentation layer under src/components/charts/ consumed
 *   by lazy-loaded municipal services routes (ArrearsPrepaidPage,
 *   ServicesValuationsPage, BillingExplorerPage).
 *
 * KEY ELEMENTS:
 *   - ThemedChartFrame (AccessibleChartContainer + ResponsiveContainer)
 *   - ThemedChartTooltip (high-contrast custom tooltip surface)
 *   - THEMED_TOOLTIP_PROPS (declarative Recharts Tooltip style props)
 *
 * DEPENDENCIES:
 *   - react, recharts (ResponsiveContainer)
 *   - @/components/ui/AccessibleChartContainer
 *   - @/lib/chartTheme
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:  Chart accessibility metadata, Recharts child element, tooltip
 *           title/rows
 *   Output: Accessible themed chart wrapper and WCAG-compliant tooltips
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial extraction to eliminate ad-hoc chart tooltip
 *     styling and enforce semantic --chart-* token adoption across
 *     municipal services routes.
 *
 * AI AGENT NOTES:
 *   - Always keep <ResponsiveContainer> nested directly inside
 *     <AccessibleChartContainer> so chartAccessibilityDiscipline.test.ts
 *     continues to pass.
 *   - Never use surface-fg/secondary text classes inside ThemedChartTooltip;
 *     always inherit --chart-tooltip-fg so contrast stays >= 4.5:1 on
 *     --chart-tooltip-bg in both light and dark modes.
 * ============================================================
 */

import * as React from 'react';
import { ResponsiveContainer } from 'recharts';
import {
  AccessibleChartContainer,
  type AccessibleChartTableData,
} from '@/components/ui/AccessibleChartContainer';
import {
  CHART_COLORS,
  CHART_TOOLTIP_CONTENT_STYLE,
  CHART_TOOLTIP_CURSOR,
  CHART_TOOLTIP_ITEM_STYLE,
  CHART_TOOLTIP_LABEL_STYLE,
} from '@/lib/chartTheme';
import { cn } from '@/lib/utils';

export interface ThemedChartFrameProps {
  /** Accessible name describing the chart (WCAG 2.2 SC 1.1.1). */
  label: string;
  /** Optional concise summary appended to the aria-label. */
  summary?: string;
  /** Optional structured data rendered as a sibling sr-only semantic table. */
  tableData?: AccessibleChartTableData;
  /** Height/width classes applied to the AccessibleChartContainer (default: 'h-64 w-full'). */
  className?: string;
  /** Minimum width passed to ResponsiveContainer (default: 1). */
  minWidth?: number;
  /** Minimum height passed to ResponsiveContainer (default: 1). */
  minHeight?: number;
  /** Optional initial dimensions for SSR/JSDOM stability. */
  initialDimension?: { width: number; height: number };
  /** Recharts chart element (BarChart, LineChart, AreaChart, etc.). */
  children: React.ReactElement;
}

export const ThemedChartFrame: React.FC<ThemedChartFrameProps> = ({
  label,
  summary,
  tableData,
  className = 'h-64 w-full',
  minWidth = 1,
  minHeight = 1,
  initialDimension,
  children,
}) => (
  <AccessibleChartContainer
    label={label}
    summary={summary}
    tableData={tableData}
    className={className}
  >
    <div className="h-full w-full">
      <ResponsiveContainer
        width="100%"
        height="100%"
        minWidth={minWidth}
        minHeight={minHeight}
        initialDimension={initialDimension}
      >
        {children}
      </ResponsiveContainer>
    </div>
  </AccessibleChartContainer>
);

export interface ThemedChartTooltipRow {
  label?: string;
  value: React.ReactNode;
  color?: string;
}

export interface ThemedChartTooltipProps {
  title?: React.ReactNode;
  rows?: readonly ThemedChartTooltipRow[];
  children?: React.ReactNode;
  className?: string;
}

export const ThemedChartTooltip: React.FC<ThemedChartTooltipProps> = ({
  title,
  rows,
  children,
  className,
}) => (
  <div
    className={cn(
      'rounded-lg px-3 py-2 shadow-elevation-2 text-xs leading-snug',
      className,
    )}
    style={{
      ...CHART_TOOLTIP_CONTENT_STYLE,
      fontSize: '12px',
      minWidth: '140px',
    }}
  >
    {title != null && (
      <p
        className="font-semibold mb-1 break-words"
        style={{ color: CHART_COLORS.tooltipFg }}
      >
        {title}
      </p>
    )}
    {rows && rows.length > 0 && (
      <div className="space-y-1">
        {rows.map((row, idx) => (
          <div
            key={row.label ? `${row.label}-${idx}` : idx}
            className="flex items-center justify-between gap-3"
          >
            {row.label != null && (
              <span
                className="inline-flex items-center gap-1.5 opacity-90"
                style={{ color: CHART_COLORS.tooltipFg }}
              >
                {row.color && (
                  <span
                    className="inline-block h-2 w-2 rounded-full shrink-0"
                    style={{ backgroundColor: row.color }}
                    aria-hidden="true"
                  />
                )}
                <span>{row.label}</span>
              </span>
            )}
            <span
              className="font-mono font-semibold tabular-nums"
              style={{ color: CHART_COLORS.tooltipFg }}
            >
              {row.value}
            </span>
          </div>
        ))}
      </div>
    )}
    {children}
  </div>
);

export const THEMED_TOOLTIP_PROPS = {
  contentStyle: {
    ...CHART_TOOLTIP_CONTENT_STYLE,
    fontSize: '12px',
  },
  itemStyle: CHART_TOOLTIP_ITEM_STYLE,
  labelStyle: CHART_TOOLTIP_LABEL_STYLE,
  cursor: CHART_TOOLTIP_CURSOR,
} as const;
