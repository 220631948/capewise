/**
 * ============================================================
 * FILE: src/components/charts/ValuationTrendChart.tsx
 * PURPOSE:
 *   Renders a valuation trend area chart from an array of ValuationTrend
 *   points, with average/median summary stats. Falls back to a sample
 *   Cape Town valuation series when fewer than 2 data points are provided.
 *
 * RESPONSIBILITIES:
 *   - Plot valuation values over time as a styled AreaChart.
 *   - Compute and display average and median from valid numeric values.
 *   - Show sample placeholder data when input is missing or too sparse.
 *
 * ARCHITECTURE ROLE:
 *   Reusable chart component for property history/valuation views.
 *
 * KEY ELEMENTS:
 *   - ValuationTrendChart (exported React.FC) and ValuationTrendChartProps.
 *   - Compact ZAR formatting via formatZarCompact from @/utils/formatters.
 *
 * DEPENDENCIES:
 *   - recharts; @/lib/utils (cn); types from ../../types/history (ValuationTrend).
 *
 * DATA FLOW:
 *   Input:
 *     data: ValuationTrend[]; className?: string.
 *   Output:
 *     Rendered chart + stats; no external side effects.
 *
 * CHANGE NOTES:
 *   - Stats computed via useMemo over valid numeric values.
 *   - isMounted guard provides a pulse skeleton before hydration.
 *   - Explicit height container prevents Recharts negative dimension errors.
 *   - Stabilized chartData memoization (serialized dependency) and disabled Area animation to eliminate Recharts update-depth loop (#185).
 *   - Added initialDimension on ResponsiveContainer, explicit ticks on XAxis, renamed gradient ID, and removed hidden YAxis to prevent RenderedTicksReporter loop.
 *
 * AI AGENT NOTES:
 *   - Placeholder data points are labeled GV/Est and are local-only defaults.
 * ============================================================
 */
import { useState, useEffect } from 'react';
import React, { useMemo } from 'react';
import { AreaChart, Area, XAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { cn } from '../../lib/utils';
import { ValuationTrend } from '../../types/history';
import { AccessibleChartContainer } from '@/components/ui/AccessibleChartContainer';
import { formatZarCompact } from '@/utils/formatters';

const TREND_COMPACT_OPTIONS = {
  millionDecimals: 1,
  trimTrailingZeros: false,
  millionSuffix: 'm',
  smallValueFormat: 'plain',
} as const;

export interface ValuationTrendChartProps {
  data: ValuationTrend[];
  className?: string;
}

const DEFAULT_VALUATION_TRENDS: ValuationTrend[] = [
  { year: '2015', value: 1200000, source: 'GV' },
  { year: '2018', value: 1650000, source: 'GV' },
  { year: '2022', value: 2100000, source: 'GV' },
  { year: '2024', value: 2450000, source: 'Est' },
];

export const ValuationTrendChart: React.FC<ValuationTrendChartProps> = ({ data, className }) => {
  const [isMounted, setIsMounted] = useState(false);
  useEffect(() => setIsMounted(true), []);

  const serializedData = useMemo(() => JSON.stringify(data || []), [data]);

  const chartData = useMemo(() => {
    const parsed: ValuationTrend[] = JSON.parse(serializedData);
    return parsed.length < 2 ? DEFAULT_VALUATION_TRENDS : parsed;
  }, [serializedData]);

  // Calculate stats
  const stats = useMemo(() => {
    const validValues = chartData
      .map((d) => d.value)
      .filter((v) => typeof v === 'number' && !isNaN(v));
    if (validValues.length === 0) return { avg: 0, median: 0 };

    const sum = validValues.reduce((a, b) => a + b, 0);
    const avg = sum / validValues.length;
    const sorted = validValues.slice().sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];

    return { avg, median };
  }, [chartData]);

  if (!isMounted)
    return <div className="h-32 w-full animate-pulse bg-surface-100 rounded-md"></div>;

  return (
    <div className={cn('w-full flex flex-col', className)}>
      <AccessibleChartContainer
        label="Property valuation trend area chart"
        summary={`Average ${formatZarCompact(stats.avg, TREND_COMPACT_OPTIONS)}, median ${formatZarCompact(stats.median, TREND_COMPACT_OPTIONS)} across ${chartData.length} valuation periods.`}
        tableData={{
          caption: 'Property valuation trend history',
          headers: ['Year', 'Valuation', 'Source'],
          rows: chartData.map((point) => [
            point.year,
            formatZarCompact(point.value, TREND_COMPACT_OPTIONS),
            point.source ?? 'Recorded',
          ]),
        }}
        className="h-[220px] min-h-[220px] w-full"
      >
        <ResponsiveContainer
          width="100%"
          height="100%"
          minHeight={1}
          minWidth={1}
          initialDimension={{ width: 320, height: 220 }}
        >
          <AreaChart data={chartData} margin={{ top: 5, right: 0, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id="valuationTrendGradient" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#0e98d9" stopOpacity={0.3} />
                <stop offset="95%" stopColor="#0e98d9" stopOpacity={0} />
              </linearGradient>
            </defs>
            <XAxis
              dataKey="year"
              ticks={chartData.map((d) => d.year)}
              axisLine={false}
              tickLine={false}
              tick={{ fontSize: 10, fill: '#94a3b8' }}
              dy={5}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: 'var(--surface-900)',
                border: '1px solid var(--surface-800)',
                borderRadius: '8px',
                color: 'var(--surface-50)',
                fontSize: '12px',
              }}
              itemStyle={{ color: '#38bdf8' }}
              formatter={(value: number) => [
                formatZarCompact(value, TREND_COMPACT_OPTIONS),
                'Valuation',
              ]}
              labelStyle={{ color: '#94a3b8', marginBottom: '4px' }}
            />
            <Area
              type="monotone"
              dataKey="value"
              stroke="#0e98d9"
              strokeWidth={2}
              fillOpacity={1}
              fill="url(#valuationTrendGradient)"
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </AccessibleChartContainer>
      <div className="flex items-center gap-4 text-[10px] text-surface-500 mt-2 px-1">
        <span>Avg: {formatZarCompact(stats.avg, TREND_COMPACT_OPTIONS)}</span>
        <span>Median: {formatZarCompact(stats.median, TREND_COMPACT_OPTIONS)}</span>
      </div>
    </div>
  );
};
