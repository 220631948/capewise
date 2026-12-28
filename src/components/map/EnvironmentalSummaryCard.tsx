/**
 * ============================================================
 * FILE: src/components/map/EnvironmentalSummaryCard.tsx
 * PURPOSE:
 *   Compact summary card showing headline environmental metrics for a property,
 *   such as solar potential rating, elevation, and exposure summary. Used as a
 *   quick-glance insight inside property popups or dashboards.
 *
 * RESPONSIBILITIES:
 *   - Render headline environmental metric(s)
 *   - Present a concise, scannable summary
 *
 * ARCHITECTURE ROLE:
 *   Lightweight presentational card fed by environmental context values.
 *
 * KEY ELEMENTS:
 *   - EnvironmentalSummaryCard component
 *
 * DEPENDENCIES:
 *   - React
 *   - UI primitives (Card)
 *   - lucide-react icons
 *
 * DATA FLOW:
 *   Input:
 *     Environmental metrics/props.
 *   Output:
 *     Summary card UI.
 *
 * CHANGE NOTES:
 *   - Presentational only; no data fetching.
 *
 * AI AGENT NOTES:
 *   - Keep metric labels consistent with panel terminology.
 * ============================================================
 */
import React from 'react';
import { Card } from '@/components/ui/Card';
import { EarthEngineStatusBanner } from './EarthEngineStatusBanner';
import { useEarthEngineAccess } from '@/hooks/useEarthEngineAccess';
import { Activity, Droplets, Mountain, ThermometerSun, Info } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { SolarPotentialPanel } from '../env/SolarPotentialPanel';
import { ElevationPanel } from '../env/ElevationPanel';

export interface EnvironmentalSummaryLiveMetrics {
  vegetationNdvi?: string | null;
  vegetationSource?: string | null;
  heatExposure?: string | null;
  heatSource?: string | null;
  waterContext?: string | null;
  waterSource?: string | null;
  terrainSlope?: string | null;
  terrainSource?: string | null;
  provenanceNote?: string | null;
}

interface EnvironmentalSummaryCardProps {
  featureId?: string;
  feature?: any;
  liveMetrics?: EnvironmentalSummaryLiveMetrics | null;
  onLinkToMap?: () => void;
}

export const EnvironmentalSummaryCard: React.FC<EnvironmentalSummaryCardProps> = ({
  feature,
  liveMetrics = null,
  onLinkToMap,
}) => {
  const { hasAccess, isChecking } = useEarthEngineAccess();

  if (isChecking) return null;

  const hasAnyLiveMetric = Boolean(
    liveMetrics &&
      (liveMetrics.vegetationNdvi ||
        liveMetrics.heatExposure ||
        liveMetrics.waterContext ||
        liveMetrics.terrainSlope),
  );

  return (
    <div className="space-y-4">
      {feature?.center && (
         <>
           <SolarPotentialPanel center={feature.center} />
           <ElevationPanel center={feature.center} />
         </>
      )}

      {!hasAccess ? (
         <EarthEngineStatusBanner />
      ) : (
      <>
      <EarthEngineStatusBanner />

      {hasAnyLiveMetric && liveMetrics ? (
        <div className="grid grid-cols-2 gap-3">
          <Card className="p-3 bg-surface-50 border border-surface-200 shadow-none">
            <div className="flex items-center gap-2 mb-2 text-surface-500">
              <Activity className="h-4 w-4" />
              <h4 className="text-[10px] font-bold uppercase tracking-wider">Vegetation (NDVI)</h4>
            </div>
            <p className="text-sm font-semibold text-surface-900">
              {liveMetrics.vegetationNdvi ?? 'Unavailable'}
            </p>
            {liveMetrics.vegetationSource && (
              <div className="mt-2 text-caption text-surface-400">
                Source: {liveMetrics.vegetationSource}
              </div>
            )}
          </Card>

          <Card className="p-3 bg-surface-50 border border-surface-200 shadow-none">
            <div className="flex items-center gap-2 mb-2 text-surface-500">
              <ThermometerSun className="h-4 w-4 text-state-warning" />
              <h4 className="text-[10px] font-bold uppercase tracking-wider">Heat Exposure</h4>
            </div>
            <p className="text-sm font-semibold text-surface-900">
              {liveMetrics.heatExposure ?? 'Unavailable'}
            </p>
            {liveMetrics.heatSource && (
              <div className="mt-2 text-caption text-surface-400">
                Source: {liveMetrics.heatSource}
              </div>
            )}
          </Card>

          <Card className="p-3 bg-surface-50 border border-surface-200 shadow-none">
            <div className="flex items-center gap-2 mb-2 text-surface-500">
              <Droplets className="h-4 w-4 text-primary-500" />
              <h4 className="text-[10px] font-bold uppercase tracking-wider">Water Context</h4>
            </div>
            <p className="text-sm font-semibold text-surface-900">
              {liveMetrics.waterContext ?? 'Unavailable'}
            </p>
            {liveMetrics.waterSource && (
              <div className="mt-2 text-caption text-surface-400">
                {liveMetrics.waterSource}
              </div>
            )}
          </Card>

          <Card className="p-3 bg-surface-50 border border-surface-200 shadow-none">
            <div className="flex items-center gap-2 mb-2 text-surface-500">
              <Mountain className="h-4 w-4" />
              <h4 className="text-[10px] font-bold uppercase tracking-wider">Terrain</h4>
            </div>
            <p className="text-sm font-semibold text-surface-900">
              {liveMetrics.terrainSlope ?? 'Unavailable'}
            </p>
            {liveMetrics.terrainSource && (
              <div className="mt-2 text-caption text-surface-400">
                {liveMetrics.terrainSource}
              </div>
            )}
          </Card>
        </div>
      ) : (
        <Card
          data-testid="environmental-summary-unavailable"
          className="p-4 bg-surface-50 border border-surface-200 shadow-none space-y-2"
        >
          <div className="flex items-center gap-2 text-surface-700">
            <Info className="h-4 w-4 text-surface-500 shrink-0" />
            <h4 className="text-xs font-bold uppercase tracking-wider">
              Live Earth Observation Metrics Unavailable
            </h4>
          </div>
          <p className="text-xs text-surface-600 leading-relaxed">
            Parcel-level satellite vegetation, land surface temperature, surface moisture, and terrain slope metrics are currently unavailable. Verified STAC scene metadata is displayed in the Spatial Context card when available.
          </p>
        </Card>
      )}

      {(liveMetrics?.provenanceNote || onLinkToMap) && (
        <div className="bg-surface-50 p-4 border border-surface-200 rounded-lg space-y-3">
          {liveMetrics?.provenanceNote && (
            <>
              <h4 className="text-sm font-semibold text-surface-900 flex items-center gap-1.5">
                <Info className="h-4 w-4 text-surface-400" /> Provenance
              </h4>
              <p className="text-xs text-surface-600 leading-relaxed">
                {liveMetrics.provenanceNote}
              </p>
            </>
          )}
          {onLinkToMap && (
            <Button variant="outline" size="sm" className="w-full" onClick={onLinkToMap}>
              View in Map Workspace
            </Button>
          )}
        </div>
      )}
      </>
      )}
    </div>
  );
};
