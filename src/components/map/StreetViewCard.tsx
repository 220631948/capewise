import React, { useState, useEffect } from 'react';
import { Loader2, Camera, MapPin, Maximize2 } from 'lucide-react';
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
    <div className={cn("relative group overflow-hidden rounded-xl bg-surface-100 border border-surface-200 aspect-video cursor-pointer", className)} onClick={() => { if (available) setExpanded(true); }}>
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
                  className="h-8 w-8 text-white hover:bg-white/20"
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
          className="fixed inset-0 z-[999] flex items-center justify-center bg-black/95 backdrop-blur-md p-6 pointer-events-auto cursor-default"
          onClick={() => setExpanded(false)}
        >
          <motion.div 
            initial={{ scale: 0.95, y: 15 }}
            animate={{ scale: 1, y: 0 }}
            exit={{ scale: 0.95, y: 15 }}
            className="relative max-w-4xl w-full bg-zinc-950 border border-zinc-800 rounded-2xl overflow-hidden shadow-2xl p-2"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between p-4 border-b border-zinc-800 text-white">
              <div className="flex items-center gap-2">
                <Camera className="w-5 h-5 text-indigo-400" />
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-widest text-zinc-100">Ground-Level Visual Reference</h3>
                  <p className="text-[10.5px] text-zinc-400 font-mono">Lat: {lat.toFixed(6)}, Lng: {lng.toFixed(6)}</p>
                </div>
              </div>
              <button 
                onClick={() => setExpanded(false)}
                className="px-3 py-1 bg-zinc-800 hover:bg-zinc-700 hover:text-white rounded-lg transition-colors text-xs font-bold text-zinc-300"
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
            <div className="p-3 bg-zinc-900 text-center text-[10px] text-zinc-500 border-t border-zinc-800 uppercase tracking-wider font-semibold">
              🛰️ Authorized static panoramas proxied securely via CoCT municipal registries
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
    </>
  );
};
