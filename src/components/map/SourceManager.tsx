import React from 'react';
import { Source, Layer } from 'react-map-gl/maplibre';
import { MapSourceContract } from '../../contracts/MapSourceContract';

interface SourceManagerProps {
  sources: MapSourceContract[];
  activeLayerIds: string[];
  layerOpacities?: Record<string, number>;
  themeConfig?: {
    cadastreColor?: string;
    cadastreWidth?: number;
    cadastreOpacity?: number;
  };
}

export const SourceManager: React.FC<SourceManagerProps> = ({ 
  sources, 
  activeLayerIds, 
  layerOpacities = {},
  themeConfig
}) => {
  return (
    <>
      {sources.map(source => {
        // Only render if we have a valid MapLibre source definition
        if (!source.mapLibreSource) return null;

        return (
          <Source key={source.id} id={source.id} {...source.mapLibreSource}>
            {source.isRenderable && source.mapLibreLayers.map(layer => {
              if (activeLayerIds.includes(source.id)) {
                 const opacity = layerOpacities[source.id] ?? 1;
                 const typeOpacityKey = 
                    layer.type === 'raster' ? 'raster-opacity' :
                    layer.type === 'fill' ? 'fill-opacity' :
                    layer.type === 'line' ? 'line-opacity' :
                    layer.type === 'circle' ? 'circle-opacity' :
                    layer.type === 'symbol' ? 'icon-opacity' : null;

                 const updatedPaint = { ...layer.paint } as any;
                 
                 // Apply theme overrides for cadastre layers
                 if (source.category === 'cadastre' && themeConfig) {
                    if (layer.id.includes('fill')) {
                      updatedPaint['fill-opacity'] = (themeConfig.cadastreOpacity || 0.4) * opacity;
                    }
                    if (layer.id.includes('line')) {
                      updatedPaint['line-color'] = themeConfig.cadastreColor || updatedPaint['line-color'];
                      updatedPaint['line-width'] = themeConfig.cadastreWidth || updatedPaint['line-width'];
                      updatedPaint['line-opacity'] = opacity;
                    }
                 } else if (typeOpacityKey) {
                    updatedPaint[typeOpacityKey] = opacity;
                 }
                 
                 const typeOpacityTransitionKey = 
                    layer.type === 'raster' ? 'raster-opacity-transition' :
                    layer.type === 'fill' ? 'fill-opacity-transition' :
                    layer.type === 'line' ? 'line-opacity-transition' :
                    layer.type === 'circle' ? 'circle-opacity-transition' :
                    layer.type === 'symbol' ? 'icon-opacity-transition' : null;

                 if (typeOpacityTransitionKey) {
                    updatedPaint[typeOpacityTransitionKey] = { duration: 300, delay: 0 };
                 }

                 return <Layer key={layer.id} {...layer} paint={updatedPaint} />;
              }
              return null;
            })}
          </Source>
        );
      })}
    </>
  );
};
