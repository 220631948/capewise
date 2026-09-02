/**
 * ============================================================
 * FILE: src/components/property/StreetViewCard.tsx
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
 * FILE: src/components/property/StreetViewCard.tsx
 * PURPOSE:
 *   Card that displays a Google Street View image for a property
 *   location. Shows a static image initially with the option to
 *   enter an interactive panorama or open Google Maps directly.
 *
 * RESPONSIBILITIES:
 *   - Render static street view image from /api/streetview/static
 *   - Swap to interactive GoogleStreetViewWrapper on click
 *   - Provide "open in Google Maps" link and error fallback state
 *
 * ARCHITECTURE ROLE:
 *   Presentational property context widget; consumes the street view
 *   API proxy and the DynamicStreetView interactive component.
 *
 * KEY ELEMENTS:
 *   - StreetViewCard component (props: location, heading, pitch, className)
 *   - error / isInteractive state toggles
 *
 * DEPENDENCIES:
 *   - GoogleStreetViewWrapper (./DynamicStreetView)
 *   - motion/react (motion, AnimatePresence)
 *   - lucide-react icons, cn utility
 *
 * DATA FLOW:
 *   Input:
 *     location, optional heading, pitch
 *   Output:
 *     Static image, interactive panorama, or Google Maps link
 *
 * CHANGE NOTES:
 *   - Static URL built client-side with lat/lng query params
 *   - Image onError triggers the "not available" fallback
 * ============================================================
 */
import React, { useState } from 'react';
import { ExternalLink, ImageOff, MousePointerClick } from 'lucide-react';
import { cn } from '../../lib/utils';
import { motion, AnimatePresence } from 'motion/react';
import { GoogleStreetViewWrapper } from './DynamicStreetView';

interface StreetViewCardProps {
  location: { lat: number; lng: number };
  heading?: number;
  pitch?: number;
  className?: string;
}

export const StreetViewCard: React.FC<StreetViewCardProps> = ({ 
  location, 
  heading = 0, 
  pitch = 0,
  className 
}) => {
  const [error, setError] = useState(false);
  const [isInteractive, setIsInteractive] = useState(false);

  // We can use static image for initial load, then swap to interactive if clicked
  const streetViewUrl = `/api/streetview/static?lat=${location.lat}&lng=${location.lng}&size=600x400&heading=${heading}&pitch=${pitch}&fov=90`;

  const handleOpenGoogleMaps = () => {
    window.open(`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${location.lat},${location.lng}&heading=${heading}&pitch=${pitch}&fov=90`, '_blank');
  };

  return (
    <div className={cn("group relative overflow-hidden rounded-xl border border-surface-200 bg-surface-50 shadow-sm transition-all hover:shadow-md", className)}>
      <div className="relative aspect-[3/2] w-full bg-surface-200 cursor-pointer overflow-hidden" onClick={() => setIsInteractive(true)}>
        <AnimatePresence mode="wait">
          {error ? (
            <motion.div 
              key="error"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="flex h-full w-full flex-col items-center justify-center p-6 text-center"
            >
              <ImageOff className="mb-2 h-8 w-8 text-surface-400" />
              <p className="text-xs font-medium text-surface-500">
                Street View is not available for this location
              </p>
            </motion.div>
          ) : isInteractive ? (
            <div className="absolute inset-0 z-20">
               <GoogleStreetViewWrapper location={location} heading={heading} pitch={pitch} />
            </div>
          ) : (
            <motion.div
              key="image-container"
              className="h-full w-full"
            >
              <img 
                src={streetViewUrl} 
                alt="Street View" 
                className={cn(
                  "h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                )}
                onError={() => setError(true)}
              />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Overlays */}
        {!error && !isInteractive && (
          <>
            <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent opacity-0 transition-opacity group-hover:opacity-100" />
            
            <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-300">
               <div className="bg-surface-900/80 backdrop-blur-md rounded-full px-4 py-2 flex items-center gap-2 text-white text-xs font-semibold shadow-lg border border-white/10">
                 <MousePointerClick className="w-4 h-4" />
                 Enter Interactive Mode
               </div>
            </div>
            
            <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between opacity-0 transition-all translate-y-2 group-hover:opacity-100 group-hover:translate-y-0 text-white z-10 p-2">
                 <button 
                   onClick={(e) => { e.stopPropagation(); handleOpenGoogleMaps(); }}
                   className="rounded-full bg-surface-50/90 p-1.5 text-surface-900 transition-colors hover:bg-surface-50 focus:outline-none"
                   title="Open in Google Maps"
                 >
                   <ExternalLink className="h-3.5 w-3.5" />
                 </button>
            </div>
          </>
        )}
      </div>
      
      <div className="flex items-center justify-between border-t border-surface-200 bg-surface-50 p-3 z-30 relative">
        <div className="flex flex-col">
          <span className="text-[10px] font-bold uppercase tracking-wider text-surface-400">Context Source</span>
          <span className="text-xs font-semibold text-surface-900">Google Maps Street View</span>
        </div>
      </div>
    </div>
  );
};
