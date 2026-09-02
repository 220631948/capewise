/**
 * ============================================================
 * FILE: src/components/map/MapContainer.tsx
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
 * FILE: src/components/map/MapContainer.tsx
 * PURPOSE:
 *   Wrapper component that frames the map viewport and wires offline tile
 *   fallback and bounding-box loading behavior around the core map.
 *
 * RESPONSIBILITIES:
 *   - Compose the map viewport wrapper and HUD
 *   - Apply offline tile fallback handling
 *   - Load viewport bounding box for data queries
 *
 * ARCHITECTURE ROLE:
 *   Layout shell between the app page and the CoreMapViewer instance.
 *
 * KEY ELEMENTS:
 *   - MapContainer component
 *   - useBBoxLoader hook (viewport bbox)
 *   - useOfflineTileFallback hook
 *
 * DEPENDENCIES:
 *   - React
 *   - useBBoxLoader, useOfflineTileFallback hooks
 *
 * DATA FLOW:
 *   Input:
 *     Child map content; viewport state.
 *   Output:
 *     Wrapped map with bbox + offline fallback behavior.
 *
 * CHANGE NOTES:
 *   - Offline fallback keeps basemap usable during network loss.
 *
 * AI AGENT NOTES:
 *   - Bbox changes should be debounced to avoid spamming data queries.
 * ============================================================
 */
import React, { FC, ReactNode, useEffect } from 'react';
import { useBBoxLoader } from '../../hooks/useBBoxLoader';
import { useOfflineTileFallback } from '../../hooks/useOfflineTileFallback';

interface MapContainerProps {
  children?: ReactNode;
  urlPattern?: string;
  onUrlUpdate?: (url: string) => void;
}

const BBoxWrapper: FC<{ urlPattern: string; onUrlUpdate?: (url: string) => void }> = ({ urlPattern, onUrlUpdate }) => {
  const { url } = useBBoxLoader(urlPattern);
  
  useEffect(() => {
    if (onUrlUpdate) {
      onUrlUpdate(url);
    }
  }, [url, onUrlUpdate]);

  return null;
};

export const MapContainer: FC<MapContainerProps> = ({ children, urlPattern, onUrlUpdate }) => {
  useOfflineTileFallback();

  return (
    <>
      {urlPattern && <BBoxWrapper urlPattern={urlPattern} onUrlUpdate={onUrlUpdate} />}
      {children}
    </>
  );
};
