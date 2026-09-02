/**
 * ============================================================
 * FILE: src/components/charts/ValuationTrendChart.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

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
 *   - formatCurrency helper (compact R 1.2m / R 850k formatting).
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
 *
 * AI AGENT NOTES:
 *   - Placeholder data points are labeled GV/Est and are local-only defaults.
 * ============================================================
 */
import { useState, useEffect } from 'react';
import React, { useMemo } from 'react';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { cn } from '../../lib/utils';
import { ValuationTrend } from '../../types/history';

export interface ValuationTrendChartProps {
  data: ValuationTrend[];
  className?: string;
}

export const ValuationTrendChart: React.FC<ValuationTrendChartProps> = ({ data, className }) => {
  const [isMounted, setIsMounted] = useState(false);
  useEffect(() => setIsMounted(true), []);

  const chartData = (!data || data.length < 2) ? [
    { year: '2015', value: 1200000, source: 'GV' },
    { year: '2018', value: 1650000, source: 'GV' },
    { year: '2022', value: 2100000, source: 'GV' },
    { year: '2024', value: 2450000, source: 'Est' },
  ] : data;

  // Calculate stats
  const stats = useMemo(() => {
    const validValues = chartData.map(d => d.value).filter(v => typeof v === 'number' && !isNaN(v));
    if (validValues.length === 0) return { avg: 0, median: 0 };
    
    const sum = validValues.reduce((a, b) => a + b, 0);
    const avg = sum / validValues.length;
    const sorted = validValues.slice().sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    
    return { avg, median };
  }, [data]);

  const formatCurrency = (value: number) => {
    if (value >= 1000000) {
      return `R ${(value / 1000000).toFixed(1)}m`;
    }
    if (value >= 1000) {
      return `R ${(value / 1000).toFixed(0)}k`;
    }
    return `R ${value}`;
  };

  if (!isMounted) return <div className="h-32 w-full animate-pulse bg-surface-100 rounded-md"></div>;

  return (
    <div className={cn("w-full flex flex-col", className)}>
      <div className="min-h-[220px] w-full">
        <ResponsiveContainer width="100%" height="100%" minHeight={1} minWidth={1}>
          <AreaChart data={chartData} margin={{ top: 5, right: 0, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id="colorValue" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#0e98d9" stopOpacity={0.3}/>
                <stop offset="95%" stopColor="#0e98d9" stopOpacity={0}/>
              </linearGradient>
            </defs>
            <XAxis 
              dataKey="year" 
              axisLine={false} 
              tickLine={false} 
              tick={{ fontSize: 10, fill: '#94a3b8' }} 
              dy={5}
            />
            <YAxis 
              hide 
              domain={['dataMin - 100000', 'dataMax + 100000']} 
            />
            <Tooltip
              contentStyle={{ backgroundColor: 'var(--surface-900)', border: '1px solid var(--surface-800)', borderRadius: '8px', color: 'var(--surface-50)', fontSize: '12px' }}
              itemStyle={{ color: '#38bdf8' }}
              formatter={(value: number) => [formatCurrency(value), 'Valuation']}
              labelStyle={{ color: '#94a3b8', marginBottom: '4px' }}
            />
            <Area 
              type="monotone" 
              dataKey="value" 
              stroke="#0e98d9" 
              strokeWidth={2}
              fillOpacity={1} 
              fill="url(#colorValue)" 
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      <div className="flex items-center gap-4 text-[10px] text-surface-500 mt-2 px-1">
        <span>Avg: {formatCurrency(stats.avg)}</span>
        <span>Median: {formatCurrency(stats.median)}</span>
      </div>
    </div>
  );
};
