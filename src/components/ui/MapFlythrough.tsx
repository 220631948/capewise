/**
 * ============================================================
 * FILE: src/components/ui/MapFlythrough.tsx
 * PURPOSE:
 *   Scroll-driven map "flythrough" component that animates a MapLibre
 *   map camera over Cape Town (ESRI world imagery basemap) as the user
 *   scrolls, for hero/landing storytelling.
 *
 * RESPONSIBILITIES:
 *   - Render a non-interactive MapLibre map with an ESRI imagery raster source
 *   - Drive zoom/pitch/bearing from a scrollYProgress motion value
 *   - Provide an internal fallback scroll value when none is passed
 *
 * ARCHITECTURE ROLE:
 *   Visual showcase component for marketing/landing surfaces.
 *
 * KEY ELEMENTS:
 *   - MapFlythrough component
 *   - CameraController internal component (adjusts camera on scroll)
 *
 * DEPENDENCIES:
 *   - react-map-gl/maplibre (Map, Source, Layer, useMap)
 *   - maplibre-gl CSS
 *   - motion/react (useMotionValue, MotionValue)
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     scrollYProgress (MotionValue<number>), className
 *   Output:
 *     Rendered map that jumpTo()s based on scroll progress
 *
 * CHANGE NOTES:
 *   - Camera centered on Cape Town (18.4232, -33.9249)
 *   - 2026-09-14 landing perf: imports @/utils/maplibreConfig so worker URL
 *     + pmtiles protocol init regardless of mount context (entry config-free).
 *
 * AI AGENT NOTES:
 *   - Camera math is tuned for a fixed Cape Town view; re-center for other areas
 * ============================================================
 */
import React, { useEffect } from 'react';
import { useMotionValue, MotionValue } from 'motion/react';
import Map, { Source, Layer, useMap } from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import '@/utils/maplibreConfig';
import { cn } from '@/lib/utils';

interface MapFlythroughProps {
  className?: string;
  scrollYProgress?: MotionValue<number>;
}

// Controller component to adjust camera based on scroll
const CameraController = ({ scrollYProgress }: { scrollYProgress: MotionValue<number> }) => {
  const { current: map } = useMap();

  useEffect(() => {
    if (!map) return;

    return scrollYProgress.onChange((v) => {
      // Create a smooth flythrough effect
      // Cape Town coordinates roughly
      const centerLng = 18.4232;
      const centerLat = -33.9249;

      const zoom = 12 + v * 2.5; // Zoom in as we scroll
      const pitch = 45 + v * 20; // Tilt more
      const bearing = v * 60; // Rotate

      map.jumpTo({
        center: [centerLng, centerLat],
        zoom,
        pitch,
        bearing,
      });
    });
  }, [map, scrollYProgress]);

  return null;
};

export const MapFlythrough = ({ className, scrollYProgress }: MapFlythroughProps) => {
  const proxyScroll = useMotionValue(0);
  const activeScroll = scrollYProgress || proxyScroll;

  return (
    <div
      className={cn(
        'relative w-full h-[600px] overflow-hidden rounded-xl bg-surface-900 border border-surface-800',
        className
      )}
    >
      <Map
        initialViewState={{
          longitude: 18.4232,
          latitude: -33.9249,
          zoom: 12,
          pitch: 45,
          bearing: 0,
        }}
        interactive={false}
        mapStyle={{
          version: 8,
          sources: {},
          layers: [
            {
              id: 'background',
              type: 'background',
              paint: { 'background-color': '#000000' },
            },
          ],
        }}
        style={{ width: '100%', height: '100%' }}
      >
        <Source
          id="esri-world-imagery"
          type="raster"
          tiles={[
            'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
          ]}
          tileSize={256}
          maxzoom={19}
        >
          <Layer id="esri-world-imagery-layer" type="raster" paint={{ 'raster-opacity': 0.8 }} />
        </Source>
        <CameraController scrollYProgress={activeScroll} />
      </Map>
      <div className="absolute inset-0 bg-gradient-to-t from-surface-900 via-transparent to-transparent pointer-events-none" />
      <div className="absolute inset-0 bg-surface-900/20 pointer-events-none mix-blend-multiply" />
    </div>
  );
};
