import React, { useState, useMemo, useRef, useEffect } from 'react';
import Map, { Source, Layer } from 'react-map-gl/maplibre';
import { Minimize2, Maximize2, Compass } from 'lucide-react';
import { cn } from '@/lib/utils';

interface OverviewMiniMapProps {
  mainViewState: {
    latitude: number;
    longitude: number;
    zoom: number;
  };
  viewportBBox: [number, number, number, number] | null;
  mapTheme: string;
  getMapStyle: (theme: string) => any;
  onMiniMapClick?: (lng: number, lat: number) => void;
}

export const OverviewMiniMap: React.FC<OverviewMiniMapProps> = ({
  mainViewState,
  viewportBBox,
  mapTheme,
  getMapStyle,
  onMiniMapClick
}) => {
  const [isOpen, setIsOpen] = useState(true);
  
  // Resizing state
  const [size, setSize] = useState({ width: 220, height: 180 });
  const [isResizing, setIsResizing] = useState(false);
  const resizeRef = useRef<{ startX: number; startY: number; startW: number; startH: number } | null>(null);

  // Compute a locked, zoomed-out zoom state for spatial context
  const miniZoom = useMemo(() => {
    // Keep zoom level of overview map locked at a wider context (~4.5 to 5.5 levels lower than main map)
    // Capped between 9 (regional view of Cape Peninsula) and 12.5 (local suburb overview)
    return Math.max(8.5, Math.min(12.5, mainViewState.zoom - 5));
  }, [mainViewState.zoom]);

  // Construct viewport bounding box feature to highlight main map extent in mini-map
  const extentGeoJSON = useMemo(() => {
    if (!viewportBBox) {
      // Fallback: Point feature at current center
      return {
        type: 'FeatureCollection' as const,
        features: [{
          type: 'Feature' as const,
          properties: { isFallback: true },
          geometry: {
            type: 'Point' as const,
            coordinates: [mainViewState.longitude, mainViewState.latitude]
          }
        }]
      };
    }

    const [minLng, minLat, maxLng, maxLat] = viewportBBox;

    // Reject invalid or blank coordinates
    if (minLng === 0 && minLat === 0 && maxLng === 0 && maxLat === 0) {
      return null;
    }

    return {
      type: 'FeatureCollection' as const,
      features: [
        // Viewport bounding box polygon
        {
          type: 'Feature' as const,
          properties: { type: 'viewport' },
          geometry: {
            type: 'Polygon' as const,
            coordinates: [[
              [minLng, minLat],
              [maxLng, minLat],
              [maxLng, maxLat],
              [minLng, maxLat],
              [minLng, minLat]
            ]]
          }
        },
        // Central marker point
        {
          type: 'Feature' as const,
          properties: { type: 'center' },
          geometry: {
            type: 'Point' as const,
            coordinates: [mainViewState.longitude, mainViewState.latitude]
          }
        }
      ]
    };
  }, [viewportBBox, mainViewState.latitude, mainViewState.longitude]);

  // Drag resizing handlers
  const handleResizeStart = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsResizing(true);
    resizeRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      startW: size.width,
      startH: size.height
    };
  };

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isResizing || !resizeRef.current) return;
      
      const deltaX = resizeRef.current.startX - e.clientX; // Dragging left/up increases size when anchored to bottom-right
      const deltaY = resizeRef.current.startY - e.clientY;
      
      const newWidth = Math.max(160, Math.min(400, resizeRef.current.startW + deltaX));
      const newHeight = Math.max(120, Math.min(300, resizeRef.current.startH + deltaY));
      
      setSize({ width: newWidth, height: newHeight });
    };

    const handleMouseUp = () => {
      setIsResizing(false);
      resizeRef.current = null;
    };

    if (isResizing) {
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    }

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isResizing]);

  // Click on mini-map translates center back to main map page
  const handleMapClick = (e: any) => {
    if (!onMiniMapClick) return;
    const { lng, lat } = e.lngLat;
    onMiniMapClick(lng, lat);
  };

  return (
    <div 
      className={cn(
        "bg-white border border-surface-200 shadow-2xl rounded-2xl select-none flex flex-col overflow-hidden transition-all duration-200 pointer-events-auto",
        "relative"
      )}
      style={{
        width: isOpen ? `${size.width}px` : '150px',
        height: isOpen ? `${size.height}px` : '40px'
      }}
    >
      {/* Resizing Handle - Top-Left Corner (relative to a absolute bottom-right placement on parent page) */}
      {isOpen && (
        <div 
          className="absolute -top-1 -left-1 w-4 h-4 bg-surface-100 hover:bg-indigo-100 border-r border-b border-surface-200 hover:border-indigo-300 cursor-nwse-resize z-50 flex items-center justify-center rounded-br-lg rounded-tl-xl transition"
          onMouseDown={handleResizeStart}
          title="Drag to Resize"
        >
          <div className="w-1.5 h-1.5 bg-surface-400 rounded-full" />
        </div>
      )}

      {/* Title Bar */}
      <div className="flex items-center justify-between px-3 py-1.5 bg-surface-50 border-b border-surface-150 shrink-0 select-none">
        <div className="flex items-center gap-1.5">
          <Compass className="h-3.5 w-3.5 text-indigo-600 animate-pulse" />
          <span className="text-[9px] uppercase font-bold tracking-widest text-surface-600">Overview Map</span>
        </div>
        <div className="flex items-center gap-1">
          {isOpen && (
            <span className="text-[8px] font-mono font-bold text-surface-400 mr-1.5">
              {size.width}x{size.height}
            </span>
          )}
          <button 
            onClick={() => setIsOpen(!isOpen)}
            className="p-1 hover:bg-surface-200/50 rounded text-surface-500 hover:text-surface-800 transition"
          >
            {isOpen ? <Minimize2 className="h-2.5 w-2.5" /> : <Maximize2 className="h-2.5 w-2.5" />}
          </button>
        </div>
      </div>

      {/* Mini-map Body */}
      {isOpen && (
        <div className="flex-1 relative bg-surface-100">
          <Map
            id="overview-mini-canvas"
            latitude={mainViewState.latitude}
            longitude={mainViewState.longitude}
            zoom={miniZoom}
            attributionControl={false}
            mapStyle={getMapStyle(mapTheme)}
            onClick={handleMapClick}
            // Ensure lightweight performance
            interactive={true}
            dragPan={true}
            scrollZoom={true}
            boxZoom={false}
            doubleClickZoom={false}
            keyboard={false}
          >
            {/* Outline of current viewport extent */}
            {extentGeoJSON && (
              <Source id="overview-viewport-src" type="geojson" data={extentGeoJSON}>
                <Layer
                  id="overview-viewport-fill"
                  type="fill"
                  filter={['==', ['get', 'type'], 'viewport']}
                  paint={{
                    'fill-color': '#ec4899',
                    'fill-opacity': 0.12
                  }}
                />
                <Layer
                  id="overview-viewport-line"
                  type="line"
                  filter={['==', ['get', 'type'], 'viewport']}
                  paint={{
                    'line-color': '#db2777',
                    'line-width': 2,
                    'line-dasharray': [2, 2]
                  }}
                />
                
                {/* fallback center or real center point marker */}
                <Layer
                  id="overview-center-circle"
                  type="circle"
                  filter={['==', ['get', 'type'], 'center']}
                  paint={{
                    'circle-radius': 5,
                    'circle-color': '#ec4899',
                    'circle-stroke-color': '#ffffff',
                    'circle-stroke-width': 1.5
                  }}
                />
                
                {/* Fallback point for when BBox is not active */}
                <Layer
                  id="overview-fallback-circle"
                  type="circle"
                  filter={['has', 'isFallback']}
                  paint={{
                    'circle-radius': 6,
                    'circle-color': '#4f46e5',
                    'circle-stroke-color': '#ffffff',
                    'circle-stroke-width': 2
                  }}
                />
              </Source>
            )}
          </Map>

          {/* Compass / Center Overlay Badge on Map */}
          <div className="absolute bottom-2 left-2 z-10 pointer-events-none bg-surface-900/85 backdrop-blur px-2 py-0.5 rounded-full border border-surface-720 shadow-md">
            <span className="text-[7.5px] font-mono text-zinc-300 font-bold tracking-wider uppercase">
              COCT • {mainViewState.latitude.toFixed(4)}, {mainViewState.longitude.toFixed(4)}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
