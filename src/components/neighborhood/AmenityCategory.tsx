/**
 * ============================================================
 * FILE: src/components/neighborhood/AmenityCategory.tsx
 * PURPOSE:
 *   Collapsible category section displaying amenity count, nearest place,
 *   and full list of places within that category.
 *
 * RESPONSIBILITIES:
 *   - Render category header with count badge and expand/collapse toggle
 *   - Display nearest place highlight with straight-line distance
 *   - Render individual place cards with address, rating, and website link
 *   - Provide map focus action when a place is clicked
 *
 * ARCHITECTURE ROLE:
 *   Sub-component of NeighborhoodProfile.tsx.
 *
 * KEY ELEMENTS:
 *   - AmenityCategoryCard component
 *
 * DEPENDENCIES:
 *   - React (useState)
 *   - lucide-react icons
 *   - src/types/neighborhood (CategorySummary, PlaceRecord)
 *
 * DATA FLOW:
 *   Input: CategorySummary object, onSelectPlace callback
 *   Output: Rendered collapsible category card
 *
 * CHANGE NOTES:
 *   - 2026-09-13: Initial implementation for Slice 3.
 *
 * AI AGENT NOTES:
 *   - Strictly follow design tokens from src/index.css (surface-*, primary-*).
 * ============================================================
 */

import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  MapPin,
  Star,
  ExternalLink,
  GraduationCap,
  Stethoscope,
  Train,
  Trees,
  ShoppingBag,
  Utensils,
  Landmark,
  Dumbbell,
  AlertTriangle,
  Info,
} from 'lucide-react';
import { CategorySummary, PlaceRecord } from '../../types/neighborhood';
import { AmenityCategory } from '../../services/neighborhood/categoryMap';

interface AmenityCategoryCardProps {
  summary: CategorySummary;
  onSelectPlace?: (place: PlaceRecord) => void;
  defaultExpanded?: boolean;
}

const CATEGORY_ICONS: Record<AmenityCategory, React.ComponentType<{ className?: string }>> = {
  education: GraduationCap,
  healthcare: Stethoscope,
  public_transport: Train,
  parks: Trees,
  shopping: ShoppingBag,
  food: Utensils,
  government: Landmark,
  recreation: Dumbbell,
  emergency_services: AlertTriangle,
};

export const AmenityCategoryCard: React.FC<AmenityCategoryCardProps> = ({
  summary,
  onSelectPlace,
  defaultExpanded = false,
}) => {
  const [isExpanded, setIsExpanded] = useState(defaultExpanded);
  const Icon = CATEGORY_ICONS[summary.category] || Info;

  return (
    <div className="rounded-xl border border-border-default bg-elevated/60 overflow-hidden transition-all">
      {/* Category Header */}
      <button
        type="button"
        onClick={() => setIsExpanded(!isExpanded)}
        aria-expanded={isExpanded}
        aria-controls={`amenity-category-places-${summary.category}`}
        className="w-full flex items-center justify-between p-3.5 text-left hover:bg-muted/50 transition-colors"
      >
        <div className="flex items-center gap-2.5 min-w-0 pr-2">
          <div className="p-1.5 rounded-lg bg-primary-500/10 text-primary-500 shrink-0">
            <Icon className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h4 className="text-xs font-semibold text-fg-primary truncate">
              {summary.label}
            </h4>
            <p className="text-[11px] text-fg-secondary truncate">
              {summary.nearestPlace
                ? summary.routeDistanceMeters !== null && summary.routeDurationMinutes != null
                  ? `Nearest: ${summary.nearestPlace.name} (${summary.routeDurationMinutes} min / ${summary.routeDistanceMeters}m routed • ${summary.nearestStraightLineDistanceMeters}m direct)`
                  : `Nearest: ${summary.nearestPlace.name} (${summary.nearestStraightLineDistanceMeters}m)`
                : 'No amenities within radius'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-muted text-fg-secondary">
            {summary.count}
          </span>
          {isExpanded ? (
            <ChevronUp className="w-4 h-4 text-surface-400" />
          ) : (
            <ChevronDown className="w-4 h-4 text-surface-400" />
          )}
        </div>
      </button>

      {/* Expanded Place List */}
      {isExpanded && summary.places.length > 0 && (
        <div id={`amenity-category-places-${summary.category}`} className="border-t border-border-default p-2.5 space-y-1.5 bg-muted/40">
          {summary.places.map(place => (
            <div
              key={place.id}
              className="group p-2.5 rounded-lg border border-border-default/60 bg-elevated hover:border-primary-500/40 transition-all"
            >
              <button
                type="button"
                onClick={() => onSelectPlace?.(place)}
                className="flex w-full items-start justify-between gap-2 text-left cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-fg-primary group-hover:text-primary-500 transition-colors truncate">
                    {place.name}
                  </p>
                  {place.formattedAddress && (
                    <p className="text-[10px] text-fg-secondary truncate mt-0.5 flex items-center gap-1">
                      <MapPin className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                      {place.formattedAddress}
                    </p>
                  )}
                </div>

                <div className="text-right shrink-0">
                  {place.routeDistanceMeters !== null && place.routeDurationMinutes !== null ? (
                    <div className="space-y-0.5">
                      <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold bg-primary-500/10 text-primary-700 dark:text-primary-300 tabular-nums">
                        {place.routeDurationMinutes} min • {place.routeDistanceMeters}m
                      </span>
                      <span className="block text-[10px] font-mono text-fg-secondary tabular-nums">
                        {place.straightLineDistanceMeters}m direct
                      </span>
                    </div>
                  ) : (
                    <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-mono font-medium bg-muted/70 text-fg-primary tabular-nums">
                      {place.straightLineDistanceMeters}m
                    </span>
                  )}
                  {place.rating !== undefined && (
                    <div className="flex items-center justify-end gap-1 text-[10px] text-state-warning mt-1">
                      <Star className="w-2.5 h-2.5 fill-state-warning" aria-hidden="true" />
                      <span>{place.rating.toFixed(1)}</span>
                    </div>
                  )}
                </div>
              </button>

              {place.websiteUri && (
                <div className="mt-2 pt-1.5 border-t border-border-default/40 flex items-center justify-between text-[10px]">
                  <a
                    href={place.websiteUri}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary-500 hover:underline flex items-center gap-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <span>Official Website</span>
                    <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                  </a>
                  <span className="text-surface-400 capitalize">{place.source}</span>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
