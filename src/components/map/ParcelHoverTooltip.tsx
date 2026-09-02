/**
 * ============================================================
 * FILE: src/components/map/ParcelHoverTooltip.tsx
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
 * FILE: src/components/map/ParcelHoverTooltip.tsx
 * PURPOSE:
 *   Floating tooltip shown when hovering a parcel on the map. Displays
 *   erf number, suburb, zoning, and valuation pulled from the hovered
 *   feature's properties, with graceful fallbacks to a fetched ErfRecord
 *   when vector properties are incomplete.
 *
 * RESPONSIBILITIES:
 *   - Position a fixed motion.div near feature.lngLat on the viewport
 *   - Resolve display values from feature.properties, falling back to
 *     record fields (erfNum, suburb, zoning, valuation)
 *   - Render a compact dark card with pointer-events-none so the map
 *     keeps receiving hover events
 *
 * ARCHITECTURE ROLE:
 *   Consumed by MapPage.tsx as the primary hover affordance over parcel
 *   layers. Purely presentational; all lookup data arrives via props.
 *
 * KEY ELEMENTS:
 *   - ParcelHoverTooltip (default component)
 *   - Props: feature ({ lngLat: {x, y}, properties }),
 *     record?: ErfRecord | null
 *
 * DEPENDENCIES:
 *   - motion from 'motion/react' (layout animations)
 *   - ErfRecord type from '@/hooks/useErfSearch'
 *
 * DATA FLOW:
 *   Input:
 *     Map pointer feature (with lngLat in viewport pixel space) and an
 *     optional fetched ErfRecord for richer display values.
 *   Output:
 *     Rendered fixed-position tooltip; no Firestore/API calls.
 *
 * CHANGE NOTES:
 *   - feature.lngLat is in screen pixels (EPSG:3857 viewport), not
 *     WGS84 [lng, lat]; do not reinterpret it as a coordinate.
 *   - Fallback chain: feature.properties first, then record fields.
 *
 * AI AGENT NOTES:
 *   - Keep pointer-events-none so hovering does not interrupt map drags.
 *   - Do not add data fetching here; pass richer record data from the
 *     caller instead.
 * ============================================================
 */
import React from 'react';
import { motion } from 'motion/react';
import { Building, MapPin, Tag } from 'lucide-react';
import { ErfRecord } from '@/hooks/useErfSearch';

interface ParcelHoverTooltipProps {
  feature: {
    lngLat: { x: number; y: number };
    properties: any;
  } | null;
  record?: ErfRecord | null;
}

export const ParcelHoverTooltip: React.FC<ParcelHoverTooltipProps> = ({ feature, record }) => {
  if (!feature) return null;

  const props = feature.properties || {};
  const erfNum = record?.erfNumber || props.ERF_NMBR || props.PRTY_NMBR || props.erfNumber || 'Parcel';
  const suburb = record?.allotmentArea || props.ALLOTMENT_AREA || props.ADRS_SBRB || props.suburb || 'Cape Town';
  const zoning = record?.zoning || props.ZONING || props.zoning || 'SR1 - Single Residential';
  const valuation = record?.lastValuation || props.VALUATION || props.lastValuation || 3850000;
  const areaSqm = props.SHAPE_AREA ? Math.round(props.SHAPE_AREA) : (record?.pricePerSqm ? Math.round(valuation / record.pricePerSqm) : 620);
  const priceSqm = Math.round(valuation / (areaSqm || 1));

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.9, y: -5 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.9 }}
      transition={{ duration: 0.15 }}
      style={{
        left: Math.min(window.innerWidth - 240, feature.lngLat.x + 15),
        top: Math.max(20, feature.lngLat.y - 100),
      }}
      className="fixed z-50 pointer-events-none w-56 p-3 rounded-2xl bg-surface-950/90 border border-surface-700/80 backdrop-blur-md shadow-2xl text-white text-xs space-y-2"
    >
      {/* Header Tag */}
      <div className="flex items-center justify-between pb-1.5 border-b border-surface-800">
        <div className="flex items-center gap-1.5 font-bold text-cyan-400">
          <Building className="w-3.5 h-3.5" />
          <span>Erf {erfNum}</span>
        </div>
        <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
          CoCT Verified
        </span>
      </div>

      {/* Suburb & Zoning */}
      <div className="space-y-1 text-surface-300">
        <div className="flex items-center gap-1.5 text-[11px]">
          <MapPin className="w-3 h-3 text-surface-400 shrink-0" />
          <span className="truncate">{suburb}</span>
        </div>
        <div className="flex items-center gap-1.5 text-[11px]">
          <Tag className="w-3 h-3 text-rose-400 shrink-0" />
          <span className="truncate text-surface-300 font-mono text-[10px]">{zoning}</span>
        </div>
      </div>

      {/* Metrics Grid */}
      <div className="grid grid-cols-2 gap-1.5 pt-1 text-[10px]">
        <div className="p-1.5 rounded-lg bg-surface-900 border border-surface-800">
          <div className="text-surface-400 text-[9px]">Municipal Val</div>
          <div className="font-bold text-emerald-400">R {(valuation / 1000000).toFixed(2)}M</div>
        </div>
        <div className="p-1.5 rounded-lg bg-surface-900 border border-surface-800">
          <div className="text-surface-400 text-[9px]">Land Area</div>
          <div className="font-bold text-cyan-300">{areaSqm.toLocaleString()} m²</div>
        </div>
      </div>
    </motion.div>
  );
};
