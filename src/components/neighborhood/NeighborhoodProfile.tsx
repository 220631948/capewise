/**
 * ============================================================
 * FILE: src/components/neighborhood/NeighborhoodProfile.tsx
 * PURPOSE:
 *   Main container component for Neighborhood Profile & Accessibility
 *   Intelligence in CapeWise. Rendered in RightDetailDrawer under the
 *   'amenities' tab. Provides radius selection {800, 1500, 3000}, explicit
 *   trigger action, category filtering, search input, accessibility
 *   indicators, and collapsible category listings.
 *
 * RESPONSIBILITIES:
 *   - Provide allowlisted radius selector {800m, 1500m, 3000m}
 *   - Execute profile query on explicit user trigger (never auto on pan/zoom)
 *   - Handle loading, error, and provider-unavailable states gracefully
 *   - Synchronize amenity markers with MapLibre via window CustomEvent 'map:set-amenities'
 *   - Support fixture mode toggle for reproducible dev testing without API charges
 *   - Render StreetView static frame for street-level visual reference
 *
 * ARCHITECTURE ROLE:
 *   Mounted in RightDetailDrawer. Communicates with MapPage via event bus.
 *
 * KEY ELEMENTS:
 *   - NeighborhoodProfile component
 *   - RADIUS_OPTIONS
 *   - CATEGORY_FILTERS
 *
 * DEPENDENCIES:
 *   - React (useState, useEffect, useMemo, useCallback)
 *   - lucide-react icons
 *   - src/types/neighborhood (PlaceRecord, NeighborhoodProfileResult, AllowedRadius)
 *   - src/services/neighborhood/categoryMap (ALLOWED_RADII, DEFAULT_RADIUS, CATEGORY_LABELS)
 *   - src/services/neighborhoodProfile (calculateNeighborhoodProfile, extractRepresentativePoint)
 *   - src/components/neighborhood/AccessibilitySummary
 *   - src/components/neighborhood/AmenityCategory
 *   - src/components/map/PropertyStreetViewFrame
 *
 * DATA FLOW:
 *   Input: parcel feature with center / geometry, address, erfNumber
 *   Output: Rendered neighborhood profile UI + 'map:set-amenities' window event
 *
 * CHANGE NOTES:
 *   - 2026-09-13: Initial implementation per Slice 3 requirements.
 *     Enforces explicit user action button; strict radius allowlist;
 *     zero composite scores; clear route unavailability notice.
 *
 * AI AGENT NOTES:
 *   - Clean up map markers on unmount to prevent ghost markers on MapLibre.
 *   - Follows AGENTS.md §9 design tokens (surface-*, primary-*, state-*).
 * ============================================================
 */

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Compass,
  Search,
  Loader2,
  Layers,
  Sparkles,
} from 'lucide-react';
import {
  PlaceRecord,
  NeighborhoodProfileResult,
  AllowedRadius,
  ALLOWED_RADII,
  DEFAULT_RADIUS,
} from '../../types/neighborhood';
import {
  AmenityCategory,
} from '../../services/neighborhood/categoryMap';
import {
  calculateNeighborhoodProfile,
  extractRepresentativePoint,
  type RouteMetricsEntry,
} from '../../services/neighborhoodProfile';
import { auth } from '@/lib/firebase';
import { AccessibilitySummary } from './AccessibilitySummary';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { Checkbox } from '@/components/ui/Checkbox';
import { AmenityCategoryCard } from './AmenityCategory';
import { PropertyStreetViewFrame } from '../map/PropertyStreetViewFrame';

interface NeighborhoodProfileProps {
  feature: any;
  className?: string;
}

