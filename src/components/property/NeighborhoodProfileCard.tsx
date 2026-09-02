/**
 * ============================================================
 * FILE: src/components/property/NeighborhoodProfileCard.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: src/components/property/NeighborhoodProfileCard.tsx
 * PURPOSE:
 *   Card that presents a property's neighborhood profile, combining
 *   amenity summaries and an accessibility score for a given
 *   location. Returns null when no location is supplied.
 *
 * RESPONSIBILITIES:
 *   - Render neighborhood header (suburb + ERF code)
 *   - Compose AmenitiesSummary and AccessibilityScoreCard children
 *
 * ARCHITECTURE ROLE:
 *   Composite presentational card inside the property insight stack;
 *   groups location-derived neighborhood widgets.
 *
 * KEY ELEMENTS:
 *   - NeighborhoodProfileCard component (props: location, erfCode, suburb)
 *
 * DEPENDENCIES:
 *   - AmenitiesSummary (./AmenitiesSummary)
 *   - AccessibilityScoreCard (./AccessibilityScoreCard)
 *   - Card UI component, lucide-react icons
 *
 * DATA FLOW:
 *   Input:
 *     location, optional erfCode, suburb
 *   Output:
 *     Rendered neighborhood card with child widgets
 *
 * CHANGE NOTES:
 *   - Accessibility score is passed as a fixed value (85)
 * ============================================================
 */
import React from 'react';
import { Building2, MapPin } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { AmenitiesSummary } from './AmenitiesSummary';
import { AccessibilityScoreCard } from './AccessibilityScoreCard';

interface NeighborhoodProfileCardProps {
  location: { lat: number, lng: number } | null;
  erfCode?: string;
  suburb?: string;
}

export const NeighborhoodProfileCard: React.FC<NeighborhoodProfileCardProps> = ({ 
  location,
  erfCode,
  suburb
}) => {
  if (!location) return null;

  return (
    <Card className="p-4 border-surface-200 shadow-sm flex flex-col gap-4 bg-surface-50/50 backdrop-blur-sm">
      <div className="flex items-center gap-3 border-b border-surface-100 pb-3">
         <div className="bg-primary-100 p-2 rounded-md text-primary-600">
           <Building2 className="w-5 h-5" />
         </div>
         <div>
            <h3 className="text-base font-bold text-surface-900">Neighborhood Profile</h3>
            <div className="flex items-center gap-1.5 text-xs text-surface-500 mt-0.5">
               <MapPin className="w-3 h-3" />
               <span>{suburb || 'Local Area'} {erfCode ? `(ERF ${erfCode})` : ''}</span>
            </div>
         </div>
      </div>
      
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="flex flex-col gap-4">
           <AmenitiesSummary location={location} />
        </div>
        <div className="flex flex-col gap-4">
           <AccessibilityScoreCard location={location} score={85} />
        </div>
      </div>
    </Card>
  );
};
