/**
 * ============================================================
 * FILE: src/components/map/PropertyStreetViewFrame.tsx
 * PURPOSE:
 *   Wraps the StreetViewCard in a framed panel with an address header,
 *   a "Static Proxy Secure" badge, and an external Google Maps street
 *   view link, presenting street-level imagery for a parcel.
 *
 * RESPONSIBILITIES:
 *   - Render a header with the property address and secure badge
 *   - Delegate panorama rendering to StreetViewCard (lat/lng)
 *   - Offer a link to the external Google Maps street view for the
 *     property location
 *
 * ARCHITECTURE ROLE:
 *   Consumed by RightDetailDrawer.tsx inside the property environment
 *   tab. Adds chrome around the reusable StreetViewCard.
 *
 * KEY ELEMENTS:
 *   - PropertyStreetViewFrame (default component)
 *   - Props: location ({ lat, lng }), propertyId?, address?, className?
 *
 * DEPENDENCIES:
 *   - StreetViewCard from './StreetViewCard'
 *   - lucide-react icons (external link, map pin)
 *
 * DATA FLOW:
 *   Input:
 *     Parcel center lat/lng plus optional propertyId/address from the
 *     parent drawer.
 *   Output:
 *     StreetViewCard fetches proxy imagery for lat/lng; external link
 *     opens Google Maps in a new tab.
 *
 * CHANGE NOTES:
 *   - 2026-11-07: Refined Spatial Studio refactor: 44px touch targets on all triggers, state-success tokens, tabular mono coordinates, and surface-50 tokens.
 *   - StreetViewCard internally calls the streetview proxy endpoints.
 *   - address is optional; header falls back to coordinates.
 *   - 2026-09-08 (Decision D-02): Added on-demand "Check Street View Coverage" toggle with 44px touch targets to prevent unnecessary quota usage and avoid viewport obstruction.
 *   - 2026-09-09: Added EPSG:4326 coordinate normalization and Null-Island [0,0] guard to prevent invalid upstream requests.
 *
 * AI AGENT NOTES:
 *   - Do not bypass StreetViewCard to call streetview endpoints directly.
 *   - Keep coordinate handling in [lng, lat] order when passing geometry.
 * ============================================================
 */
import React, { useState } from 'react';
import { StreetViewCard } from './StreetViewCard';
import { Camera, ShieldCheck, ExternalLink } from 'lucide-react';
import { cn } from '@/lib/utils';

interface PropertyStreetViewFrameProps {
  location: { lat: number; lng: number } | [number, number];
  propertyId?: string;
  address?: string;
  autoLoad?: boolean;
  className?: string;
}

export const PropertyStreetViewFrame: React.FC<PropertyStreetViewFrameProps> = ({
  location,
  propertyId,
  address,
  autoLoad = false,
  className,
}) => {
  const [isActive, setIsActive] = useState(autoLoad);

  const lat =
    typeof location === 'object' && location !== null
      ? 'lat' in location
        ? Number(location.lat)
        : Array.isArray(location)
          ? Number(location[1])
          : NaN
      : NaN;
  const lng =
    typeof location === 'object' && location !== null
      ? 'lng' in location
        ? Number(location.lng)
        : Array.isArray(location)
          ? Number(location[0])
          : NaN
      : NaN;

  const isValidCoord =
    !isNaN(lat) &&
    !isNaN(lng) &&
    !(Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180;

  if (!isValidCoord) {
    return (
      <div
        className={cn(
          'p-4 rounded-xl bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 space-y-2',
          className
        )}
      >
        <div className="flex items-center gap-2 text-surface-500">
          <Camera className="w-4 h-4 text-surface-400" />
          <h4 className="text-xs font-bold uppercase tracking-widest text-surface-700 dark:text-surface-300">
            Street-Level Frontage
          </h4>
        </div>
        <p className="text-xs text-surface-500">
          No valid geospatial coordinate available for street view lookup.
        </p>
      </div>
    );
  }

  if (!isActive) {
    return (
      <div
        className={cn(
          'p-4 rounded-xl bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-800 space-y-3',
          className
        )}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="p-2 bg-primary-500/10 rounded-lg text-primary-600 dark:text-primary-400">
              <Camera className="w-4 h-4" />
            </div>
            <div>
              <h4 className="text-xs font-bold text-surface-900 dark:text-surface-100 uppercase tracking-widest leading-none">
                Street-Level Frontage
              </h4>
              <p className="text-[10px] text-surface-500 mt-0.5">
                Google Street View coverage check
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 px-2.5 py-1 bg-surface-200/50 dark:bg-surface-800 rounded-full text-[10px] font-mono tabular-nums text-surface-600 dark:text-surface-400">
            {lat.toFixed(4)}, {lng.toFixed(4)}
          </div>
        </div>

        <button
          onClick={() => setIsActive(true)}
          className="w-full min-h-[44px] py-2.5 px-4 bg-primary-600 hover:bg-primary-500 text-surface-50 rounded-xl text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          aria-label="Check Street View Coverage"
        >
          <Camera className="w-4 h-4" />
          Check Street View Coverage
        </button>
      </div>
    );
  }

  return (
    <div className={cn('space-y-3', className)}>
      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-2">
          <div className="p-1.5 bg-primary-500/10 dark:bg-primary-500/20 rounded-lg">
            <Camera className="w-4 h-4 text-primary-600 dark:text-primary-400" />
          </div>
          <div>
            <h3 className="text-xs font-bold text-surface-900 dark:text-surface-100 uppercase tracking-widest leading-none">
              Perspective
            </h3>
            <p className="text-[10px] text-surface-500 mt-1 uppercase tracking-tighter">
              Verified Street View Intel
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 px-2.5 py-1 bg-state-success/10 dark:bg-state-success/15 rounded-full border border-state-success/30">
            <ShieldCheck className="w-3.5 h-3.5 text-state-success" />
            <span className="text-[9px] font-bold text-state-success uppercase">
              Static Proxy Secure
            </span>
          </div>
          <button
            onClick={() => setIsActive(false)}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center text-xs text-surface-500 hover:text-surface-800 dark:hover:text-surface-200 rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
            title="Hide Frontage"
            aria-label="Hide Frontage"
          >
            Hide
          </button>
        </div>
      </div>

      <StreetViewCard lat={lat} lng={lng} propertyId={propertyId} className="w-full" />

      {address && (
        <div className="flex items-center justify-between gap-4 py-2 px-3 bg-surface-50 dark:bg-surface-900 rounded-lg border border-surface-200 dark:border-surface-800">
          <div className="flex flex-col gap-0.5 min-w-0">
            <span className="text-[9px] font-bold text-surface-400 uppercase">Target Address</span>
            <span className="text-[10px] font-medium text-surface-700 dark:text-surface-300 truncate">
              {address}
            </span>
          </div>
          <a
            href={`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat},${lng}`}
            target="_blank"
            rel="noopener noreferrer"
            className="p-1 px-2 hover:bg-surface-200 dark:hover:bg-surface-800 rounded flex items-center gap-1 text-[10px] font-bold text-surface-600 dark:text-surface-400 transition-colors min-h-[44px]"
          >
            Maps <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      )}
    </div>
  );
};
