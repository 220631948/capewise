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
 *   - 2026-11-07: Refined Spatial Studio refactor: eliminated dark:bg-surface-100 bright inversion, applied adaptive glassmorphism, 44px min touch targets on expand and close controls, tabular-nums mono coordinate telemetry, and token safety.
 *   - The availability check runs on every deps change (lat/lng/heading/
 *     pitch/fov/propertyId).
 *   - Image load/error handlers drive the available-state transitions.
 *   - The expanded view appends &size=1024x768 to the same static URL.
 *   - The unavailable state is a Camera-icon card, not an error toast.
 *   - 2026-09-09: Added EPSG:4326 coordinate validation and Null-Island [0,0] guard before dispatching availability checks.
 *   - Palette a11y: Added keyboard interaction (role="button", tabIndex, Enter/Space key handler),
 *     visible focus rings, and explicit ARIA labels on preview and lightbox controls.
 *   - 2026-10-28 (B3): reverted the neutral-* pin to auto-flipping surface-* chrome
 *     (neutral has no @theme entry and cannot flip; surface-50/100 are the light end).
 *   - 2026-10-26: Normalized lightbox modal to neutral-900 / border-neutral-800 to prevent dark-mode white inversion.
 *
 * AI AGENT NOTES:
 *   - Keep all Google Street View key handling on the server proxy.
 *   - Alt text / fallback copy is user-facing - keep it accurate.
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { Loader2, Camera, MapPin, Maximize2, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { motion, AnimatePresence } from 'motion/react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/Dialog';
import { fetchWithAuthRetry } from '@/utils/apiConfig';
import { useAuthenticatedImageUrl } from '@/hooks/useAuthenticatedImageUrl';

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

  const { objectUrl: previewObjectUrl, error: previewImageError } = useAuthenticatedImageUrl(
    available ? src : null,
  );
  const { objectUrl: expandedObjectUrl } = useAuthenticatedImageUrl(
    expanded && src ? `${src}&size=1024x768` : null,
    { fallbackUrl: previewObjectUrl },
  );

  useEffect(() => {
    if (previewImageError) {
      setAvailable(false);
      setLoading(false);
    }
  }, [previewImageError]);

  useEffect(() => {
    let cancelled = false;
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
        setSrc(null);
        setLoading(false);
        return;
      }

      setLoading(true);
      setError(null);
      try {
        const res = await fetchWithAuthRetry(`/api/property/streetview-availability?lat=${lat}&lng=${lng}`);
        if (cancelled) return;
        if (!res.ok) throw new Error('Availability check failed');
        const data = await res.json();
        if (cancelled) return;
        
        if (data.available) {
          setAvailable(true);
          setSrc(`/api/streetview/static?lat=${lat}&lng=${lng}&heading=${heading}&pitch=${pitch}&fov=${fov}${propertyId ? `&propertyId=${propertyId}` : ''}`);
        } else {
          setAvailable(false);
          setSrc(null);
          setLoading(false);
        }
      } catch (err: any) {
        if (cancelled) return;
        setAvailable(false);
        setSrc(null);
        setError(err.message);
        setLoading(false);
      }
    };

    checkAvailability();
    return () => {
      cancelled = true;
    };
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
      className={cn(
        "relative block w-full p-0 text-left group overflow-hidden rounded-xl bg-surface-100 border border-surface-200 aspect-video",
        className
      )}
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
        <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
          <div className="w-12 h-12 rounded-full bg-surface-200 flex items-center justify-center mb-3">
             <Camera className="w-6 h-6 text-surface-400" />
          </div>
          <h4 className="text-sm font-bold text-surface-900 mb-1">Street View Unavailable</h4>
          <p className="text-xs text-surface-500">No panoramic data collected for this exact coordinate.</p>
        </div>
      ) : available && previewObjectUrl ? (
        <>
          <img 
            src={previewObjectUrl} 
            alt="Street View" 
            className={cn("w-full h-full object-cover transition-transform duration-700", loading ? "opacity-0" : "opacity-100")}
            onLoad={handleImageLoad}
            onError={handleImageError}
          />
          <button
            type="button"
            aria-label="Expand Street View preview"
            className="absolute inset-0 bg-linear-to-t from-surface-900/85 via-surface-900/30 to-transparent reveal-on-hover-or-focus flex items-end p-4 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring"
            onClick={() => setExpanded(true)}
          >
             <span className="flex items-center justify-between w-full">
                <span className="flex items-center gap-2">
                   <span className="p-1.5 bg-surface-900/80 backdrop-blur-md rounded-lg border border-surface-700/60 shadow-sm">
                      <MapPin className="w-3.5 h-3.5 text-primary-400" aria-hidden="true" />
                   </span>
                   <span className="text-[10px] font-bold text-surface-100 uppercase tracking-wider">Property POV (Click to Expand)</span>
                </span>
                <span
                  aria-hidden="true"
                  className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center bg-surface-900/60 group-hover:bg-surface-900/80 text-surface-100 border border-surface-700/60 backdrop-blur-md transition-colors"
                >
                   <Maximize2 className="h-4 w-4" />
                </span>
             </span>
          </button>
        </>
      ) : null}
    </div>

    {/* Immersive Lightbox Modal Container */}
    <Dialog open={Boolean(expanded && src)} onOpenChange={(open) => { if (!open) setExpanded(false); }}>
      <DialogContent
        size="4xl"
        hideCloseButton
        aria-label="Ground-Level Visual Reference"
        className="bg-surface-50 dark:bg-surface-900 border-surface-200/70 dark:border-surface-700/60 rounded-2xl overflow-hidden shadow-2xl p-2.5 gap-0"
      >
        {/* Header */}
        <div className="flex items-center justify-between p-3.5 sm:p-4 border-b border-surface-200/70 dark:border-surface-700/60 text-surface-900 dark:text-surface-100">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-primary-500/10 border border-primary-500/30 rounded-xl">
              <Camera className="w-5 h-5 text-primary-600 dark:text-primary-400" />
            </div>
            <div>
              <DialogTitle className="text-xs font-bold uppercase tracking-wider text-surface-900 dark:text-surface-100">
                Ground-Level Visual Reference
              </DialogTitle>
              <DialogDescription className="text-[11px] text-surface-500 tabular-nums font-mono mt-0.5">
                Lat: {lat.toFixed(6)}, Lng: {lng.toFixed(6)}
              </DialogDescription>
            </div>
          </div>
          </div>







            <div className="flex items-center justify-between p-3.5 sm:p-4 border-b border-surface-200/70 dark:border-surface-700/60 text-surface-900 dark:text-surface-100">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-primary-500/10 border border-primary-500/30 rounded-xl">
                  <Camera className="w-5 h-5 text-primary-600 dark:text-primary-400" />
                </div>
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-surface-900 dark:text-surface-100">Ground-Level Visual Reference</h3>
                  <p className="text-[11px] text-surface-500 tabular-nums font-mono mt-0.5">Lat: {lat.toFixed(6)}, Lng: {lng.toFixed(6)}</p>
                </div>
              </div>
          </div>
              <button 
                type="button"
                aria-label="Close Preview — Street View"
                onClick={() => setExpanded(false)}
                className="min-h-[44px] px-4 bg-surface-100 dark:bg-surface-800 hover:bg-surface-200 dark:hover:bg-surface-700 text-surface-700 dark:text-surface-200 border border-surface-200/70 dark:border-surface-700/60 rounded-xl transition-colors text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" /> Close Preview
          </button>

        {/* Img Body */}
        <div className="aspect-video relative bg-surface-900 flex items-center justify-center overflow-hidden rounded-xl border border-surface-200/50 dark:border-surface-800">
          {(expandedObjectUrl || previewObjectUrl) && (
            <img 
              src={expandedObjectUrl || previewObjectUrl || undefined}
              alt="Expanded Street View" 
              className="w-full h-full object-contain"
            />
          )}
        </div>

        {/* Footer detail */}
        <div className="p-3 bg-surface-100/70 dark:bg-surface-900/90 text-center text-[10px] text-surface-500 border-t border-surface-200/70 dark:border-surface-700/60 uppercase tracking-wider font-semibold font-mono">
          Authorized static panoramas proxied securely via CoCT municipal registries
        </div>
      </DialogContent>
    </Dialog>
    </>
  );
};
