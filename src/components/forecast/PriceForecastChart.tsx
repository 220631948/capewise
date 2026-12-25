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
 *   - Compact and tooltip ZAR formatting via @/utils/formatters (R1.2m / R850k).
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
 *   - Stabilized uniqueData memoization and disabled Line animations to eliminate Recharts update-depth loop (#185).
 *   - Added isMounted hydration guard and initialDimension on ResponsiveContainer.
 *
 * AI AGENT NOTES:
 *   - Distinct from src/components/charts/PriceForecastChart (different props/series).
 * ============================================================
 */
import React, { useState, useEffect, useMemo } from 'react';
import { PriceForecastResult } from '../../types/forecast';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
} from 'recharts';
import { AccessibleChartContainer } from '@/components/ui/AccessibleChartContainer';
import { formatZar, formatZarCompact } from '@/utils/formatters';

const FORECAST_AXIS_COMPACT_OPTIONS = {
  millionDecimals: 1,
  trimTrailingZeros: false,
  millionSuffix: 'm',
  spaceAfterSymbol: false,
  smallValueFormat: 'plain',
} as const;

interface Props {
  forecast: PriceForecastResult;
  className?: string;
}

export const PriceForecastChart: React.FC<Props> = ({ forecast, className = '' }) => {
  const [isMounted, setIsMounted] = useState(false);
  useEffect(() => setIsMounted(true), []);

  const currentYear = new Date().getFullYear();

  const serializedData = useMemo(
    () =>
      JSON.stringify({
        h: forecast?.historicalData || [],
        f: forecast?.forecastData || [],
      }),
    [forecast?.historicalData, forecast?.forecastData]
  );

  const uniqueData = useMemo(() => {
    const parsed: { h: { year: number; value: number }[]; f: { year: number; value: number }[] } =
      JSON.parse(serializedData);
    if (!parsed.h.length) return [];

    const chartData = parsed.h
      .map((d) => ({ year: d.year, Historical: d.value, Forecast: null as number | null }))
      .concat([
        {
          year: currentYear,
          Historical: parsed.h.find((h) => h.year === currentYear)?.value || null,
          Forecast: parsed.h.find((h) => h.year === currentYear)?.value || null,
        },
      ])
      .concat(
        parsed.f.map((d) => ({
          year: d.year,
          Historical: null as number | null,
          Forecast: d.value,
        }))
      )
      .filter((d) => d.Historical !== null || d.Forecast !== null)
      .sort((a, b) => a.year - b.year);

    // Remove duplicates in same year (keep logic simple for chart)
    return Array.from(new Map(chartData.map((item) => [item.year, item])).values());
  }, [serializedData, currentYear]);

  if (!isMounted)
    return (
      <div className={`h-32 w-full animate-pulse bg-surface-100 rounded-md ${className}`}></div>
    );

  const firstYear = uniqueData[0]?.year;
  const lastYear = uniqueData[uniqueData.length - 1]?.year;
  const chartSummary =
    firstYear && lastYear
      ? `Historical and projected valuations from ${firstYear} to ${lastYear}.`
      : undefined;

  return (
    <AccessibleChartContainer
      label="Historical and projected property price forecast line chart"
      summary={chartSummary}
      tableData={{
        caption: 'Historical and forecast property valuations by year',
        headers: ['Year', 'Historical Valuation', 'Forecast Valuation'],
        rows: uniqueData.map((row) => [
          row.year,
          row.Historical !== null
            ? formatZarCompact(row.Historical, FORECAST_AXIS_COMPACT_OPTIONS)
            : '—',
          row.Forecast !== null
            ? formatZarCompact(row.Forecast, FORECAST_AXIS_COMPACT_OPTIONS)
            : '—',
        ]),
      }}
      className={`${className} h-full w-full min-h-[192px] min-w-0 relative select-none`}
      style={{ width: '100%', height: '100%', minHeight: '192px' }}
    >
      <ResponsiveContainer
        width="100%"
        height="100%"
        minHeight={1}
        minWidth={1}
        initialDimension={{ width: 320, height: 128 }}
      >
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
            tickFormatter={(val) => formatZarCompact(val, FORECAST_AXIS_COMPACT_OPTIONS)}
            tick={{ fontSize: 10, fill: '#64748b' }}
            axisLine={false}
            tickLine={false}
            width={45}
          />
          <Tooltip
            formatter={(value: number) => formatZar(value)}
            labelFormatter={(label) => `Year: ${label}`}
            contentStyle={{ fontSize: '11px', borderRadius: '4px', border: '1px solid #e2e8f0' }}
          />
          <ReferenceLine
            x={currentYear}
            stroke="#94a3b8"
            strokeDasharray="3 3"
            label={{ position: 'top', value: 'Now', fill: '#94a3b8', fontSize: 10 }}
          />
          <Line
            type="monotone"
            dataKey="Historical"
            stroke="#0ea5e9"
            strokeWidth={2}
            dot={{ r: 3, fill: '#0ea5e9' }}
            activeDot={{ r: 5 }}
            isAnimationActive={false}
          />
          <Line
            type="monotone"
            dataKey="Forecast"
            stroke="#10b981"
            strokeWidth={2}
            strokeDasharray="5 5"
            dot={{ r: 3, fill: '#10b981' }}
            activeDot={{ r: 5 }}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </AccessibleChartContainer>
  );
};
