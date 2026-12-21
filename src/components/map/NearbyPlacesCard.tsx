/**
 * ============================================================
 * FILE: src/components/map/NearbyPlacesCard.tsx
 * PURPOSE:
 *   Card that lists nearby places around a property, grouped by category chips
 *   (schools, health, transit, etc.). Each entry is rendered as a PlaceChip and
 *   can recenter the map.
 *
 * RESPONSIBILITIES:
 *   - Display category-filtered nearby places
 *   - Render category chips (CATEGORIES list)
 *   - Emit selection of a nearby place
 *
 * ARCHITECTURE ROLE:
 *   Neighborhood-context UI within the property intelligence flow.
 *
 * KEY ELEMENTS:
 *   - NearbyPlacesCard component
 *   - CATEGORIES (nearby place categories)
 *   - PlaceChip sub-component
 *
 * DEPENDENCIES:
 *   - React
 *   - lucide-react icons
 *   - PlaceChip
 *
 * DATA FLOW:
 *   Input:
 *     Nearby places + active category.
 *   Output:
 *     Selected place event (recenter map / open detail).
 *
 * CHANGE NOTES:
 *   - Categories are mutually exclusive chips.
 *   - 2026-09-09: Added EPSG:4326 coordinate normalization and Null-Island [0,0] guard to prevent invalid API calls.
 *
 * AI AGENT NOTES:
 *   - Place data originates from the Google Places proxy.
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import {
  ShoppingBag,
  GraduationCap,
  Train,
  Stethoscope,
  MapPin,
  Loader2,
  Activity,
  Trees,
  Utensils,
  Building,
  Star,
} from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { PlaceChip } from './PlaceChip';
import { cn } from '@/lib/utils';

interface NearbyPlacesCardProps {
  location: { lat: number; lng: number } | [number, number];
  radius?: number;
  className?: string;
}

const CATEGORIES = [
  { id: 'all', label: 'All', icon: Activity, types: [] },
  {
    id: 'education',
    label: 'Schools',
    icon: GraduationCap,
    types: ['school', 'university', 'kindergarten'],
  },
  { id: 'health', label: 'Health', icon: Stethoscope, types: ['hospital', 'pharmacy', 'doctor'] },
  {
    id: 'transit',
    label: 'Transit',
    icon: Train,
    types: ['transit_station', 'bus_stop', 'train_station'],
  },
  {
    id: 'retail',
    label: 'Retail',
    icon: ShoppingBag,
    types: ['shopping_mall', 'store', 'supermarket'],
  },
  { id: 'food', label: 'Food', icon: Utensils, types: ['restaurant', 'cafe', 'bar'] },
  { id: 'parks', label: 'Parks', icon: Trees, types: ['park', 'garden'] },
  {
    id: 'gov',
    label: 'Gov',
    icon: Building,
    types: ['local_government_office', 'post_office', 'police'],
  },
];

export const NearbyPlacesCard: React.FC<NearbyPlacesCardProps> = ({
  location,
  radius = 1000,
  className,
}) => {
  const [activeCategory, setActiveCategory] = useState('all');
  const [places, setPlaces] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const lat =
    typeof location === 'object' && location !== null
      ? 'lat' in location
        ? Number(location.lat)
        : Array.isArray(location)
          ? Number(location[1])
          : NaN
      : NaN;
  const lng =
    typeof location === 'object' && location !== null
      ? 'lng' in location
        ? Number(location.lng)
        : Array.isArray(location)
          ? Number(location[0])
          : NaN
      : NaN;

  const isValidCoord =
    !isNaN(lat) &&
    !isNaN(lng) &&
    !(Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180;

  useEffect(() => {
    const fetchPlaces = async () => {
      if (!isValidCoord) {
        setPlaces([]);
        setIsLoading(false);
        return;
      }
      setIsLoading(true);
      setError(null);
      try {
        const types = CATEGORIES.find((c) => c.id === activeCategory)?.types || [];
        const res = await fetch(
          `/api/places/nearby?lat=${lat}&lng=${lng}&radius=${radius}${types.length > 0 ? `&categories=${types.join(',')}` : ''}`
        );

        if (res.ok) {
          const data = await res.json();
          setPlaces(Array.isArray(data) ? data : []);
        } else {
          setError('Failed to fetch nearby places');
        }
      } catch (err) {
        setError('Network error fetching places');
      } finally {
        setIsLoading(false);
      }
    };

    fetchPlaces();
  }, [lat, lng, isValidCoord, activeCategory, radius]); // React hook deps, not GeoJSON

  const filteredPlaces =
    activeCategory === 'all'
      ? places
      : places.filter((p) => {
          const types = CATEGORIES.find((c) => c.id === activeCategory)?.types || [];
          return p.types?.some((t: string) => types.includes(t));
        });

  return (
    <div className={cn('space-y-4', className)}>
      <div className="flex items-center justify-between px-1">
        <h4 className="text-xs font-bold text-surface-900 uppercase tracking-widest flex items-center gap-2">
          <MapPin className="w-4 h-4 text-primary-500" />
          Nearby Amenities
        </h4>
        <div className="text-[10px] font-bold text-surface-400 bg-surface-100 px-1.5 py-0.5 rounded border border-surface-200">
          {radius}M Radius
        </div>
      </div>

      <div className="flex flex-wrap gap-2 overflow-x-auto pb-1 scrollbar-hide">
        {CATEGORIES.map((cat) => (
          <PlaceChip
            key={cat.id}
            label={cat.label}
            icon={cat.icon}
            active={activeCategory === cat.id}
            onClick={() => setActiveCategory(cat.id)}
            count={
              cat.id === 'all'
                ? places.length
                : places.filter((p) => p.types?.some((t: string) => cat.types.includes(t))).length
            }
          />
        ))}
      </div>

      <div className="space-y-2 min-h-[200px]">
        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-12 opacity-50">
            <Loader2 className="w-6 h-6 text-primary-500 animate-spin mb-2" />
            <p className="text-[10px] font-bold text-surface-400 uppercase tracking-widest font-mono">
              Identifying local POIs...
            </p>
          </div>
        ) : error ? (
          <div className="p-4 rounded-lg bg-state-error/10 border border-state-error/20 text-center">
            <p className="text-xs text-state-error font-medium">{error}</p>
          </div>
        ) : filteredPlaces.length === 0 ? (
          <div className="p-12 border-2 border-dashed border-surface-200 dark:border-surface-800 rounded-xl flex flex-col items-center justify-center text-center">
            <Activity className="w-8 h-8 text-surface-400 mb-2" />
            <p className="text-xs text-surface-400 font-medium">
              No {activeCategory === 'all' ? '' : activeCategory} results found nearby.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5">
            {filteredPlaces.slice(0, 10).map((place, idx) => {
              const mainType = place.primaryType || place.types?.[0] || 'point_of_interest';
              const CatIcon = CATEGORIES.find((c) => c.types.includes(mainType))?.icon || MapPin;

              return (
                <Card
                  key={place.id || idx}
                  className="p-3 border-surface-200 dark:border-surface-800 hover:border-primary-300 dark:hover:border-primary-700 hover:shadow-md transition-[color,background-color,border-color,opacity,transform] cursor-pointer group bg-surface-50/50 dark:bg-surface-900/50 backdrop-blur-sm"
                >
                  <div className="flex items-start gap-3">
                    <div className="h-9 w-9 rounded-lg bg-surface-50 dark:bg-surface-800 border border-surface-200 dark:border-surface-700 flex items-center justify-center shrink-0 group-hover:bg-primary-500/10 group-hover:border-primary-500/20 transition-colors">
                      <CatIcon className="w-4 h-4 text-surface-400 group-hover:text-primary-500" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <h5 className="text-xs font-bold text-surface-900 truncate tracking-tight">
                          {place.displayName?.text || place.name}
                        </h5>
                        {place.rating && (
                          <div className="flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-state-warning-bg text-state-warning border border-state-warning-border text-[10px] font-bold">
                            <Star className="h-3 w-3" aria-hidden="true" />
                            {place.rating}
                          </div>
                        )}
                      </div>
                      <p className="text-[10px] text-surface-500 truncate mt-0.5">
                        {place.formattedAddress}
                      </p>
                      <div className="flex items-center gap-2 mt-1.5">
                        <span className="text-[9px] font-bold uppercase tracking-widest text-surface-400 px-1.5 py-0.5 bg-surface-100 rounded leading-none">
                          {mainType.replace(/_/g, ' ')}
                        </span>
                      </div>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
