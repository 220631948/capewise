/**
 * ============================================================
 * FILE: src/components/map/StreetViewCard.tsx
 * PURPOSE:
 *   Ground-level Street View preview card for a single coordinate.
 *   Checks panorama availability through a server endpoint, renders the
 *   proxied static image, and supports click-to-expand into a fullscreen
 *   lightbox with an upgraded-resolution capture.
 *
 * RESPONSIBILITIES:
 *   - Probe /api/property/streetview-availability?lat&lng on coordinate
 *     change
 *   - Build the static image URL (/api/streetview/static?lat&lng&heading&
 *     pitch&fov[&propertyId]) when available
 *   - Show loading ("Scanning Frontage"), unavailable, and image-error
 *     states
 *   - Expand into a 1024x768 immersive modal (motion transitions)
 *
 * ARCHITECTURE ROLE:
 *   Embedded in property/parcel detail views (map + property pages).
 *   Delegates all Street View access to the server proxy so API keys and
 *   CORS are handled server-side. The parent supplies lat/lng plus
 *   optional camera orientation.
 *
 * KEY ELEMENTS:
 *   - StreetViewCard (exported React.FC<StreetViewCardProps>)
 *   - StreetViewCardProps { lat, lng, propertyId?, heading?, pitch?,
 *     fov?, className? }
 *
 * DEPENDENCIES:
 *   - @/components/ui/Button; @/lib/utils (cn)
 *   - motion/react (motion, AnimatePresence)
 *   - lucide-react (Loader2, Camera, MapPin, Maximize2)
 *
 * DATA FLOW:
 *   Input:
 *     lat/lng (+ heading/pitch/fov, propertyId) props.
 *   Output:
 *     GET /api/property/streetview-availability then GET the static
 *     image; renders img + optional lightbox. No DB writes.
 *
 * CHANGE NOTES:
 *   - The availability check runs on every deps change (lat/lng/heading/
 *     pitch/fov/propertyId).
 *   - Image load/error handlers drive the available-state transitions.
 *   - The expanded view appends &size=1024x768 to the same static URL.
 *   - The unavailable state is a Camera-icon card, not an error toast.
 *   - 2026-09-09: Added EPSG:4326 coordinate validation and Null-Island [0,0] guard before dispatching availability checks.
 *   - Palette a11y: Added keyboard interaction (role="button", tabIndex, Enter/Space key handler),
 *     visible focus rings, and explicit ARIA labels on preview and lightbox controls.
 *
 * AI AGENT NOTES:
 *   - Keep all Google Street View key handling on the server proxy.
 *   - Alt text / fallback copy is user-facing - keep it accurate.
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { Loader2, Camera, MapPin, Maximize2, Building2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import { motion, AnimatePresence } from 'motion/react';

interface StreetViewCardProps {
  lat: number;
  lng: number;
  propertyId?: string;
  heading?: number;
  pitch?: number;
  fov?: number;
  className?: string;
}

export const StreetViewCard: React.FC<StreetViewCardProps> = ({
  lat,
  lng,
  propertyId,
  heading = 0,
  pitch = 0,
  fov = 90,
  className
}) => {
  const [loading, setLoading] = useState(true);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const checkAvailability = async () => {
      // Validate coordinates (EPSG:4326 & Null-Island guard)
      if (
        isNaN(lat) ||
        isNaN(lng) ||
        (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) ||
        Math.abs(lat) > 90 ||
        Math.abs(lng) > 180
      ) {
        setAvailable(false);
        setLoading(false);
        return;
      }

      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/property/streetview-availability?lat=${lat}&lng=${lng}`);
        if (!res.ok) throw new Error('Availability check failed');
        const data = await res.json();
        
        if (data.available) {
          setAvailable(true);
          setSrc(`/api/streetview/static?lat=${lat}&lng=${lng}&heading=${heading}&pitch=${pitch}&fov=${fov}${propertyId ? `&propertyId=${propertyId}` : ''}`);
        } else {
          setAvailable(false);
          setLoading(false);
        }
      } catch (err: any) {
        setAvailable(false);
        setError(err.message);
        setLoading(false);
      }
    };

    checkAvailability();
  }, [lat, lng, heading, pitch, fov, propertyId]);

  const handleImageLoad = () => {
    setLoading(false);
  };

  const handleImageError = () => {
    setAvailable(false);
    setLoading(false);
  };

  return (
    <>
    <div
      role={available ? "button" : undefined}
      tabIndex={available ? 0 : undefined}
      aria-label={available ? "Expand Street View preview" : "Street View preview"}
      className={cn(
        "relative group overflow-hidden rounded-xl bg-surface-100 border border-surface-200 aspect-video cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-2",
        className
      )}
      onClick={() => { if (available) setExpanded(true); }}
      onKeyDown={(e) => {
        if (available && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          setExpanded(true);
        }
      }}
    >
      <AnimatePresence mode="wait">
        {loading && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-surface-50/80 backdrop-blur-sm"
          >
            <Loader2 className="w-6 h-6 animate-spin text-primary-500 mb-2" />
            <span className="text-[10px] font-bold text-surface-400 uppercase tracking-widest">Scanning Frontage</span>
          </motion.div>
        )}
      </AnimatePresence>

      {!available && !loading ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center bg-surface-100 dark:bg-surface-800/60">
          <div className="w-10 h-10 rounded-full bg-surface-200 dark:bg-surface-700 flex items-center justify-center mb-2">
             <Camera className="w-5 h-5 text-surface-400" />
          </div>
          <h4 className="text-xs font-bold text-surface-900 dark:text-surface-100 mb-0.5">Street View Unavailable</h4>
          <p className="text-[11px] text-surface-500 mb-3 max-w-[220px]">No panoramic imagery collected for this parcel frontage.</p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 px-3 text-xs font-semibold text-primary-600 dark:text-primary-400 border-primary-500/30 hover:bg-primary-500/10 flex items-center gap-1.5 cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              window.dispatchEvent(new CustomEvent('capewise:map:pitch-3d', { detail: { coordinates: [lng, lat] } }));
            }}
          >
            <Building2 className="w-3.5 h-3.5 text-primary-500" />
            <span>Pitch 3D View (45° Massing)</span>
          </Button>
        </div>
      ) : available && src ? (
        <>
          <img 
            src={src} 
            alt="Street View" 
            className={cn("w-full h-full object-cover transition-transform duration-700 group-hover:scale-105", loading ? "opacity-0" : "opacity-100")}
            onLoad={handleImageLoad}
            onError={handleImageError}
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-end p-4">
             <div className="flex items-center justify-between w-full">
                <div className="flex items-center gap-2">
                   <div className="p-1.5 bg-white/20 backdrop-blur-md rounded border border-white/30">
                      <MapPin className="w-3.5 h-3.5 text-white" />
                   </div>
                   <span className="text-[10px] font-bold text-white uppercase tracking-wider">Property POV (Click to Expand)</span>
                </div>
                <Button 
                  size="icon" 
                  variant="ghost" 
                  aria-label="Expand Street View preview"
                  title="Expand Street View preview"
                  className="h-8 w-8 text-white hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-focus-ring"
                  onClick={(e) => { e.stopPropagation(); setExpanded(true); }}
                >
                   <Maximize2 className="h-4 w-4" />
                </Button>
             </div>
          </div>
        </>
      ) : null}
    </div>

    {/* Immersive Lightbox Modal Container */}
    <AnimatePresence>
      {expanded && src && (
        <motion.div
          key="streetview-lightbox"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-modal flex items-center justify-center bg-black/95 backdrop-blur-md p-6 pointer-events-auto cursor-default"
          onClick={() => setExpanded(false)}
        >
          <motion.div 
            initial={{ scale: 0.95, y: 15 }}
            animate={{ scale: 1, y: 0 }}
            exit={{ scale: 0.95, y: 15 }}
            className="relative max-w-4xl w-full bg-surface-950 border border-surface-800 rounded-2xl overflow-hidden shadow-2xl p-2"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between p-4 border-b border-surface-800 text-white">
              <div className="flex items-center gap-2">
                <Camera className="w-5 h-5 text-primary-400" />
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-widest text-surface-100">Ground-Level Visual Reference</h3>
                  <p className="text-[10.5px] text-surface-400 font-mono">Lat: {lat.toFixed(6)}, Lng: {lng.toFixed(6)}</p>
                </div>
              </div>
              <button 
                type="button"
                aria-label="Close Street View preview"
                onClick={() => setExpanded(false)}
                className="px-3 py-1 bg-surface-800 hover:bg-surface-700 hover:text-white rounded-lg transition-colors text-xs font-bold text-surface-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                ✕ Close Preview
              </button>
            </div>

            {/* Img Body */}
            <div className="aspect-video relative bg-black flex items-center justify-center overflow-hidden">
              <img 
                src={`${src}&size=1024x768`} // Upgrade size for maximum detail
                alt="Expanded Street View" 
                className="w-full h-full object-contain rounded"
              />
            </div>

            {/* Footer detail */}
            <div className="p-3 bg-surface-900 text-center text-[10px] text-surface-500 border-t border-surface-800 uppercase tracking-wider font-semibold">
              🛰️ Authorized static panoramas proxied securely via CoCT municipal registries
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
    </>
  );
};
