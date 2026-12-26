/**
 * ============================================================
 * FILE: src/components/solar/ScreenTab.tsx
 * PURPOSE:
 *   Preview state for the Solar Screening surface on /app/solar. Communicates
 *   honestly that pre-computed solar screening tiles are not yet active instead
 *   of trapping users on a permanent loading skeleton or static placeholder canvas.
 *
 * RESPONSIBILITIES:
 *   - Display planned screening metrics (Annual ROI, Capacity, Payback Period, CO₂ Offset)
 *   - Render an honest unavailable state explaining that pre-computed solar tiles
 *     are not yet published
 *   - Use design tokens only: surface-*, primary-*, state-*, focus-ring
 *
 * ARCHITECTURE ROLE:
 *   Screen tab of /app/solar authenticated preview shell.
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Replaced permanent tileLoading skeleton and static gradient
 *     canvas with an honest unavailable state until PMTiles serving is wired.
 * ============================================================
 */

import React, { useState } from 'react';
import { Sun, Zap, CloudSun, Droplets, Layers } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { ToggleButton } from '@/components/ui/ToggleButton';

export type ScreeningMetric = 'roi' | 'capacity' | 'payback' | 'co2';

const METRIC_CONFIG: Record<
  ScreeningMetric,
  { icon: React.ElementType; label: string; unit: string; description: string }
> = {
  roi: {
    icon: Zap,
    label: 'Annual ROI',
    unit: 'ZAR/yr',
    description: 'Estimated annual solar bill savings per rooftop parcel.',
  },
  capacity: {
    icon: Sun,
    label: 'Capacity',
    unit: 'kWp',
    description: 'Estimated installable rooftop PV array capacity.',
  },
  payback: {
    icon: CloudSun,
    label: 'Payback Period',
    unit: 'years',
    description: 'Simple payback horizon under municipal tariff schedules.',
  },
  co2: {
    icon: Droplets,
    label: 'CO₂ Offset',
    unit: 't/yr',
    description: 'Estimated annual grid emissions offset from rooftop generation.',
  },
};

export const ScreenTab: React.FC = () => {
  const [metric, setMetric] = useState<ScreeningMetric>('roi');
  const activeMetric = METRIC_CONFIG[metric];

  return (
    <div className="flex flex-col gap-4 h-full">
      {/* Header / Planned Metric Selector */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 bg-surface-50 p-4 rounded-xl border border-surface-200 shadow-sm">
        <div className="flex items-center gap-2">
          <Sun className="h-4 w-4 text-state-warning" aria-hidden="true" />
          <span className="text-sm font-semibold text-surface-800 uppercase tracking-wider">
            Solar Screening
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-surface-500 font-medium">Planned metric:</span>
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(METRIC_CONFIG).map(([key, cfg]) => (
              <ToggleButton
                key={key}
                pressed={metric === key}
                variant={metric === key ? 'default' : 'outline'}
                size="sm"
                onClick={() => setMetric(key as ScreeningMetric)}
                className={`flex items-center gap-1.5 text-xs ${
                  metric === key
                    ? 'bg-primary-600 text-white border-primary-600'
                    : 'bg-surface-100 border-surface-200 text-surface-700 hover:bg-surface-200'
                }`}
              >
                <cfg.icon className="h-3 w-3" aria-hidden="true" />
                {cfg.label}
              </ToggleButton>
            ))}
          </div>
          <Badge variant="outline" className="text-xs bg-surface-100 text-surface-600 border-surface-200">
            Preview · Tiles unavailable
          </Badge>
        </div>
      </div>

      {/* Honest Unavailable State */}
      <div className="flex-1 min-h-[280px] flex items-center justify-center bg-surface-100 border border-dashed border-surface-300 rounded-xl p-6 sm:p-10">
        <div className="max-w-lg text-center space-y-3">
          <div className="mx-auto h-11 w-11 rounded-full bg-surface-200 text-surface-600 flex items-center justify-center">
            <Layers className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 className="text-base font-semibold text-surface-900">
            Pre-computed solar screening tiles are not yet active
          </h2>
          <p className="text-sm text-surface-600">
            The Cape Town suburb heatmap and parcel-level solar opportunity layer are still in
            development. No live irradiance tiles are being fetched on this screen.
          </p>
          <div className="inline-flex flex-col sm:flex-row items-center gap-1.5 px-3 py-2 rounded-lg bg-surface-50 border border-surface-200 text-xs text-surface-600">
            <span className="font-semibold text-surface-800">
              Selected preview metric: {activeMetric.label} ({activeMetric.unit})
            </span>
            <span className="hidden sm:inline" aria-hidden="true">·</span>
            <span>{activeMetric.description}</span>
          </div>
        </div>
      </div>
    </div>
  );
};
