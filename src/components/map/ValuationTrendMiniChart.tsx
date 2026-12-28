/**
 * ============================================================
 * FILE: src/components/map/ValuationTrendMiniChart.tsx
 * PURPOSE:
 *   Lightweight, isolated valuation trend area chart rendered inside
 *   FeaturePopup. Separating this chart ensures recharts and d3 are
 *   never loaded on the critical /app/map startup path.
 *
 * RESPONSIBILITIES:
 *   - Render AreaChart with a flat low-opacity fill, one accent stroke, and a custom tooltip
 *   - Display AVM 10-year valuation progression
 *
 * ARCHITECTURE ROLE:
 *   Feature-gated presentation component loaded dynamically inside
 *   FeaturePopup upon parcel inspection.
 *
 * KEY ELEMENTS:
 *   - ValuationTrendMiniChart (default export for React.lazy)
 *   - ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip
 *
 * DEPENDENCIES:
 *   - react, recharts
 *
 * DATA FLOW:
 *   Input:
 *     trendData ({ year: string; value: number }[]), domainMin, domainMax, formatCurrency
 *   Output:
 *     Rendered SVG valuation trend line
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Updated accessible chart label/summary to clearly identify the
 *     derived 6-year trajectory as illustrative.
 *   - 2026-09-07 perf: Extracted from FeaturePopup.tsx to decouple recharts/d3
 *     from initial map bundle and parcel click interactions.
 *   - 2026-11-29 (unslop pass 8): L9 removed the emerald linearGradient area fill
 *     and its raw #10b981 stops — the area is now a flat fill at 12% opacity with a
 *     single 1.5px state-success stroke; L18 raised the axis tick (9px) and the
 *     tooltip (9px) to 11px; tooltip text and the tick fill moved from raw hex /
 *     text-white / emerald-400 onto var(--color-surface-500), text-surface-50 and
 *     state-success so the chart flips with the theme.
 *
 * AI AGENT NOTES:
 *   - Maintain isAnimationActive={false} to avoid layout thrashing
 * ============================================================
 */

import React from 'react';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip as ChartTooltip,
  ResponsiveContainer,
} from 'recharts';
import { AccessibleChartContainer } from '@/components/ui/AccessibleChartContainer';

interface ValuationTrendMiniChartProps {
  trendData: Array<{ year: string; value: number }>;
  domainMin: number;
  domainMax: number;
  formatCurrency: (val: number) => string;
}

export const ValuationTrendMiniChart: React.FC<ValuationTrendMiniChartProps> = ({
  trendData,
  domainMin,
  domainMax,
  formatCurrency,
}) => {
  const firstPoint = trendData[0];
  const lastPoint = trendData[trendData.length - 1];
  const chartSummary = firstPoint && lastPoint
    ? `Illustrative valuation trajectory from ${firstPoint.year} (${formatCurrency(firstPoint.value)}) to ${lastPoint.year} (${formatCurrency(lastPoint.value)}).`
    : undefined;

  return (
    <AccessibleChartContainer
      label="Illustrative 6-year valuation trajectory chart"
      summary={chartSummary}
      tableData={{
        caption: 'Illustrative valuation trajectory by year',
        headers: ['Year', 'Illustrative Value'],
        rows: trendData.map((point) => [point.year, formatCurrency(point.value)]),
      }}
    >
      <ResponsiveContainer width="100%" height="100%" minWidth={100} minHeight={50} initialDimension={{ width: 280, height: 80 }}>
        <AreaChart data={trendData} margin={{ top: 2, right: 3, left: 3, bottom: 2 }}>
          <XAxis
            dataKey="year"
            axisLine={false}
            tickLine={false}
            tick={{ fontSize: 11, fill: 'var(--color-surface-500)', fontWeight: 500 }}
          />
          <YAxis hide={true} domain={[domainMin, domainMax]} />
          <ChartTooltip
            content={({ active, payload }) => {
              if (active && payload && payload.length) {
                const p = payload[0].payload;
                return (
                  <div className="bg-surface-900 border border-surface-700 p-1 px-1.5 shadow-elevation-2 rounded text-[11px] font-mono leading-none text-surface-50">
                    <p className="font-bold text-surface-300 mb-0.5">{p.year}</p>
                    <p className="text-state-success font-bold">{formatCurrency(p.value)}</p>
                  </div>
                );
              }
              return null;
            }}
          />
          <Area
            type="monotone"
            dataKey="value"
            stroke="var(--color-state-success)"
            strokeWidth={1.5}
            fillOpacity={0.12}
            fill="var(--color-state-success)"
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </AccessibleChartContainer>
  );
};

export default ValuationTrendMiniChart;
