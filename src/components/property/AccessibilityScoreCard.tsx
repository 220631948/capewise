/**
 * ============================================================
 * FILE: src/components/property/AccessibilityScoreCard.tsx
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
 * FILE: src/components/property/AccessibilityScoreCard.tsx
 * PURPOSE:
 *   Card that renders an accessibility score (0-100) for a given
 *   property location, with a loading state while the score is
 *   computed upstream.
 *
 * RESPONSIBILITIES:
 *   - Render nothing when location is null
 *   - Display score with /100 scale and a short rationale line
 *   - Show a spinner while loading is true
 *
 * ARCHITECTURE ROLE:
 *   Presentational component within the property insight stack;
 *   receives an already-computed score rather than deriving it.
 *
 * KEY ELEMENTS:
 *   - AccessibilityScoreCard component (props: location, score, loading)
 *
 * DEPENDENCIES:
 *   - Card UI component
 *   - lucide-react icons (Accessibility, Loader2)
 *
 * DATA FLOW:
 *   Input:
 *     location, optional score, loading flag
 *   Output:
 *     Rendered score card or spinner
 *
 * CHANGE NOTES:
 *   - Score is based on proximity to transit, parks, and essential
 *     services within 1km
 * ============================================================
 */
import React from 'react';
import { Accessibility, Loader2 } from 'lucide-react';
import { Card } from '@/components/ui/Card';

interface AccessibilityScoreCardProps {
  location: { lat: number, lng: number } | null;
  score?: number;
  loading?: boolean;
}

export const AccessibilityScoreCard: React.FC<AccessibilityScoreCardProps> = ({ 
  location,
  score,
  loading = false
}) => {
  if (!location) return null;

  return (
    <Card className="p-4 border-surface-200">
      <div className="flex items-center gap-2 mb-3">
        <Accessibility className="w-4 h-4 text-emerald-500" />
        <h4 className="text-sm font-semibold text-surface-900">Accessibility Score</h4>
      </div>
      
      {loading ? (
        <div className="flex items-center justify-center py-4">
           <Loader2 className="w-5 h-5 text-surface-400 animate-spin" />
        </div>
      ) : (
        <div className="flex flex-col">
          <div className="text-3xl font-bold text-surface-900 mb-1">
            {score !== undefined ? score : '--'} <span className="text-sm font-normal text-surface-500">/ 100</span>
          </div>
          <p className="text-xs text-surface-500">
            Based on proximity to transit, parks, and essential services within 1km.
          </p>
        </div>
      )}
    </Card>
  );
};
