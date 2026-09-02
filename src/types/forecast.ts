/**
 * ============================================================
 * FILE: src/types/forecast.ts
 * PURPOSE:
 *   Defines contracts for property price forecasting — the trend
 *   direction, historical vs projected series, and multi-horizon
 *   forecast values used by the forecast UI.
 *
 * RESPONSIBILITIES:
 *   - Shape trend classification, per-year data points, and the result.
 *
 * ARCHITECTURE ROLE:
 *   Produced by src/services/forecastService.ts, loaded via
 *   src/hooks/usePriceForecast.ts, and rendered by
 *   src/components/forecast/ForecastPanel.tsx and PriceForecastChart.tsx.
 *
 * KEY ELEMENTS:
 *   - TrendDirection ('Increasing' | 'Stable' | 'Decreasing' |
 *     'Highly Volatile')
 *   - ForecastDataPoint (year, value, isHistorical)
 *   - PriceForecastResult (1y/3y/5y values, confidence, trend, series,
 *     method, evaluatedAt, growthRate)
 *
 * DEPENDENCIES:
 *   - none (self-contained)
 *
 * DATA FLOW:
 *   Input:
 *     forecastService fills the result from historical price series.
 *   Output:
 *     PriceForecastChart renders historicalData + forecastData series;
 *     panels display confidence, method, and trend.
 *
 * CHANGE NOTES:
 *   - Adding a horizon (e.g. forecastValue10Year) changes the result contract
 *     and breaks existing consumers until they are updated.
 *   - isHistorical distinguishes actual data from projected points.
 *
 * AI AGENT NOTES:
 *   - Keep evaluatedAt as ISO strings; do not embed currency formatting here.
 *   - Do not duplicate forecast types in the chart component.
 * ============================================================
 */
export type TrendDirection = 'Increasing' | 'Stable' | 'Decreasing' | 'Highly Volatile';

export interface ForecastDataPoint {
  year: number;
  value: number;
  isHistorical: boolean;
}

export interface PriceForecastResult {
  forecastValue1Year: number;
  forecastValue3Year: number;
  forecastValue5Year: number;
  forecastConfidence: number; // 0-100
  trendDirection: TrendDirection;
  historicalData: ForecastDataPoint[];
  forecastData: ForecastDataPoint[];
  method: string;
  evaluatedAt: string;
  growthRate: number;
}
