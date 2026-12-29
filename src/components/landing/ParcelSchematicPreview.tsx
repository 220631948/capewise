/**
 * ============================================================
 * FILE: src/components/landing/ParcelSchematicPreview.tsx
 * PURPOSE:
 *   Pure zero-Turf inline SVG parcel schematic preview for landing showcase cards.
 *   Renders the decorative schematic underlay (grid, cadastre lines, fixed r=95
 *   buffer ring, fixed 4-point parcel quad, optional fixed hotspot dots) plus the
 *   erf badge, zoning badge, EPSG:4326 coordinate readout, and telemetry readout.
 *   No WebGL context and zero @turf/* dependencies.
 *
 * RESPONSIBILITIES:
 *   - Render the illustrative SVG parcel schematic without importing @turf/*
 *   - Display erfNumber, zoningCode, center [lng, lat] readout, and optional latencyMs
 *   - Support 'buffer' and 'hotspots' layerMode variants
 *   - Respect prefers-reduced-motion via motion-reduce:animate-none on the dashed ring
 *
 * ARCHITECTURE ROLE:
 *   Pure presentational landing showcase component consumed directly by
 *   CustomerSolutionsSection and wrapped by LandingMiniMap (which adds live
 *   Turf.js buffer computation for LiveMvpGisCard).
 *
 * KEY ELEMENTS:
 *   - ParcelSchematicPreview (exported React.FC + default export)
 *   - ParcelSchematicPreviewProps (interface contract)
 *
 * DEPENDENCIES:
 *   - react (zero @turf/* imports)
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Extracted pure SVG schematic markup from LandingMiniMap.tsx so
 *     public landing sections never pull vendor-turf.
 * ============================================================
 */

import React from "react";

export interface ParcelSchematicPreviewProps {
  center: [number, number];
  erfNumber: string;
  zoningCode: string;
  height?: number;
  layerMode?: 'buffer' | 'hotspots';
  hotspotsGeoJSON?: GeoJSON.FeatureCollection | null;
  latencyMs?: number;
}

export const ParcelSchematicPreview: React.FC<ParcelSchematicPreviewProps> = ({
  center,
  erfNumber,
  zoningCode,
  height = 260,
  layerMode = 'buffer',
  hotspotsGeoJSON,
  latencyMs = 0,
}) => {
  return (
    <div
      role="img"
      aria-label={`Illustrative parcel schematic for ${erfNumber} (${zoningCode})`}
      style={{ height }}
      className="relative w-full overflow-hidden rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-950 select-none flex items-center justify-center"
    >
      {/* SVG Canvas Backdrop */}
      {/* Scaling is governed by the SVG's own preserveAspectRatio (default xMidYMid
          meet), not CSS: object-fit does not apply to an inline <svg>. */}
      <svg
        viewBox="0 0 400 260"
        className="w-full h-full pointer-events-none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id="bufferGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#0e98d9" stopOpacity="0.30" />
            <stop offset="70%" stopColor="#0e98d9" stopOpacity="0.10" />
            <stop offset="100%" stopColor="#0e98d9" stopOpacity="0" />
          </radialGradient>
          <pattern id="miniGrid" width="24" height="24" patternUnits="userSpaceOnUse">
            <path d="M 24 0 L 0 0 0 24" fill="none" stroke="#1e293b" strokeWidth="0.75" />
          </pattern>
        </defs>

        {/* Spatial Grid */}
        <rect width="100%" height="100%" fill="url(#miniGrid)" />

        {/* Surrounding Cadastre Boundary Lines */}
        <g stroke="#334155" strokeWidth="1" fill="none" opacity="0.6">
          <path d="M 40 40 L 160 30 L 180 120 L 60 110 Z" />
          <path d="M 180 30 L 320 20 L 340 100 L 200 110 Z" />
          <path d="M 50 130 L 170 140 L 150 230 L 30 220 Z" />
          <path d="M 230 140 L 370 130 L 390 230 L 240 240 Z" />
        </g>

        {/* 500m Parametric Buffer Catchment Circle */}
        {layerMode === 'buffer' && (
          <g>
            <circle cx="200" cy="130" r="95" fill="url(#bufferGlow)" />
            <circle
              cx="200"
              cy="130"
              r="95"
              fill="none"
              stroke="#0e98d9"
              strokeWidth="2"
              strokeDasharray="4 3"
              className="animate-pulse motion-reduce:animate-none"
            />
          </g>
        )}

        {/* Hotspots Mode Markers */}
        {layerMode === 'hotspots' && hotspotsGeoJSON && (
          <g>
            <circle cx="160" cy="90" r="18" fill="#f59e0b" fillOpacity="0.25" stroke="#f59e0b" strokeWidth="1.5" />
            <circle cx="240" cy="170" r="24" fill="#ef4444" fillOpacity="0.25" stroke="#ef4444" strokeWidth="1.5" />
            <circle cx="130" cy="180" r="14" fill="#f59e0b" fillOpacity="0.25" stroke="#f59e0b" strokeWidth="1.5" />
          </g>
        )}

        {/* Inspected Parcel Polygon */}
        <polygon
          points="180,110 225,115 220,150 175,145"
          fill="#0e98d9"
          fillOpacity="0.45"
          stroke="#38bdf8"
          strokeWidth="2"
        />

        {/* Center Target Marker */}
        <circle cx="200" cy="130" r="3" fill="#ffffff" />
      </svg>

      {/* Top Floating Badge */}
      <div className="absolute top-2.5 left-3 flex items-center gap-1.5 z-10">
        <span className="px-2 py-0.5 rounded-md bg-surface-900/90 text-white font-mono text-meta font-bold border border-surface-700 shadow-sm">
          {erfNumber}
        </span>
        <span className="px-2 py-0.5 rounded-md bg-primary-500/20 text-primary-300 font-mono text-meta font-semibold border border-primary-500/30">
          {zoningCode}
        </span>
      </div>

      {/* Bottom Latency & Telemetry HUD */}
      <div className="absolute bottom-2 left-3 right-3 flex items-center justify-between text-meta font-mono text-surface-400 z-10">
        <span className="flex items-center gap-1">
          <span className="w-1.5 h-1.5 rounded-full bg-accent-emerald-500" />
          <span>{center[0].toFixed(4)}°, {center[1].toFixed(4)}°</span>
        </span>
        <span className="text-primary-400 font-bold">
          {latencyMs > 0 ? `${latencyMs}ms compute` : '500m buffer'}
        </span>
      </div>
    </div>
  );
};

export default ParcelSchematicPreview;
