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

const BBoxWrapper: FC<{ urlPattern: string; onUrlUpdate?: (url: string) => void }> = ({
  urlPattern,
  onUrlUpdate,
}) => {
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
