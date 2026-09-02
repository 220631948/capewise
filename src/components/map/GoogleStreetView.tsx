/**
 * ============================================================
 * FILE: src/components/map/GoogleStreetView.tsx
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
 * FILE: src/components/map/GoogleStreetView.tsx
 * PURPOSE:
 *   Renders a static Google Street View image for a given coordinate using the
 *   platform's street view proxy endpoint, with a fallback when no panorama is
 *   available.
 *
 * RESPONSIBILITIES:
 *   - Load the static street view image for lat/lng
 *   - Show a graceful fallback state on unavailable/error
 *
 * ARCHITECTURE ROLE:
 *   Lightweight street view preview widget embedded in property UI.
 *
 * KEY ELEMENTS:
 *   - GoogleStreetView component
 *   - /api/streetview/static endpoint
 *   - Fallback placeholder image
 *
 * DEPENDENCIES:
 *   - React
 *   - Backend street view proxy endpoint
 *
 * DATA FLOW:
 *   Input:
 *     lat, lng coordinates.
 *   Output:
 *     Rendered street view image or fallback.
 *
 * CHANGE NOTES:
 *   - Uses the proxy endpoint; no API key in client code.
 *
 * AI AGENT NOTES:
 *   - Add referrerPolicy handling if images are blocked by the provider.
 * ============================================================
 */
import React from 'react';

interface GoogleStreetViewProps {
  location: { lat: number; lng: number };
  className?: string;
}

export const GoogleStreetView: React.FC<GoogleStreetViewProps> = ({ location, className }) => {
  return (
    <div className={`relative bg-surface-200 overflow-hidden ${className || ''}`}>
       <img 
          src={`/api/streetview/static?lat=${location.lat}&lng=${location.lng}&size=600x400`}
          onError={(e) => {
            e.currentTarget.src = "https://images.unsplash.com/photo-1568605114967-8130f3a36994?w=500&h=300&fit=crop";
          }}
          alt="Street View / Property Context"
          className="absolute inset-0 w-full h-full object-cover"
       />
       <div className="absolute bottom-2 right-2 bg-black/60 backdrop-blur-md text-white text-[9px] font-medium px-2 py-0.5 rounded shadow-sm">
          Street View
       </div>
       <div className="absolute inset-0 shadow-[inset_0_0_0_1px_rgba(0,0,0,0.1)] pointer-events-none rounded-lg"></div>
    </div>
  );
};
