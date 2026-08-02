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
              <Camera className="h-4 w-4 text-indigo-400" />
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
