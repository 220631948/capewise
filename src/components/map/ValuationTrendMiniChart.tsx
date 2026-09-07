/**
 * ============================================================
 * FILE: src/components/map/ValuationTrendMiniChart.tsx
 * PURPOSE:
 *   Lightweight, isolated valuation trend area chart rendered inside
 *   FeaturePopup. Separating this chart ensures recharts and d3 are
 *   never loaded on the critical /app/map startup path.
 *
 * RESPONSIBILITIES:
 *   - Render AreaChart with smooth gradient fill and custom tooltip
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
 *   - 2026-09-07 perf: Extracted from FeaturePopup.tsx to decouple recharts/d3
 *     from initial map bundle and parcel click interactions.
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
  return (
    <ResponsiveContainer width="100%" height="100%" minWidth={100} minHeight={50} initialDimension={{ width: 280, height: 80 }}>
      <AreaChart data={trendData} margin={{ top: 2, right: 3, left: 3, bottom: 2 }}>
        <defs>
          <linearGradient id="popupTrendGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#10b981" stopOpacity={0.3} />
            <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
          </linearGradient>
        </defs>
        <XAxis
          dataKey="year"
          axisLine={false}
          tickLine={false}
          tick={{ fontSize: 9, fill: '#64748b', fontWeight: 500 }}
        />
        <YAxis hide={true} domain={[domainMin, domainMax]} />
        <ChartTooltip
          content={({ active, payload }) => {
            if (active && payload && payload.length) {
              const p = payload[0].payload;
              return (
                <div className="bg-surface-900 border border-surface-700 p-1 px-1.5 shadow-md rounded text-[9px] font-mono leading-none text-white">
                  <p className="font-bold text-surface-300 mb-0.5">{p.year}</p>
                  <p className="text-emerald-400 font-bold">{formatCurrency(p.value)}</p>
                </div>
              );
            }
            return null;
          }}
        />
        <Area
          type="monotone"
          dataKey="value"
          stroke="#10b981"
          strokeWidth={1.5}
          fillOpacity={1}
          fill="url(#popupTrendGrad)"
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
};

export default ValuationTrendMiniChart;
