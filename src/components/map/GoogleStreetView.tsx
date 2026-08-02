import React from 'react';

interface GoogleStreetViewProps {
  location: { lat: number; lng: number };
  className?: string;
}

export const GoogleStreetView: React.FC<GoogleStreetViewProps> = ({ location, className }) => {
  return (
    <div className={`relative bg-surface-200 overflow-hidden ${className || ''}`}>
       <img 
          src={`/api/streetview/static?lat=${location.lat}&lng=${location.lng}&size=600x400`}
          onError={(e) => {
            e.currentTarget.src = "https://images.unsplash.com/photo-1568605114967-8130f3a36994?w=500&h=300&fit=crop";
          }}
          alt="Street View / Property Context"
          className="absolute inset-0 w-full h-full object-cover"
       />
       <div className="absolute bottom-2 right-2 bg-black/60 backdrop-blur-md text-white text-[9px] font-medium px-2 py-0.5 rounded shadow-sm">
          Street View
       </div>
       <div className="absolute inset-0 shadow-[inset_0_0_0_1px_rgba(0,0,0,0.1)] pointer-events-none rounded-lg"></div>
    </div>
  );
};
