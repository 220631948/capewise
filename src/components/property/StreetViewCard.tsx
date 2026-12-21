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
import { IconButton } from '@/components/ui/IconButton';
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
    <div className={cn("group relative overflow-hidden rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 shadow-sm transition-all hover:shadow-md", className)}>
      <div
        role="button"
        tabIndex={0}
        aria-label="Activate interactive street view"
        className="relative aspect-[3/2] w-full bg-surface-200 dark:bg-surface-700 cursor-pointer overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        onClick={() => setIsInteractive(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setIsInteractive(true);
          }
        }}
      >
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
                alt="Property Street View"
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
                 <IconButton
                   type="button"
                   size="sm"
                   variant="surface"
                   icon={ExternalLink}
                   label="Open in Google Maps"
                   title="Open in Google Maps"
                   onClick={(e) => { e.stopPropagation(); handleOpenGoogleMaps(); }}
                   className="rounded-full bg-surface-50/90 dark:bg-surface-900/90 text-surface-900 dark:text-surface-50 hover:bg-surface-50 dark:hover:bg-surface-900"
                 />
            </div>
          </>
        )}
      </div>
      
      <div className="flex items-center justify-between border-t border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 p-3 z-30 relative">
        <div className="flex flex-col">
          <span className="text-[10px] font-bold uppercase tracking-wider text-surface-400">Context Source</span>
          <span className="text-xs font-semibold text-surface-900 dark:text-surface-50">Google Maps Street View</span>
        </div>
      </div>
    </div>
  );
};
