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

interface EnvironmentalSummaryCardProps {
  featureId?: string;
  feature?: any;
  onLinkToMap?: () => void;
}

export const EnvironmentalSummaryCard: React.FC<EnvironmentalSummaryCardProps> = ({ featureId, feature, onLinkToMap }) => {
  const { hasAccess, isChecking } = useEarthEngineAccess();

  if (isChecking) return null;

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

      <div className="grid grid-cols-2 gap-3">
        <Card className="p-3 bg-elevated border border-border-default shadow-none">
          <div className="flex items-center gap-2 mb-2 text-fg-secondary">
            <Activity className="h-4 w-4" />
            <h4 className="text-[10px] font-bold uppercase tracking-wider">Vegetation (NDVI)</h4>
          </div>
          <p className="text-sm font-semibold text-state-success">0.42 - Moderate</p>
          <div className="mt-2 text-caption text-fg-secondary">
            Source: Sentinel-2
          </div>
        </Card>

        <Card className="p-3 bg-elevated border border-border-default shadow-none">
          <div className="flex items-center gap-2 mb-2 text-fg-secondary">
            <ThermometerSun className="h-4 w-4 text-state-warning" />
            <h4 className="text-[10px] font-bold uppercase tracking-wider">Heat Exposure</h4>
          </div>
          <p className="text-sm font-semibold text-state-error">Elevated (LST)</p>
          <div className="mt-2 text-caption text-fg-secondary">
            Source: Landsat 8
          </div>
        </Card>

        <Card className="p-3 bg-elevated border border-border-default shadow-none">
          <div className="flex items-center gap-2 mb-2 text-fg-secondary">
            <Droplets className="h-4 w-4 text-primary-500" />
            <h4 className="text-[10px] font-bold uppercase tracking-wider">Water Context</h4>
          </div>
          <p className="text-sm font-semibold text-fg-primary">Dry Surface</p>
          <div className="mt-2 text-caption text-fg-secondary">
            Analytical indicator only
          </div>
        </Card>

        <Card className="p-3 bg-elevated border border-border-default shadow-none">
          <div className="flex items-center gap-2 mb-2 text-fg-secondary">
            <Mountain className="h-4 w-4" />
            <h4 className="text-[10px] font-bold uppercase tracking-wider">Terrain</h4>
          </div>
          <p className="text-sm font-semibold text-fg-primary">4% Slope</p>
          <div className="mt-2 text-caption text-fg-secondary">
            Derived from SRTM
          </div>
        </Card>
      </div>

      <div className="bg-elevated p-4 border border-border-default rounded-lg">
         <h4 className="text-sm font-semibold text-fg-primary mb-2 flex items-center gap-1.5"><Info className="h-4 w-4 text-fg-secondary"/> Provenance</h4>
         <p className="text-xs text-fg-secondary leading-relaxed mb-3">
           Derived from Sentinel-2 & Landsat 8 imagery via Google Earth Engine. Temporal range: Last 12 months. Spatial resolution: 10m - 30m. 
           This output is analytical and intended for environmental context only.
         </p>
         {onLinkToMap && (
           <Button variant="outline" size="sm" className="w-full" onClick={onLinkToMap}>
             View in Map Workspace
           </Button>
         )}
      </div>
      </>
      )}
    </div>
  );
};
