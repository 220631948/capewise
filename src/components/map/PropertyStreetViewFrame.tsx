/**
 * ============================================================
 * FILE: src/components/map/PropertyStreetViewFrame.tsx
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
 *   - StreetViewCard internally calls the streetview proxy endpoints.
 *   - address is optional; header falls back to coordinates.
 *
 * AI AGENT NOTES:
 *   - Do not bypass StreetViewCard to call streetview endpoints directly.
 *   - Keep coordinate handling in [lng, lat] order when passing geometry.
 * ============================================================
 */
import React from 'react';
import { StreetViewCard } from './StreetViewCard';
import { Camera, ShieldCheck, ExternalLink } from 'lucide-react';
import { cn } from '@/lib/utils';

interface PropertyStreetViewFrameProps {
  location: { lat: number, lng: number };
  propertyId?: string;
  address?: string;
  className?: string;
}

export const PropertyStreetViewFrame: React.FC<PropertyStreetViewFrameProps> = ({
  location,
  propertyId,
  address,
  className
}) => {
  return (
    <div className={cn("space-y-3", className)}>
      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-2">
           <div className="p-1.5 bg-primary-50 rounded-lg">
             <Camera className="w-4 h-4 text-primary-600" />
           </div>
           <div>
             <h3 className="text-xs font-bold text-surface-900 uppercase tracking-widest leading-none">Perspective</h3>
             <p className="text-[10px] text-surface-500 mt-1 uppercase tracking-tighter">Verified Street View Intel</p>
           </div>
        </div>
        <div className="flex items-center gap-1.5 px-2 py-1 bg-emerald-50 rounded-full border border-emerald-100">
           <ShieldCheck className="w-3 h-3 text-emerald-500" />
           <span className="text-[9px] font-bold text-emerald-700 uppercase">Static Proxy Secure</span>
        </div>
      </div>

      <StreetViewCard 
        lat={location.lat} 
        lng={location.lng} 
        propertyId={propertyId}
        className="w-full"
      />

      {address && (
         <div className="flex items-center justify-between gap-4 py-2 px-3 bg-surface-50 rounded-lg border border-surface-200">
            <div className="flex flex-col gap-0.5 min-w-0">
               <span className="text-[9px] font-bold text-surface-400 uppercase">Target Address</span>
               <span className="text-[10px] font-medium text-surface-700 truncate">{address}</span>
            </div>
            <a 
              href={`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${location.lat},${location.lng}`}
              target="_blank"
              rel="noopener noreferrer"
              className="p-1 px-2 hover:bg-surface-200 rounded flex items-center gap-1 text-[10px] font-bold text-surface-600 transition-colors"
            >
               Maps <ExternalLink className="w-3 h-3" />
            </a>
         </div>
      )}
    </div>
  );
};
