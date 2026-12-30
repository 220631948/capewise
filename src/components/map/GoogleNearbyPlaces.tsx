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
import React, { useEffect, useState, useMemo, useCallback, lazy, Suspense } from 'react';
import {
  AlertTriangle,
  Loader2,
  MapPin,
  Star,
  Bus,
  GraduationCap,
  Hospital,
  ShoppingBag,
  Utensils,
  Info,
  RefreshCw,
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { cn } from '@/lib/utils';
import { fetchWithAuthRetry } from '@/utils/apiConfig';
import type { GoogleMapPlaceMarker } from './GoogleMapsCanvas';

const GoogleMapsCanvas = lazy(() => import('./GoogleMapsCanvas'));

export type NearbyPlaceCategoryKey = 'transit' | 'school' | 'health' | 'retail' | 'food' | 'other';

export function classifyNearbyPlaceCategory(primaryType?: string | null): NearbyPlaceCategoryKey {
  const type = (primaryType || '').toLowerCase();
  if (
    type.includes('transit_station') ||
    type.includes('bus_stop') ||
    type.includes('subway_station')
  ) {
    return 'transit';
  }
  if (type.includes('school') || type.includes('university')) {
    return 'school';
  }
  if (type.includes('hospital') || type.includes('doctor') || type.includes('pharmacy')) {
    return 'health';
  }
  if (type.includes('store') || type.includes('shopping_mall')) {
    return 'retail';
  }
  if (type.includes('restaurant') || type.includes('cafe')) {
    return 'food';
  }
  return 'other';
}

interface GoogleNearbyPlacesProps {
  location: { lat: number; lng: number };
  radius?: number;
  /** Set true only when the parent view already renders a paired GoogleMapsCanvas. */
  hideEmbeddedMap?: boolean;
}

export const GoogleNearbyPlaces: React.FC<GoogleNearbyPlacesProps> = ({
  location,
  radius = 1000,
  hideEmbeddedMap = false,
}) => {
  const [places, setPlaces] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<NearbyPlaceCategoryKey | null>(null);
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  const handleRetry = useCallback(() => {
    setRetryToken((prev) => prev + 1);
  }, []);

  useEffect(() => {
    if (!location) return;

    let cancelled = false;

    const fetchPlaces = async () => {
      setIsLoading(true);
      setErrorMessage(null);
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

        let data: any = null;
        try {
          data = await response.json();
        } catch {
          data = null;
        }

        if (cancelled) return;

        if (!response.ok || data?.status === 'unavailable') {
          setPlaces([]);
          setErrorMessage(
            response.status === 503 || data?.status === 'unavailable'
              ? 'Nearby places service is currently unavailable. Please try again later.'
              : 'Unable to load nearby places right now. Please try again.'
          );
          return;
        }

        setPlaces(Array.isArray(data?.places) ? data.places : []);
      } catch (error) {
        if (cancelled) return;
        console.error('Nearby Places Error:', error);
        setPlaces([]);
        setErrorMessage('Unable to reach the nearby places service. Please try again later.');
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    fetchPlaces();

    return () => {
      cancelled = true;
    };
  }, [location, radius, retryToken]);

  const categories = useMemo(() => {
    const groups: Record<
      NearbyPlaceCategoryKey,
      { label: string; icon: any; color: string; count: number }
    > = {
      transit: { label: 'Transit', icon: Bus, color: 'text-primary-500', count: 0 },
      school: { label: 'Education', icon: GraduationCap, color: 'text-primary-500', count: 0 },
      health: { label: 'Health', icon: Hospital, color: 'text-state-error', count: 0 },
      retail: { label: 'Retail', icon: ShoppingBag, color: 'text-state-warning', count: 0 },
      food: { label: 'Dining', icon: Utensils, color: 'text-state-success', count: 0 },
      other: { label: 'Other', icon: MapPin, color: 'text-fg-secondary', count: 0 }
    };

    places.forEach((p) => {
      const categoryKey = classifyNearbyPlaceCategory(p.primaryType);
      groups[categoryKey].count++;
    });

    return (Object.entries(groups) as Array<
      [NearbyPlaceCategoryKey, { label: string; icon: any; color: string; count: number }]
    >).filter(([, v]) => v.count > 0);
  }, [places]);

  const filteredPlaces = useMemo(() => {
    if (!selectedCategory) return places;
    return places.filter((p) => classifyNearbyPlaceCategory(p.primaryType) === selectedCategory);
  }, [places, selectedCategory]);

  const mapMarkers = useMemo<GoogleMapPlaceMarker[]>(() => {
    return filteredPlaces
      .slice(0, 15)
      .filter((p) => typeof p.location?.latitude === 'number' && typeof p.location?.longitude === 'number')
      .map((p) => ({
        id: String(p.id || p.name || ''),
        name: String(p.displayName?.text || 'Place'),
        lat: p.location.latitude,
        lng: p.location.longitude,
        category: p.primaryType,
        rating: typeof p.rating === 'number' ? p.rating : null,
      }));
  }, [filteredPlaces]);

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center py-12 gap-3">
        <Loader2 className="w-6 h-6 animate-spin text-primary-500" />
        <p className="text-xs text-fg-secondary animate-pulse font-medium">Scanning neighborhood amenities...</p>
      </div>
    );
  }

  if (errorMessage) {
    return (
      <Card
        role="alert"
        className="p-8 border border-state-warning/40 bg-state-warning/10 flex flex-col items-center justify-center text-center gap-2"
      >
        <div className="bg-state-warning/15 p-3 rounded-full mb-1">
          <AlertTriangle className="h-6 w-6 text-state-warning" />
        </div>
        <h4 className="text-sm font-semibold text-fg-primary">Nearby Places Unavailable</h4>
        <p className="text-xs text-fg-secondary max-w-[260px]">{errorMessage}</p>
        <button
          type="button"
          onClick={handleRetry}
          className="mt-2 min-h-6 px-3 py-1.5 rounded-full text-[11px] font-semibold bg-elevated text-fg-primary border border-border-default hover:border-primary-500/40 focus-ring inline-flex items-center gap-1.5 transition-colors"
        >
          <RefreshCw className="h-3 w-3" />
          Try again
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
    <div className="space-y-4">
      {!hideEmbeddedMap && (
        <Suspense
          fallback={
            <div className="h-52 w-full rounded-xl border border-border-default bg-muted flex items-center justify-center">
              <Loader2 className="w-5 h-5 animate-spin text-primary-500" aria-hidden="true" />
            </div>
          }
        >
          <GoogleMapsCanvas
            center={location}
            zoom={15}
            mode="map"
            places={mapMarkers}
            selectedPlaceId={selectedPlaceId}
            onSelectPlace={setSelectedPlaceId}
            heightClassName="h-52"
            attributionScope="places"
          />
        </Suspense>
      )}

      <div className="flex flex-wrap gap-2">
        <button 
          onClick={() => setSelectedCategory(null)}
          className={cn(
            "min-h-6 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider transition-[color,background-color,border-color,opacity,transform] border",
            !selectedCategory ? "bg-primary-500 text-white border-primary-500 shadow-md scale-105" : "bg-elevated text-fg-secondary border-border-default hover:border-border-control"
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
               selectedCategory === key ? "bg-primary-500 text-white border-primary-500 shadow-md scale-105" : "bg-elevated text-fg-secondary border-border-default hover:border-border-control"
            )}
          >
            <cat.icon className={cn("h-3 w-3", selectedCategory === key ? "text-white" : cat.color)} />
            {cat.label} ({cat.count})
          </button>
        ))}
      </div>

      <div className="grid gap-2">
        {filteredPlaces.slice(0, 15).map((place) => {
          const isSelected = selectedPlaceId === place.id;
          return (
          <button
            type="button"
            key={place.id}
            onClick={() => setSelectedPlaceId(place.id)}
            className={cn(
              "w-full text-left group bg-elevated/60 p-3 rounded-xl border hover:border-primary-500/30 hover:shadow-sm transition-[color,background-color,border-color,opacity,transform] flex items-start gap-3 focus-ring cursor-pointer",
              isSelected ? "border-primary-500 bg-primary-500/5" : "border-border-default"
            )}
          >
            <div className="p-2 rounded-lg bg-muted text-fg-secondary group-hover:bg-primary-500/10 group-hover:text-primary-500 transition-colors">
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
               <p className="text-[10px] text-fg-secondary truncate mt-0.5">{place.formattedAddress}</p>
               <div className="flex items-center gap-2 mt-1.5">
                  <span className="text-caption font-extrabold uppercase text-primary-400 tracking-tighter">
                    {place.primaryType?.replace('_', ' ')}
                  </span>
                  {place.userRatingCount > 0 && (
                    <span className="text-caption text-fg-secondary font-mono">
                      ({place.userRatingCount} reviews)
                    </span>
                  )}
               </div>
            </div>
          </button>
          );
        })}

        {filteredPlaces.length > 15 && (
           <p className="text-[10px] text-fg-secondary text-center font-medium py-2">
             + {filteredPlaces.length - 15} more amenities nearby
           </p>
        )}
      </div>

      <div
        data-testid="google-places-attribution"
        className="bg-primary-500/10 p-3 rounded-xl border border-primary-500/20 flex items-start gap-3 text-left"
      >
         <Info className="h-4 w-4 text-primary-500 shrink-0 mt-0.5" aria-hidden="true" />
         <p className="text-[10px] leading-relaxed text-fg-secondary">
           <span className="font-bold text-fg-primary">Powered by Google.</span> Live Places data &copy; Google, displayed alongside Google Maps.
         </p>
      </div>
    </div>
  );
};

