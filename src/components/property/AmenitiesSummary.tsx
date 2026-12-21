/**
 * ============================================================
 * FILE: src/components/property/AmenitiesSummary.tsx
 * PURPOSE:
 *   Lists nearby amenities within a 1km radius of a property
 *   location. Fetches places from the /api/maps/placesNearby proxy
 *   and displays up to five with type-derived icons.
 *
 * RESPONSIBILITIES:
 *   - Fetch nearby places on location change
 *   - Render up to 5 amenities with icon based on primaryType
 *   - Show loading, error, and empty states
 *
 * ARCHITECTURE ROLE:
 *   Data-fetching presentational component inside the neighborhood
 *   profile stack; consumes the maps API proxy for POI data.
 *
 * KEY ELEMENTS:
 *   - AmenitiesSummary component (props: location)
 *   - fetchAmenities: /api/maps/placesNearby POST with 1km circle
 *
 * DEPENDENCIES:
 *   - lucide-react icons for amenity categories
 *
 * DATA FLOW:
 *   Input:
 *     location ({ lat, lng } | null)
 *   Output:
 *     amenities state rendered as list items
 *
 * CHANGE NOTES:
 *   - Returns null when location is not provided
 *   - Icon selection is a best-effort mapping of primaryType
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { Coffee, GraduationCap, Train, Stethoscope, ShoppingBag, Loader2, AlertCircle } from 'lucide-react';

interface AmenitiesSummaryProps {
  location: { lat: number, lng: number } | null;
}

export const AmenitiesSummary: React.FC<AmenitiesSummaryProps> = ({ location }) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [amenities, setAmenities] = useState<any[]>([]);

  useEffect(() => {
    if (!location) return;
    
    const fetchAmenities = async () => {
      setLoading(true);
      setError('');
      try {
        const response = await fetch('/api/maps/placesNearby', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            locationRestriction: {
              circle: {
                center: { latitude: location.lat, longitude: location.lng },
                radius: 1000 // 1km radius
              }
            }
          })
        });

        if (!response.ok) {
          throw new Error('Failed to fetch nearby places');
        }

        const data = await response.json();
        setAmenities(data.places || []);
      } catch (err: any) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    };

    fetchAmenities();
  }, [location]);

  if (!location) return null;

  return (
    <div className="w-full">
       <div className="text-[10px] font-bold text-surface-400 uppercase tracking-widest mb-3">Nearby Amenities (1km)</div>
       
       {loading && (
         <div className="flex items-center justify-center py-4 opacity-50">
           <Loader2 className="w-5 h-5 text-primary-500 animate-spin" />
         </div>
       )}
       
       {error && (
         <div className="bg-state-error-bg text-state-error text-xs p-3 rounded-md flex items-start gap-2">
           <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
           {error}
         </div>
       )}

       {!loading && !error && amenities.length > 0 && (
          <div className="flex flex-col gap-2">
             {amenities.slice(0, 5).map((place, idx) => {
               // Determine icon based on primaryType
               let Icon = Coffee;
               if (place.primaryType?.includes('school')) Icon = GraduationCap;
               if (place.primaryType?.includes('transit') || place.primaryType?.includes('station')) Icon = Train;
               if (place.primaryType?.includes('hospital') || place.primaryType?.includes('clinic')) Icon = Stethoscope;
               if (place.primaryType?.includes('store') || place.primaryType?.includes('shop')) Icon = ShoppingBag;
               
               return (
                 <div key={place.id || idx} className="flex items-start gap-3 bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-700 p-2.5 rounded-lg shadow-sm">
                    <div className="bg-primary-50 p-2 rounded text-primary-600 shrink-0">
                       <Icon className="w-4 h-4" />
                    </div>
                    <div className="flex flex-col min-w-0">
                       <span className="text-xs font-semibold text-surface-900 dark:text-surface-50 truncate">{place.displayName?.text || place.name}</span>
                       <span className="text-[11px] text-surface-500 truncate mt-0.5 capitalize">{place.primaryType?.replace(/_/g, ' ')}</span>
                    </div>
                 </div>
               );
             })}
          </div>
       )}
       
       {!loading && !error && amenities.length === 0 && (
         <div className="text-center py-4 bg-surface-50 dark:bg-surface-900 rounded-lg border border-surface-200 dark:border-surface-700 text-xs text-surface-500">
           No prominent amenities found within 1km.
         </div>
       )}
    </div>
  );
};
