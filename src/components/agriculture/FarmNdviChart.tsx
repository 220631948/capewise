/**
 * ============================================================
 * FILE: src/components/agriculture/FarmNdviChart.tsx
 * PURPOSE:
 *   Accessible 3-year multi-season Sentinel-2 NDVI crop vigor chart for
 *   the Western Cape Agricultural Workbench.
 *
 * RESPONSIBILITIES:
 *   - Render seasonal mean/min/max NDVI curve via Recharts
 *   - Display explicit fail-closed unavailable state when STAC or TiTiler
 *     telemetry is offline or unconfigured (never fabricating values)
 *   - Provide accessible figure label and tabular fallback for screen readers
 *
 * ARCHITECTURE ROLE:
 *   Presentational analytics component mounted inside AgriculturePage.
 *
 * KEY ELEMENTS:
 *   - FarmNdviChart
 *
 * DEPENDENCIES:
 *   - react, recharts, lucide-react
 *   - @/services/agriculture/types (FarmNdviSeriesResult)
 * ============================================================
 */

import React from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, Satellite } from 'lucide-react';
import { AccessibleChartContainer } from '@/components/ui/AccessibleChartContainer';
import type { FarmNdviSeriesResult } from '@/services/agriculture/types';

export interface FarmNdviChartProps {
  ndvi: FarmNdviSeriesResult;
  farmName: string;
}

export function FarmNdviChart({ ndvi, farmName }: FarmNdviChartProps) {
  const hasAnyValues = ndvi.points.some(
    (pt) => pt.dataAvailability === 'available' && pt.meanNdvi !== null,
  );

  const chartData = ndvi.points.map((pt) => ({
    season: pt.seasonLabel.replace(/\s*\(.+\)/, ''),
    fullSeason: pt.seasonLabel,
    meanNdvi: pt.meanNdvi,
    minNdvi: pt.minNdvi,
    maxNdvi: pt.maxNdvi,
    cloudCover: pt.cloudCoverPercent,
  }));

  return (
    <section
      aria-labelledby="agri-ndvi-heading"
      className="rounded-2xl border border-border-default bg-elevated p-5"
    >
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2
            id="agri-ndvi-heading"
            className="flex items-center gap-2 text-base font-semibold text-fg-primary"
          >
            <Satellite className="h-4 w-4 text-primary-600" aria-hidden="true" />
            3-Year Seasonal Sentinel-2 NDVI Crop Vigor
          </h2>
          <p className="mt-1 text-xs text-fg-secondary">
            {ndvi.provenance.attribution} • Collection: {ndvi.provenance.collection}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-full border border-border-default bg-muted px-3 py-1 font-mono text-fg-primary">
            Mean NDVI:{' '}
            {ndvi.averageNdvi !== null ? ndvi.averageNdvi.toFixed(3) : 'Unavailable'}
          </span>
          <span className="rounded-full border border-primary-300 bg-primary-50 px-3 py-1 font-medium capitalize text-primary-800">
            Trend: {ndvi.trend}
          </span>
        </div>
      </div>

      {!hasAnyValues ? (
        <div
          role="status"
          className="rounded-xl border border-state-warning/40 bg-state-warning/10 p-4 text-sm text-fg-primary"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-state-warning"
              aria-hidden="true"
            />
            <div>
              <p className="font-semibold text-fg-primary">
                Multi-Season Satellite NDVI Temporarily Unavailable
              </p>
              <p className="mt-1 text-xs text-fg-secondary">
                {ndvi.unavailableReason ??
                  'Live Sentinel-2 COG statistics are currently unavailable for this polygon. CapeWise keeps satellite metrics blank rather than substituting estimated values.'}
              </p>
            </div>
          </div>
        </div>
      ) : (
        <AccessibleChartContainer
          label={`Three-year seasonal Sentinel-2 NDVI crop vigor chart for ${farmName}`}
          summary={
            ndvi.averageNdvi !== null
              ? `Mean NDVI ${ndvi.averageNdvi.toFixed(3)}, trend ${ndvi.trend}.`
              : `Multi-season NDVI trend ${ndvi.trend}.`
          }
          className="h-64 w-full"
        >
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} margin={{ top: 10, right: 16, left: 0, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="currentColor" opacity={0.15} />
              <XAxis dataKey="season" tick={{ fontSize: 11 }} />
              <YAxis domain={[0, 1]} tick={{ fontSize: 11 }} />
              <Tooltip />
              <Area
                type="monotone"
                dataKey="meanNdvi"
                name="Mean NDVI"
                stroke="var(--color-primary-600)"
                fill="var(--color-primary-200)"
                fillOpacity={0.35}
                connectNulls
              />
            </AreaChart>
          </ResponsiveContainer>
        </AccessibleChartContainer>
      )}

      <div className="mt-4 overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <caption className="sr-only">
            Three-year seasonal Sentinel-2 NDVI readings for {farmName}
          </caption>
          <thead>
            <tr className="border-b border-border-default text-fg-secondary">
              <th scope="col" className="py-2 pr-3 font-semibold">
                Season
              </th>
              <th scope="col" className="py-2 pr-3 font-semibold">
                Mean NDVI
              </th>
              <th scope="col" className="py-2 pr-3 font-semibold">
                Cloud Cover
              </th>
              <th scope="col" className="py-2 font-semibold">
                Status
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-default">
            {ndvi.points.slice(-6).map((pt) => (
              <tr key={pt.seasonLabel} className="text-fg-primary">
                <td className="py-1.5 pr-3 font-medium">{pt.seasonLabel}</td>
                <td className="py-1.5 pr-3 font-mono">
                  {pt.meanNdvi !== null ? pt.meanNdvi.toFixed(3) : '—'}
                </td>
                <td className="py-1.5 pr-3 font-mono">
                  {pt.cloudCoverPercent !== null ? `${pt.cloudCoverPercent.toFixed(1)}%` : '—'}
                </td>
                <td className="py-1.5">
                  {pt.dataAvailability === 'available' ? 'Verified' : 'Unavailable'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
