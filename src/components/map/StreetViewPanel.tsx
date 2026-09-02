/**
 * ============================================================
 * FILE: src/components/map/StreetViewPanel.tsx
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
 *   - referrerPolicy="no-referrer" on the image.
 *   - onError swaps the src to a placehold.co fallback URL.
 *   - The expand (Maximize2) button is presentational - no handler.
 *
 * AI AGENT NOTES:
 *   - For availability-aware + lightbox behavior use StreetViewCard.
 *   - Image requests always go through the server proxy.
 * ============================================================
 */
import React from 'react';
import { Card } from '@/components/ui/Card';
import { Camera, Maximize2 } from 'lucide-react';

interface StreetViewPanelProps {
  location: { lat: number; lng: number };
}

export const StreetViewPanel: React.FC<StreetViewPanelProps> = ({ location }) => {
  const imageUrl = `/api/streetview/static?lat=${location.lat}&lng=${location.lng}&size=600x400`;

  return (
    <Card className="overflow-hidden bg-surface-900 border-none group relative">
      <div className="aspect-[3/2] w-full relative">
        <img 
          src={imageUrl} 
          alt="Street View" 
          className="w-full h-full object-cover opacity-90 group-hover:opacity-100 transition-opacity"
          referrerPolicy="no-referrer"
          onError={(e) => {
            (e.target as HTMLImageElement).src = 'https://placehold.co/600x400/18181b/ffffff?text=Street+View+Unavailable';
          }}
        />
        
        {/* Overlay */}
        <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent flex flex-col justify-end p-3">
          <div className="flex items-center justify-between text-white">
            <div className="flex items-center gap-2">
              <Camera className="h-4 w-4 text-primary-400" />
              <span className="text-xs font-semibold tracking-wide uppercase">Street View Preview</span>
            </div>
            <button className="p-1.5 bg-white/10 hover:bg-white/20 rounded-full transition-colors backdrop-blur-md">
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
    </Card>
  );
};
