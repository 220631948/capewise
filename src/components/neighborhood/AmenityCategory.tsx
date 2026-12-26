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
import { DisclosureButton } from '@/components/ui/DisclosureButton';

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
    <div className="rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900/60 overflow-hidden transition-all">
      {/* Category Header */}
      <DisclosureButton
        expanded={isExpanded}
        controlsId={`amenity-category-places-${summary.category}`}
        onClick={() => setIsExpanded(!isExpanded)}
        className="w-full flex items-center justify-between p-3.5 text-left hover:bg-surface-100/50 dark:hover:bg-surface-800/50 transition-colors"
      >
        <div className="flex items-center gap-2.5 min-w-0 pr-2">
          <div className="p-1.5 rounded-lg bg-primary-500/10 text-primary-500 shrink-0">
            <Icon className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h4 className="text-xs font-semibold text-surface-900 dark:text-surface-100 truncate">
              {summary.label}
            </h4>
            <p className="text-[11px] text-surface-500 dark:text-surface-400 truncate">
              {summary.nearestPlace
                ? `Nearest: ${summary.nearestPlace.name} (${summary.nearestStraightLineDistanceMeters}m)`
                : 'No amenities within radius'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-surface-200 dark:bg-surface-800 text-surface-700 dark:text-surface-300">
            {summary.count}
          </span>
          {isExpanded ? (
            <ChevronUp className="w-4 h-4 text-surface-400" />
          ) : (
            <ChevronDown className="w-4 h-4 text-surface-400" />
          )}
        </div>
      </DisclosureButton>

      {/* Expanded Place List */}
      {isExpanded && summary.places.length > 0 && (
        <div
          id={`amenity-category-places-${summary.category}`}
          className="border-t border-surface-200 dark:border-surface-800 p-2.5 space-y-1.5 bg-surface-100/40 dark:bg-surface-900/40"
        >
          {summary.places.map(place => (
            <div
              key={place.id}
              className="group p-2.5 rounded-lg border border-surface-200/60 dark:border-surface-800/80 bg-surface-50 dark:bg-surface-900 hover:border-primary-500/40 transition-all"
            >
              <button
                type="button"
                onClick={() => onSelectPlace?.(place)}
                className="flex w-full items-start justify-between gap-2 text-left cursor-pointer rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-surface-900 dark:text-surface-100 group-hover:text-primary-500 transition-colors truncate">
                    {place.name}
                  </p>
                  {place.formattedAddress && (
                    <p className="text-[10px] text-surface-500 dark:text-surface-400 truncate mt-0.5 flex items-center gap-1">
                      <MapPin className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                      {place.formattedAddress}
                    </p>
                  )}
                </div>

                <div className="text-right shrink-0">
                  <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-mono font-medium bg-surface-200/70 dark:bg-surface-800 text-surface-800 dark:text-surface-200">
                    {place.straightLineDistanceMeters}m
                  </span>
                  {place.rating !== undefined && (
                    <div className="flex items-center justify-end gap-1 text-[10px] text-state-warning mt-1">
                      <Star className="w-2.5 h-2.5 fill-state-warning" aria-hidden="true" />
                      <span>{place.rating.toFixed(1)}</span>
                    </div>
                  )}
                </div>
              </button>

              {place.websiteUri && (
                <div className="mt-2 pt-1.5 border-t border-surface-200/40 dark:border-surface-800/40 flex items-center justify-between text-[10px]">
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
