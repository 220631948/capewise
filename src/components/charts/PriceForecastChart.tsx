/**
 * ============================================================
 * FILE: src/components/charts/PriceForecastChart.tsx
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
 * FILE: src/components/charts/PriceForecastChart.tsx
 * PURPOSE:
 *   Renders a recharts area chart projecting a property's value over
 *   ~4 historical and 5 projected years, driven by a current value and
 *   an annual growth rate.
 *
 * RESPONSIBILITIES:
 *   - Generate historical/projected forecast data series from currentValue and growthRate.
 *   - Render a styled AreaChart with ZAR-formatted tooltip.
 *   - Guard against SSR mismatch with an isMounted check (skeleton fallback).
 *
 * ARCHITECTURE ROLE:
 *   Reusable presentational chart component used in property detail/forecast panels.
 *
 * KEY ELEMENTS:
 *   - PriceForecastChart (exported React.FC).
 *   - ForecastPoint interface (year, value, type: historical|projected).
 *
 * DEPENDENCIES:
 *   - recharts (AreaChart, Area, axes, Tooltip, ResponsiveContainer).
 *
 * DATA FLOW:
 *   Input:
 *     currentValue: number; growthRate?: number (default 0.045).
 *   Output:
 *     Rendered SVG chart; no external side effects.
 *
 * CHANGE NOTES:
 *   - Historical years grow at a fixed 3.5% rate; projected at the given growthRate.
 *   - ZAR currency formatting via Intl.NumberFormat('en-ZA').
 *
 * AI AGENT NOTES:
 *   - Contains no data fetching; all inputs are props.
 * ============================================================
 */
import { useState, useEffect } from 'react';
import React from 'react';
import { 
  AreaChart, 
  Area, 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer 
} from 'recharts';

interface ForecastPoint {
  year: string;
  value: number;
  type: 'historical' | 'projected';
}

interface PriceForecastChartProps {
  currentValue: number;
  growthRate?: number; // annual %
  className?: string;
}

export const PriceForecastChart: React.FC<PriceForecastChartProps> = ({ currentValue, growthRate = 0.045, className = '' }) => {
  const [isMounted, setIsMounted] = useState(false);
  useEffect(() => setIsMounted(true), []);
  if (!isMounted) return <div className={`h-32 w-full animate-pulse bg-surface-100 rounded-md ${className}`}></div>;

  // Generate 5 years historical and 5 years projected
  const data: ForecastPoint[] = [];
  const currentYear = new Date().getFullYear();

  for (let i = -4; i <= 5; i++) {
    const year = currentYear + i;
    const multiplier = Math.pow(1 + (i < 0 ? 0.035 : growthRate), i);
    data.push({
      year: year.toString(),
      value: Math.round(currentValue * multiplier),
      type: i <= 0 ? 'historical' : 'projected'
    });
  }

  const formatCurrency = (value: number) => 
    new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR', maximumFractionDigits: 0 }).format(value);

  return (
    <div className={`h-48 w-full min-h-[192px] min-w-0 relative select-none ${className}`} style={{ width: '100%', height: '192px', minHeight: '192px' }}>
      <ResponsiveContainer width="100%" height="100%" minHeight={1} minWidth={1}>
        <AreaChart data={data} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="colorValue" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#4f46e5" stopOpacity={0.1}/>
              <stop offset="95%" stopColor="#4f46e5" stopOpacity={0}/>
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
          <XAxis 
            dataKey="year" 
            axisLine={false} 
            tickLine={false} 
            tick={{ fontSize: 10, fill: '#94a3b8' }}
          />
          <YAxis 
            hide 
          />
          <Tooltip 
            content={({ active, payload }) => {
              if (active && payload && payload.length) {
                const item = payload[0].payload as ForecastPoint;
                return (
                  <div className="bg-surface-50 border border-surface-200 p-2 shadow-xl rounded-lg text-[10px]">
                    <p className="font-bold text-surface-900 mb-1">{item.year} {item.type === 'projected' ? '(Est.)' : ''}</p>
                    <p className="text-primary-600 font-mono font-bold leading-none">{formatCurrency(item.value)}</p>
                  </div>
                );
              }
              return null;
            }}
          />
          <Area 
            type="monotone" 
            dataKey="value" 
            stroke="#4f46e5" 
            strokeWidth={2}
            fillOpacity={1} 
            fill="url(#colorValue)" 
            isAnimationActive={true}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
};
