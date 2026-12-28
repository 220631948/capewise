/**
 * ============================================================
 * FILE: src/components/map/GoogleNearbyPlaces.tsx
 * PURPOSE:
 *   Renders nearby places (from the Google Places API) as markers around a
 *   location on the map. Supports category filtering and popup interaction with
 *   individual nearby places.
 *
 * RESPONSIBILITIES:
 *   - Fetch/display nearby places for a coordinate
 *   - Render place markers on the map
 *   - Surface place details in popups
 *
 * ARCHITECTURE ROLE:
 *   Places-layer provider inside the map, fed by the Google Places backend.
 *
 * KEY ELEMENTS:
 *   - GoogleNearbyPlaces component
 *   - Places category/type filter
 *   - Marker rendering
 *
 * DEPENDENCIES:
 *   - React
 *   - MapLibre/react-map-gl markers
 *   - Google Places API client (backend proxy)
 *
 * DATA FLOW:
 *   Input:
 *     Center coordinates, category filter.
 *   Output:
 *     Place markers + popup details.
 *
 * CHANGE NOTES:
 *   - Results are proxy-served; no API key exposed client-side.
 *
 * AI AGENT NOTES:
 *   - Debounce nearby queries on pan to avoid request storms.
 * ============================================================
 */
import React, { useEffect, useState, useMemo, useCallback } from 'react';
import {
  AlertTriangle,
  Bus,
  GraduationCap,
  Hospital,
  Info,
  Loader2,
  MapPin,
  RefreshCw,
  ShoppingBag,
  Star,
  Utensils,
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { cn } from '@/lib/utils';
import { fetchWithAuthRetry } from '@/utils/apiConfig';
import {
  classifyGooglePlaceCategory,
  type GooglePlaceCategoryKey,
} from '@/lib/osint/poiTaxonomy';
import {
  parseOsintErrorResponse,
  type OsintStatus,
} from '@/lib/osint/reliabilityEnvelope';

interface NearbyPlaceItem {
  id: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  primaryType?: string;
  types?: string[];
  rating?: number;
  userRatingCount?: number;
}

export type NearbyPlaceCategoryKey = GooglePlaceCategoryKey;

export function classifyNearbyPlaceCategory(primaryType?: string | null): NearbyPlaceCategoryKey {
  return classifyGooglePlaceCategory(primaryType);
}

interface GoogleNearbyPlacesProps {
  location: { lat: number; lng: number };
  radius?: number;
}

export const GoogleNearbyPlaces: React.FC<GoogleNearbyPlacesProps> = ({ location, radius = 1000 }) => {
  const [places, setPlaces] = useState<NearbyPlaceItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [feedStatus, setFeedStatus] = useState<OsintStatus>('ok');
  const [outageMessage, setOutageMessage] = useState<string | null>(null);
  const [reloadCount, setReloadCount] = useState(0);
  const [selectedCategory, setSelectedCategory] = useState<GooglePlaceCategoryKey | null>(null);

  const handleRetry = useCallback(() => {
    setReloadCount((prev) => prev + 1);
  }, []);

  useEffect(() => {
    if (!location) return;
    let active = true;

    const fetchPlaces = async () => {
      setIsLoading(true);
      setOutageMessage(null);
      try {
        const response = await fetchWithAuthRetry('/api/maps/placesNearby', {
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

        let data: Record<string, unknown> = {};
        try {
          data = (await response.json()) as Record<string, unknown>;
        } catch {
          data = {};
        }

        if (!active) return;

        const parsed = parseOsintErrorResponse(
          response,
          data,
          'Nearby places service is currently unavailable. Please try again later.'
        );

        if (parsed.status === 'unavailable') {
          setFeedStatus('unavailable');
          setOutageMessage(
            parsed.errorMessage || 'Nearby places service is currently unavailable.'
          );
          setPlaces([]);
          return;
        }

        const nextPlaces = Array.isArray(data.places) ? (data.places as NearbyPlaceItem[]) : [];
        setPlaces(nextPlaces);
        setFeedStatus(nextPlaces.length > 0 ? parsed.status : 'empty');
      } catch (error) {
        if (!active) return;
        console.error('Nearby Places Error:', error);
        setFeedStatus('unavailable');
        setOutageMessage('Unable to reach the nearby places service right now.');
        setPlaces([]);
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    };

    fetchPlaces();
    return () => {
      active = false;
    };
  }, [location, radius, reloadCount]);

  const categories = useMemo(() => {
    const groups: Record<
      GooglePlaceCategoryKey,
      { label: string; icon: React.ComponentType<{ className?: string }>; color: string; count: number }
    > = {
      transit: { label: 'Transit', icon: Bus, color: 'text-primary-500', count: 0 },
      school: { label: 'Education', icon: GraduationCap, color: 'text-primary-500', count: 0 },
      health: { label: 'Health', icon: Hospital, color: 'text-state-error', count: 0 },
      retail: { label: 'Retail', icon: ShoppingBag, color: 'text-state-warning', count: 0 },
      food: { label: 'Dining', icon: Utensils, color: 'text-state-success', count: 0 },
      other: { label: 'Other', icon: MapPin, color: 'text-surface-400', count: 0 }
    };

    places.forEach((p) => {
      const key = classifyGooglePlaceCategory(p.primaryType, p.types);
      groups[key].count++;
    });

    return (Object.entries(groups) as Array<[GooglePlaceCategoryKey, (typeof groups)[GooglePlaceCategoryKey]]>).filter(
      ([, v]) => v.count > 0
    );
  }, [places]);

  const filteredPlaces = useMemo(() => {
    if (!selectedCategory) return places;
    return places.filter(
      (p) => classifyGooglePlaceCategory(p.primaryType, p.types) === selectedCategory
    );
  }, [places, selectedCategory]);

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center py-12 gap-3">
        <Loader2 className="w-6 h-6 animate-spin text-primary-500" />
        <p className="text-xs text-surface-400 animate-pulse font-medium">Scanning neighborhood amenities...</p>
      </div>
    );
  }

  if (feedStatus === 'unavailable') {
    return (
      <Card
        role="alert"
        className="p-6 border border-state-warning/30 bg-state-warning-bg flex flex-col items-center justify-center text-center gap-3"
      >
        <div className="bg-elevated p-3 rounded-full border border-state-warning/30">
          <AlertTriangle className="h-5 w-5 text-state-warning" />
        </div>
        <div>
          <h4 className="text-sm font-semibold text-fg-primary">
            Nearby Places Unavailable
          </h4>
          <p className="text-xs text-surface-600 dark:text-surface-300 mt-1 max-w-[280px]">
            {outageMessage || 'Live nearby amenities could not be loaded right now.'}
          </p>
        </div>
        <button
          type="button"
          onClick={handleRetry}
          className="focus-ring inline-flex items-center gap-1.5 min-h-8 px-3 py-1.5 rounded-lg text-xs font-semibold bg-elevated text-fg-primary border border-border-default hover:border-primary-500 transition-colors"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </button>
      </Card>
    );
  }

  if (places.length === 0) {
    return (
      <Card className="p-8 border-2 border-dashed border-border-default bg-elevated/50 flex flex-col items-center justify-center text-center">
         <div className="bg-muted p-3 rounded-full mb-3">
           <MapPin className="h-6 w-6 text-surface-400" />
         </div>
         <h4 className="text-sm font-semibold text-fg-primary">No POIs Found</h4>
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
            "min-h-6 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider transition-[color,background-color,border-color,opacity,transform] border",
            !selectedCategory ? "bg-primary-500 text-white border-primary-500 shadow-md scale-105" : "bg-elevated text-surface-500 border-border-default hover:border-surface-300"
          )}
        >
          All ({places.length})
        </button>
        {categories.map(([key, cat]) => (
          <button 
            key={key}
            onClick={() => setSelectedCategory(key)}
            className={cn(
               "min-h-6 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider transition-[color,background-color,border-color,opacity,transform] border flex items-center gap-1.5",
               selectedCategory === key ? "bg-primary-500 text-white border-primary-500 shadow-md scale-105" : "bg-elevated text-surface-500 border-border-default hover:border-surface-300"
            )}
          >
            <cat.icon className={cn("h-3 w-3", selectedCategory === key ? "text-white" : cat.color)} />
            {cat.label} ({cat.count})
          </button>
        ))}
      </div>

      <div className="grid gap-2">
        {filteredPlaces.slice(0, 15).map((place) => (
          <div key={place.id} className="group bg-elevated/60 p-3 rounded-xl border border-border-default hover:border-primary-500/30 hover:shadow-sm transition-[color,background-color,border-color,opacity,transform] flex items-start gap-3">
            <div className="p-2 rounded-lg bg-muted text-surface-400 group-hover:bg-primary-500/10 group-hover:text-primary-500 transition-colors">
               <MapPin className="w-4 h-4" />
            </div>
            <div className="flex-1 min-w-0">
               <div className="flex items-center justify-between gap-2">
                 <p className="text-xs font-bold text-fg-primary truncate tracking-tight">{place.displayName?.text}</p>
                 {place.rating && (
                   <div className="flex items-center gap-0.5 text-state-warning font-bold text-[10px] shrink-0 bg-state-warning-bg px-1.5 py-0.5 rounded">
                     <Star className="w-2.5 h-2.5 fill-current" />
                     {place.rating.toFixed(1)}
                   </div>
                 )}
               </div>
               <p className="text-[10px] text-surface-500 truncate mt-0.5">{place.formattedAddress}</p>
               <div className="flex items-center gap-2 mt-1.5">
                  <span className="text-caption font-extrabold uppercase text-primary-400 tracking-tighter">
                    {place.primaryType?.replace('_', ' ')}
                  </span>
                  {place.userRatingCount > 0 && (
                    <span className="text-caption text-surface-400 font-mono">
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

      <div className="bg-primary-500/10 p-4 rounded-xl border border-primary-500/20 flex items-start gap-3">
         <Info className="h-4 w-4 text-primary-400 shrink-0 mt-0.5" />
         <p className="text-[10px] leading-relaxed text-primary-300 italic">
           Amenities are enriched via Google Places (New). Ratings match local crowd-sourced data as of today. 
           Proximity metrics can influence property yield and lifestyle indices.
         </p>
      </div>
    </div>
  );
};