export const NeighborhoodProfile: React.FC<NeighborhoodProfileProps> = ({
  feature,
  className = '',
}) => {
  const [selectedRadius, setSelectedRadius] = useState<AllowedRadius>(DEFAULT_RADIUS);
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<AmenityCategory | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [profileResult, setProfileResult] = useState<NeighborhoodProfileResult | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isFixtureMode, setIsFixtureMode] = useState(false);

  // Extract representative center coordinate
  const centerCoord = useMemo<[number, number] | null>(() => {
    if (!feature) return null;
    try {
      if (feature.center && Array.isArray(feature.center) && feature.center.length === 2) {
        return [feature.center[0], feature.center[1]];
      }
      if (feature.center?.lat !== undefined && feature.center?.lng !== undefined) {
        return [feature.center.lng, feature.center.lat];
      }
      if (feature.geometry) {
        return extractRepresentativePoint(feature.geometry);
      }
      return null;
    } catch {
      return null;
    }
  }, [feature]);

  const parcelId = useMemo(() => {
    return String(feature?.id || feature?.properties?.PRTY_NMBR || 'selected_parcel');
  }, [feature]);

  // Clean map markers on unmount or parcel change
  useEffect(() => {
    return () => {
      window.dispatchEvent(
        new CustomEvent('map:set-amenities', {
          detail: { places: [], radiusMeters: 0 },
        })
      );
    };
  }, [parcelId]);

  // Fetch / compute neighborhood profile on explicit user action
  const handleFetchProfile = useCallback(async () => {
    if (!centerCoord) {
      setErrorMessage('Property does not have valid representative coordinates.');
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (isFixtureMode) {
        headers['x-places-fixture'] = 'true';
      }

      const res = await fetch('/api/places/nearbySearch', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          center: centerCoord,
          parcelId,
          radiusMeters: selectedRadius,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        if (res.status === 503) {
          setErrorMessage(
            data.error ||
              'Google Maps Platform key is not configured on the server. You can enable Fixture Mode below to inspect Cape Town sample amenities.'
          );
        } else {
          setErrorMessage(data.error || `Error ${res.status}: Failed to retrieve neighborhood amenities.`);
        }
        setIsLoading(false);
        return;
      }

      const places: PlaceRecord[] = data.places || [];

      // Attempt optional routed distance & duration lookup for nearest places
      let routeMetricsByPlaceId: Record<string, RouteMetricsEntry> | undefined;
      let routeUnavailableReason: string | undefined;
      if (places.length > 0) {
        try {
          const routeHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
          const token = await auth?.currentUser?.getIdToken?.().catch(() => null);
          if (token) {
            routeHeaders.Authorization = `Bearer ${token}`;
          }
          const topDestinations = [...places]
            .sort((a, b) => a.straightLineDistanceMeters - b.straightLineDistanceMeters)
            .slice(0, 12)
            .map((p) => ({ id: p.id, coordinates: p.location }));
          const routeRes = await fetch('/api/spatial/route-metrics', {
            method: 'POST',
            headers: routeHeaders,
            body: JSON.stringify({
              origin: centerCoord,
              destinations: topDestinations,
              mode: 'walking',
              timeoutMs: 2000,
            }),
          });
          if (routeRes.ok) {
            const routeData = (await routeRes.json()) as {
              status?: string;
              metrics?: Record<string, RouteMetricsEntry>;
              reason?: string;
            };
            if (routeData.status === 'available' && routeData.metrics) {
              routeMetricsByPlaceId = routeData.metrics;
            } else if (routeData.reason) {
              routeUnavailableReason = routeData.reason;
            }
          }
        } catch {
          // Non-blocking: fall back to straight-line distances with explicit unavailable reason
        }
      }

      const computedProfile = calculateNeighborhoodProfile(
        parcelId,
        centerCoord,
        selectedRadius,
        places,
        data.provider || 'google-places',
        Boolean(data.cached),
        {
          ...(routeMetricsByPlaceId ? { routeMetricsByPlaceId } : {}),
          ...(routeUnavailableReason ? { routeUnavailableReason } : {}),
        }
      );

      setProfileResult(computedProfile);

      // Dispatch map synchronization event
      window.dispatchEvent(
        new CustomEvent('map:set-amenities', {
          detail: {
            places,
            radiusMeters: selectedRadius,
            center: centerCoord,
          },
        })
      );
    } catch (err: any) {
      console.error('[NEIGHBORHOOD-PROFILE] Error fetching profile:', err);
      setErrorMessage(err.message || 'Network error occurred while fetching neighborhood profile.');
    } finally {
      setIsLoading(false);
    }
  }, [centerCoord, parcelId, selectedRadius, isFixtureMode]);

  // Filtered categories based on user chip selection and text search
  const displayedCategories = useMemo(() => {
    if (!profileResult) return [];

    return profileResult.categories.filter(cat => {
      // Category filter chip
      if (selectedCategoryFilter !== 'all' && cat.category !== selectedCategoryFilter) {
        return false;
      }
      // Text search query
      if (searchQuery.trim().length > 0) {
        const q = searchQuery.toLowerCase();
        const matchesCategory = cat.label.toLowerCase().includes(q);
        const matchesPlaces = cat.places.some(
          p => p.name.toLowerCase().includes(q) || (p.formattedAddress && p.formattedAddress.toLowerCase().includes(q))
        );
        return matchesCategory || matchesPlaces;
      }
      return true;
    });
  }, [profileResult, selectedCategoryFilter, searchQuery]);

  const handleSelectPlace = useCallback((place: PlaceRecord) => {
    window.dispatchEvent(
      new CustomEvent('map:center-on-feature', {
        detail: {
          coordinates: place.location,
          zoom: 16,
        },
      })
    );
  }, []);

  return (
    <div className={`space-y-6 pb-6 ${className}`}>
      {/* Street-Level Visual Frame */}
      {centerCoord && (
        <PropertyStreetViewFrame
          location={centerCoord}
          propertyId={parcelId}
          address={feature.address || feature.properties?.address}
          autoLoad={true}
        />
      )}

      {/* Control Card: Radius Selector & Trigger Action */}
      <div className="p-4 rounded-xl border border-border-default bg-elevated/60 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Compass className="w-4 h-4 text-primary-500" />
            <h4 className="text-xs font-bold text-fg-primary uppercase tracking-wider">
              Neighborhood Amenity Search
            </h4>
          </div>
          <div className="flex items-center gap-2">
            <Checkbox
              id="neighborhood-fixture-mode"
              checked={isFixtureMode}
              onCheckedChange={checked => setIsFixtureMode(checked === true)}
            />
            <label htmlFor="neighborhood-fixture-mode" className="text-[11px] text-fg-secondary cursor-pointer">
              Fixture Mode
            </label>
          </div>
        </div>

        <p className="text-xs text-fg-secondary leading-relaxed">
          Inspect nearby schools, healthcare, transit stations, parks, shopping, and emergency services within a bounded buffer.
        </p>

        {/* Radius Selector Options */}
        <div className="flex items-center gap-2 pt-1">
          <span className="text-xs font-medium text-fg-secondary shrink-0">Radius:</span>
          <div className="grid grid-cols-3 gap-2 flex-1">
            {ALLOWED_RADII.map(rad => (
              <button
                key={rad}
                type="button"
                aria-pressed={selectedRadius === rad}
                onClick={() => setSelectedRadius(rad)}
                className={`py-1.5 text-xs font-semibold rounded-lg border transition-all ${
                  selectedRadius === rad
                    ? 'border-primary-500 bg-primary-500 text-white shadow-sm'
                    : 'border-border-default bg-muted text-fg-secondary hover:border-surface-300'
                }`}
              >
                {rad >= 1000 ? `${rad / 1000} km` : `${rad} m`}
              </button>
            ))}
          </div>
        </div>

        {/* Generate / Refresh Trigger Button */}
        <button
          type="button"
          onClick={handleFetchProfile}
          disabled={isLoading || !centerCoord}
          className="w-full flex items-center justify-center gap-2 py-2 px-4 rounded-lg bg-primary-500 hover:bg-primary-600 disabled:opacity-50 text-white text-xs font-semibold shadow-sm transition-all"
        >
          {isLoading ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Analyzing Neighborhood...</span>
            </>
          ) : (
            <>
              <Sparkles className="w-3.5 h-3.5" />
              <span>{profileResult ? 'Refresh Neighborhood Profile' : 'Generate Neighborhood Profile'}</span>
            </>
          )}
        </button>
      </div>

      {/* Error / Provider Unavailable Feedback */}
      {errorMessage && (
        <InlineAlert
          variant="error"
          title="Provider Notice"
          titleClassName="text-xs font-bold uppercase tracking-wider"
          className="p-4 rounded-xl"
        >
          <p className="text-xs leading-relaxed">{errorMessage}</p>
          {!isFixtureMode && (
            <button
              type="button"
              onClick={() => {
                setIsFixtureMode(true);
                setErrorMessage(null);
              }}
              className="min-h-6 text-xs font-semibold underline hover:no-underline"
            >
              Switch to Cape Town Fixture Mode and try again
            </button>
          )}
        </InlineAlert>
      )}

      {/* Profile Results Display */}
      {profileResult && (
        <div className="space-y-5 animate-in fade-in">
          {/* Accessibility Summary Card */}
          <AccessibilitySummary
            indicators={profileResult.nearestIndicators}
            summaries={profileResult.categories}
          />

          {/* Search & Filter Header */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-primary-500" />
                <h5 className="text-xs font-bold text-fg-primary uppercase tracking-wider">
                  Nearby Amenities ({profileResult.totalAmenitiesCount})
                </h5>
              </div>
              <span className="text-[11px] text-surface-400 capitalize">
                Source: {profileResult.provider}
              </span>
            </div>

            {/* Filter Search Input */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-surface-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Search amenities by name or address..."
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-border-control bg-elevated text-fg-primary placeholder:text-fg-placeholder placeholder:opacity-100 focus:outline-none focus:border-primary-500"
              />
            </div>

            {/* Category Filter Chips */}
            <div className="flex flex-wrap gap-1.5 pt-1">
              <button
                type="button"
                aria-pressed={selectedCategoryFilter === 'all'}
                onClick={() => setSelectedCategoryFilter('all')}
                className={`min-h-6 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors ${
                  selectedCategoryFilter === 'all'
                    ? 'bg-primary-500 text-white border-primary-500'
                    : 'bg-muted text-fg-secondary border-border-default hover:border-surface-300'
                }`}
              >
                All Categories ({profileResult.totalAmenitiesCount})
              </button>
              {profileResult.categories.map(cat => (
                <button
                  key={cat.category}
                  type="button"
                  aria-pressed={selectedCategoryFilter === cat.category}
                  onClick={() => setSelectedCategoryFilter(cat.category)}
                  className={`min-h-6 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors ${
                    selectedCategoryFilter === cat.category
                      ? 'bg-primary-500 text-white border-primary-500'
                      : 'bg-muted text-fg-secondary border-border-default hover:border-surface-300'
                  }`}
                >
                  {cat.label} ({cat.count})
                </button>
              ))}
            </div>
          </div>

          {/* Categorized Places List */}
          <div className="space-y-2">
            {displayedCategories.map(cat => (
              <AmenityCategoryCard
                key={cat.category}
                summary={cat}
                onSelectPlace={handleSelectPlace}
                defaultExpanded={selectedCategoryFilter === cat.category || cat.count > 0}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
