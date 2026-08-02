import React, { useEffect, useState, useMemo } from 'react';
import { Loader2, MapPin, Star, Bus, GraduationCap, Hospital, ShoppingBag, Utensils, Info } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { cn } from '@/lib/utils';

interface GoogleNearbyPlacesProps {
  location: { lat: number; lng: number };
  radius?: number;
}

export const GoogleNearbyPlaces: React.FC<GoogleNearbyPlacesProps> = ({ location, radius = 1000 }) => {
  const [places, setPlaces] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);

  useEffect(() => {
    if (!location) return;

    const fetchPlaces = async () => {
      setIsLoading(true);
      try {
        const response = await fetch('/api/maps/placesNearby', {
           method: 'POST',
           headers: { 'Content-Type': 'application/json' },
           body: JSON.stringify({
               locationRestriction: {
                   circle: {
                       center: { latitude: location.lat, longitude: location.lng },
                       radius
                   }
               }
           })
         });
        const data = await response.json();
        setPlaces(data.places || []);
      } catch (error) {
        console.error('Nearby Places Error:', error);
      } finally {
        setIsLoading(false);
      }
    };

    fetchPlaces();
  }, [location, radius]);

  const categories = useMemo(() => {
    const groups: Record<string, { label: string; icon: any; color: string; count: number }> = {
      transit: { label: 'Transit', icon: Bus, color: 'text-blue-500', count: 0 },
      school: { label: 'Education', icon: GraduationCap, color: 'text-indigo-500', count: 0 },
      health: { label: 'Health', icon: Hospital, color: 'text-rose-500', count: 0 },
      retail: { label: 'Retail', icon: ShoppingBag, color: 'text-amber-500', count: 0 },
      food: { label: 'Dining', icon: Utensils, color: 'text-emerald-500', count: 0 },
      other: { label: 'Other', icon: MapPin, color: 'text-surface-400', count: 0 }
    };

    places.forEach(p => {
      const type = p.primaryType || '';
      if (type.includes('transit_station') || type.includes('bus_stop') || type.includes('subway_station')) {
        groups.transit.count++;
      } else if (type.includes('school') || type.includes('university')) {
        groups.school.count++;
      } else if (type.includes('hospital') || type.includes('doctor') || type.includes('pharmacy')) {
        groups.health.count++;
      } else if (type.includes('store') || type.includes('shopping_mall')) {
        groups.retail.count++;
      } else if (type.includes('restaurant') || type.includes('cafe')) {
        groups.food.count++;
      } else {
        groups.other.count++;
      }
    });

    return Object.entries(groups).filter(([_, v]) => v.count > 0);
  }, [places]);

  const filteredPlaces = useMemo(() => {
    if (!selectedCategory) return places;
    return places.filter(p => {
       const type = p.primaryType || '';
       if (selectedCategory === 'transit') return type.includes('transit') || type.includes('bus') || type.includes('subway');
       if (selectedCategory === 'school') return type.includes('school') || type.includes('university');
       if (selectedCategory === 'health') return type.includes('hospital') || type.includes('doctor') || type.includes('pharmacy');
       if (selectedCategory === 'retail') return type.includes('store') || type.includes('shopping_mall');
       if (selectedCategory === 'food') return type.includes('restaurant') || type.includes('cafe');
       return !['transit', 'school', 'health', 'retail', 'food'].some(cat => type.includes(cat));
    });
  }, [places, selectedCategory]);

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center py-12 gap-3">
        <Loader2 className="w-6 h-6 animate-spin text-indigo-500" />
        <p className="text-xs text-surface-400 animate-pulse font-medium">Scanning neighborhood amenities...</p>
      </div>
    );
  }

  if (places.length === 0) {
    return (
      <Card className="p-8 border-2 border-dashed border-surface-200 flex flex-col items-center justify-center text-center">
         <div className="bg-surface-50 p-3 rounded-full mb-3">
           <MapPin className="h-6 w-6 text-surface-300" />
         </div>
         <h4 className="text-sm font-semibold text-surface-900">No POIs Found</h4>
         <p className="text-xs text-surface-500 mt-1 max-w-[200px]">No major amenities detected within {radius}m of this location.</p>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        <button 
          onClick={() => setSelectedCategory(null)}
          className={cn(
            "px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider transition-all border",
            !selectedCategory ? "bg-indigo-600 text-white border-indigo-600 shadow-md scale-105" : "bg-white text-surface-500 border-surface-100 hover:border-surface-300"
          )}
        >
          All ({places.length})
        </button>
        {categories.map(([key, cat]) => (
          <button 
            key={key}
            onClick={() => setSelectedCategory(key)}
            className={cn(
               "px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider transition-all border flex items-center gap-1.5",
               selectedCategory === key ? "bg-indigo-600 text-white border-indigo-600 shadow-md scale-105" : "bg-white text-surface-500 border-surface-100 hover:border-surface-300"
            )}
          >
            <cat.icon className={cn("h-3 w-3", selectedCategory === key ? "text-white" : cat.color)} />
            {cat.label} ({cat.count})
          </button>
        ))}
      </div>

      <div className="grid gap-2">
        {filteredPlaces.slice(0, 15).map((place) => (
          <div key={place.id} className="group bg-white p-3 rounded-xl border border-surface-100 hover:border-indigo-100 hover:shadow-sm transition-all flex items-start gap-3">
            <div className="p-2 rounded-lg bg-surface-50 text-surface-400 group-hover:bg-indigo-50 group-hover:text-indigo-500 transition-colors">
               <MapPin className="w-4 h-4" />
            </div>
            <div className="flex-1 min-w-0">
               <div className="flex items-center justify-between gap-2">
                 <p className="text-xs font-bold text-surface-900 truncate tracking-tight">{place.displayName?.text}</p>
                 {place.rating && (
                   <div className="flex items-center gap-0.5 text-amber-500 font-bold text-[10px] shrink-0 bg-amber-50 px-1.5 py-0.5 rounded">
                     <Star className="w-2.5 h-2.5 fill-current" />
                     {place.rating.toFixed(1)}
                   </div>
                 )}
               </div>
               <p className="text-[10px] text-surface-500 truncate mt-0.5">{place.formattedAddress}</p>
               <div className="flex items-center gap-2 mt-1.5">
                  <span className="text-[9px] font-extrabold uppercase text-indigo-400 tracking-tighter">
                    {place.primaryType?.replace('_', ' ')}
                  </span>
                  {place.userRatingCount > 0 && (
                    <span className="text-[9px] text-surface-300">
                      ({place.userRatingCount} reviews)
                    </span>
                  )}
               </div>
            </div>
          </div>
        ))}

        {filteredPlaces.length > 15 && (
           <p className="text-[10px] text-surface-400 text-center font-medium py-2">
             + {filteredPlaces.length - 15} more amenities nearby
           </p>
        )}
      </div>

      <div className="bg-indigo-50/50 p-4 rounded-xl border border-indigo-100/50 flex items-start gap-3">
         <Info className="h-4 w-4 text-indigo-400 shrink-0 mt-0.5" />
         <p className="text-[10px] leading-relaxed text-indigo-700/80 italic">
           Amenities are enriched via Google Places (New). Ratings match local crowd-sourced data as of today. 
           Proximity metrics can influence property yield and lifestyle indices.
         </p>
      </div>
    </div>
  );
};

