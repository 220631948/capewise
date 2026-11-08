/**
 * ============================================================
 * FILE: src/components/map/StreetViewPanel.tsx
 * PURPOSE:
 *   Minimal Street View preview panel for a property location. Renders
 *   a proxied static Street View image (600x400) inside a Card with a
 *   bottom gradient overlay and a "Street View Preview" label.
 *
 * RESPONSIBILITIES:
 *   - Build the static image URL for a given lat/lng
 *   - Render the image inside a 3:2 aspect Card with an overlay
 *   - Fall back to a placeholder image when the proxy image errors
 *
 * ARCHITECTURE ROLE:
 *   Lightweight sibling of StreetViewCard used in compact property
 *   contexts where the full availability-check/lightbox flow is not
 *   wanted. All Street View rendering is delegated to the server proxy
 *   (/api/streetview/static).
 *
 * KEY ELEMENTS:
 *   - StreetViewPanel (exported React.FC<StreetViewPanelProps>)
 *   - StreetViewPanelProps { location: { lat: number; lng: number } }
 *
 * DEPENDENCIES:
 *   - @/components/ui/Card
 *   - lucide-react (Camera, Maximize2)
 *
 * DATA FLOW:
 *   Input:
 *     location { lat, lng }.
 *   Output:
 *     <img> with src=/api/streetview/static?lat&lng&size=600x400.
 *
 * CHANGE NOTES:
 *   - 2026-11-08: Token harmonization: replaced prohibited surface-950 scrim gradient with canonical surface-900 per AGENTS.md §7.
 *   - 2026-11-07: Refined Spatial Studio refactor: adaptive glassmorphism container, 44px touch targets on expand button, eliminated raw text-white/bg-white classes, uppercase micro-labels and tabular mono coordinates.
 *   - referrerPolicy="no-referrer" on the image.
 *   - 2026-09-09: Replaced external placehold.co fallback with self-contained unavailable UI state; added EPSG:4326/Null-Island coordinate validation and location change state reset to prevent stuck error states.
 *   - The expand (Maximize2) button is presentational - no handler.
 *   - 2026-09-05 a11y: added accessible name to expand button; lightbox wiring still pending.
 *
 * AI AGENT NOTES:
 *   - For availability-aware + lightbox behavior use StreetViewCard.
 *   - Image requests always go through the server proxy.
 *   - Strictly reject Null-Island [0,0] and non-finite coordinates per AGENTS.md §2.
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { Card } from '@/components/ui/Card';
import { Camera, Maximize2 } from 'lucide-react';

interface StreetViewPanelProps {
  location: { lat: number; lng: number };
}

export const StreetViewPanel: React.FC<StreetViewPanelProps> = ({ location }) => {
  const [hasError, setHasError] = useState(false);

  // Reset error state when target coordinates change
  useEffect(() => {
    setHasError(false);
  }, [location?.lat, location?.lng]);

  const isInvalid =
    !location ||
    !Number.isFinite(location.lat) ||
    !Number.isFinite(location.lng) ||
    Math.abs(location.lat) > 90 ||
    Math.abs(location.lng) > 180 ||
    (Math.abs(location.lat) < 0.0001 && Math.abs(location.lng) < 0.0001);

  if (isInvalid || hasError) {
    return (
      <Card className="overflow-hidden bg-surface-50/90 dark:bg-surface-900/90 border border-surface-200/70 dark:border-surface-700/60 p-6 flex flex-col items-center justify-center text-center aspect-[3/2] rounded-2xl shadow-xl">
        <Camera className="h-8 w-8 text-surface-400 mb-2" />
        <span className="text-xs font-semibold text-surface-700 dark:text-surface-300 uppercase tracking-wider">Street View Unavailable</span>
        <span className="text-[10px] text-surface-500 mt-1 font-mono">
          {isInvalid ? 'Invalid geographic coordinates' : 'No street-level imagery coverage for this coordinate'}
        </span>
      </Card>
    );
  }

  const imageUrl = `/api/streetview/static?lat=${location.lat}&lng=${location.lng}&size=600x400`;

  return (
    <Card className="overflow-hidden bg-surface-50/90 dark:bg-surface-900/90 border border-surface-200/70 dark:border-surface-700/60 rounded-2xl shadow-xl group relative">
      <div className="aspect-[3/2] w-full relative">
        <img 
          src={imageUrl} 
          alt="Street View Preview"
          className="w-full h-full object-cover opacity-90 group-hover:opacity-100 transition-opacity"
          referrerPolicy="no-referrer"
          onError={() => setHasError(true)}
        />
        
        {/* Overlay */}
        <div className="absolute inset-0 bg-gradient-to-t from-surface-900/85 via-surface-900/30 to-transparent flex flex-col justify-end p-3">
          <div className="flex items-center justify-between text-surface-50">
            <div className="flex items-center gap-2">
              <Camera className="h-4 w-4 text-primary-400" />
              <span className="text-xs font-semibold tracking-wider uppercase text-surface-100">Street View Preview</span>
            </div>
            <button 
              type="button" 
              aria-label="Open street view" 
              className="min-h-[44px] min-w-[44px] flex items-center justify-center bg-surface-900/60 hover:bg-surface-900/80 rounded-xl transition-colors backdrop-blur-md border border-surface-700/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
            >
              <Maximize2 aria-hidden="true" className="h-3.5 w-3.5 text-surface-100" />
            </button>
          </div>
        </div>
      </div>
    </Card>
  );
};
