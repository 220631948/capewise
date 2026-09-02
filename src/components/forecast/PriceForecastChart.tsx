/**
 * ============================================================
 * FILE: src/components/forecast/PriceForecastChart.tsx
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
 * FILE: src/components/forecast/PriceForecastChart.tsx
 * PURPOSE:
 *   Renders a dual-series line chart combining historical valuation data
 *   with projected forecast data, separated by a "Now" reference line.
 *
 * RESPONSIBILITIES:
 *   - Merge historicalData and forecastData into a single yearly series.
 *   - Deduplicate same-year entries and sort chronologically.
 *   - Render Historical (solid) and Forecast (dashed) lines with ZAR tooltips.
 *
 * ARCHITECTURE ROLE:
 *   Chart component embedded within ForecastPanel for property forecast views.
 *
 * KEY ELEMENTS:
 *   - PriceForecastChart (exported React.FC) accepting forecast: PriceForecastResult.
 *   - chartData/uniqueData transformation logic.
 *   - formatCurrency compact ZAR helper (R1.2m / R850k).
 *
 * DEPENDENCIES:
 *   - ../../types/forecast (PriceForecastResult).
 *   - recharts (LineChart, Line, ReferenceLine, axes, Tooltip).
 *
 * DATA FLOW:
 *   Input:
 *     forecast result object with historicalData and forecastData arrays.
 *   Output:
 *     Rendered line chart.
 *
 * CHANGE NOTES:
 *   - Uses currentYear as the reference line position.
 *   - Filters out entries where both series are null.
 *
 * AI AGENT NOTES:
 *   - Distinct from src/components/charts/PriceForecastChart (different props/series).
 * ============================================================
 */
import React from 'react';
import { PriceForecastResult } from '../../types/forecast';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine } from 'recharts';

interface Props {
  forecast: PriceForecastResult;
  className?: string;
}

export const PriceForecastChart: React.FC<Props> = ({ forecast, className }) => {
  const currentYear = new Date().getFullYear();
  
  const chartData = forecast.historicalData.map(d => ({ year: d.year, Historical: d.value, Forecast: null }))
    .concat([
      { year: currentYear, Historical: forecast.historicalData.find(h => h.year === currentYear)?.value || null, Forecast: forecast.historicalData.find(h => h.year === currentYear)?.value || null }
    ])
    .concat(forecast.forecastData.map(d => ({ year: d.year, Historical: null, Forecast: d.value })))
    .filter(d => d.Historical !== null || d.Forecast !== null)
    .sort((a, b) => a.year - b.year);

  // Remove duplicates in same year (keep logic simple for chart)
  const uniqueData = Array.from(new Map(chartData.map(item => [item.year, item])).values());

  const formatCurrency = (val: number) => {
    if (val >= 1000000) return `R${(val / 1000000).toFixed(1)}m`;
    if (val >= 1000) return `R${(val / 1000).toFixed(0)}k`;
    return `R${val}`;
  };

  return (
    <div className={`${className} h-full w-full min-h-[192px] min-w-0 relative select-none`} style={{ width: '100%', height: '100%', minHeight: '192px' }}>
      <ResponsiveContainer width="100%" height="100%" minHeight={1} minWidth={1}>
        <LineChart data={uniqueData} margin={{ top: 10, right: 10, left: 10, bottom: 5 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
          <XAxis 
            dataKey="year" 
            tick={{ fontSize: 10, fill: '#64748b' }} 
            axisLine={false} 
            tickLine={false}
            type="number"
            domain={['dataMin', 'dataMax']}
            tickFormatter={(tick) => `${tick}`}
          />
          <YAxis 
            tickFormatter={formatCurrency} 
            tick={{ fontSize: 10, fill: '#64748b' }} 
            axisLine={false} 
            tickLine={false} 
            width={45}
          />
          <Tooltip 
            formatter={(value: number) => new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR', maximumFractionDigits: 0 }).format(value)}
            labelFormatter={(label) => `Year: ${label}`}
            contentStyle={{ fontSize: '11px', borderRadius: '4px', border: '1px solid #e2e8f0' }}
          />
          <ReferenceLine x={currentYear} stroke="#94a3b8" strokeDasharray="3 3" label={{ position: 'top', value: 'Now', fill: '#94a3b8', fontSize: 10 }} />
          <Line type="monotone" dataKey="Historical" stroke="#0ea5e9" strokeWidth={2} dot={{ r: 3, fill: '#0ea5e9' }} activeDot={{ r: 5 }} />
          <Line type="monotone" dataKey="Forecast" stroke="#10b981" strokeWidth={2} strokeDasharray="5 5" dot={{ r: 3, fill: '#10b981' }} activeDot={{ r: 5 }} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
};
