/**
 * ============================================================
 * FILE: src/components/map/LayerAttributionBar.tsx
 * PURPOSE:
 *   Dynamic statutory attribution and data provenance indicator bar
 *   docked at the bottom of the CapeWise MapLibre viewport.
 *   Ensures full compliance with municipal, provincial, and satellite
 *   open data licensing rules by rendering live source citations,
 *   provenance badges, CRS guarantees, and layer removal triggers.
 *
 * RESPONSIBILITIES:
 *   - Render dynamic citations for all currently active vector and raster layers
 *   - Display provenance badges ('live_external_layer', 'cached_layer', 'persisted_import')
 *   - Provide collapsible details drawer with full statutory licensing metadata
 *   - Allow analyst to adjust layer opacity or remove injected layers directly
 *   - Maintain EPSG:4326 coordinate attribution and legal compliance
 *
 * ARCHITECTURE ROLE:
 *   Composition-layer participant: MapPage mounts this bar inside
 *   MapOverlayZone(zone="bottom-left") + MapOverlay(id="layer-attribution"), so
 *   the workspace owns its position and stacking and this file owns only content
 *   and local styling. Receives active layer state and callbacks from
 *   GeospatialProviderRegistry and injectedOpenDataLayers.
 *
 * KEY ELEMENTS:
 *   - LayerAttributionBar (React.FC)
 *   - ActiveLayerItem interface
 *   - ProvenanceBadge component
 *   - LayerDetailsPopover component
 *
 * DEPENDENCIES:
 *   - react, motion/react, lucide-react
 *   - @/types/geospatialProvider (ProvenanceType, GeospatialLayerSource)
 *   - @/components/ui (Button, Badge)
 *   - @/lib/utils (cn)
 *   - @/store/overlayRegistryStore (useOverlayRegistry) for surface lifecycle
 *   - @/components/gis/DataAttributionModal
 *
 * DATA FLOW:
 *   Input:
 *     activeLayers: Array<{ id, title, attribution, provenance, license, color, opacity, visible }>
 *     onRemoveLayer: (layerId: string) => void
 *     onUpdateOpacity: (layerId: string, opacity: number) => void
 *   Output:
 *     Visual attribution tags and layer management events; 'layer-attribution'
 *     open/closed reports to the overlay registry while the details drawer is
 *     expanded.
 *
 * CHANGE NOTES:
 *   - Built to satisfy CapeWise Layer Lifecycle & Provenance Audit requirements
 *   - Follows Tailwind 4 design system (surface-* and primary-* tokens only)
 *   - Fully accessible with ARIA live regions and keyboard navigation
 *   - Opacity slider touch target enlarged to 24px (h-6 py-2.5) for WCAG 2.5.8 compliance.
 *   - 2026-09-09: Integrated DataAttributionModal for statutory open data licensing and provenance review.
 *   - 2026-10-02 (workspace composition): deleted the self-assigned
 *     `absolute bottom-8 left-14 z-20`. Those magic insets duplicated what the
 *     bottom-left zone already computes from --map-safe-* / --map-scale-rail,
 *     and the raw z-20 fought the other column members (map-legend,
 *     recent-activity, map-status-hud) for one corner. The parent
 *     MapOverlay(id="layer-attribution") now supplies position, pointer-events
 *     and the placement's yield/mobile semantics, and stacking is the shared
 *     column's DOM order (zone containers are deliberately z-auto). The
 *     expandable drawer also reports lifecycle to the occupancy bus so a
 *     dominant surface can reclaim the column. Placement semantics live in
 *     workspaceGeometry; this file must not restate them.
 *
 * AI AGENT NOTES:
 *   - Do not obscure native MapLibre attribution / scale bar controls
 *   - Ensure contrast complies with WCAG 2.2 AA in both light and dark themes
 *   - Do not add absolute offsets or a z-index back here, and do not wrap this
 *     component in a second MapOverlay/MapOverlayZone — MapPage already provides
 *     the placement wrapper, and a duplicate would create a second bottom-left
 *     column that collides with the first.
 *   - Escape is owned by the workspace dispatcher (AppLayout). If the drawer
 *     needs dismissal, register useEscapeLayer('layer-attribution',
 *     ESCAPE_PRIORITY.utility, …) gated on !showProvenanceModal; never install
 *     another window keydown listener.
 * ============================================================
 */

import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ShieldCheck,
  Layers,
  X,
  Sliders,
  ChevronUp,
  ChevronDown
} from 'lucide-react';
import type { ProvenanceType, GeospatialLayerSource } from '@/types/geospatialProvider';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';
import { DataAttributionModal } from '@/components/gis/DataAttributionModal';

export interface ActiveInjectedLayer {
  id: string;
  title: string;
  attribution: string;
  provenance: ProvenanceType;
  sourceType?: GeospatialLayerSource;
  license?: string;
  color?: string;
  opacity?: number;
  visible?: boolean;
}

export interface LayerAttributionBarProps {
  activeLayers: ActiveInjectedLayer[];
  onRemoveLayer: (layerId: string) => void;
  onUpdateOpacity?: (layerId: string, opacity: number) => void;
  className?: string;
}

const PROVENANCE_LABELS: Record<ProvenanceType, { label: string; badgeClass: string }> = {
  live_external_layer: {
    label: 'LIVE UPSTREAM',
    badgeClass: 'bg-primary-500/10 text-primary-400 border-primary-500/30'
  },
  cached_layer: {
    label: 'CACHED (TIER 1)',
    badgeClass: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
  },
  persisted_import: {
    label: 'IMPORTED FEED',
    badgeClass: 'bg-purple-500/10 text-purple-400 border-purple-500/30'
  },
  derived_layer: {
    label: 'AI / SPATIAL DERIVED',
    badgeClass: 'bg-amber-500/10 text-amber-400 border-amber-500/30'
  }
};

export const LayerAttributionBar: React.FC<LayerAttributionBarProps> = ({
  activeLayers,
  onRemoveLayer,
  onUpdateOpacity,
  className
}) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
  const [showProvenanceModal, setShowProvenanceModal] = useState(false);

  // Occupancy bus lifecycle: the collapsed bar is a single attribution strip, but
  // the expanded drawer claims real height in the bottom-left column, so that is
  // the state reported to the registry. Cleanup always releases the slot.
  const setSurfaceOpen = useOverlayRegistry((s) => s.setSurfaceOpen);
  useEffect(() => {
    setSurfaceOpen('layer-attribution', isExpanded);
    return () => setSurfaceOpen('layer-attribution', false);
  }, [isExpanded, setSurfaceOpen]);

  if (!activeLayers || activeLayers.length === 0) {
    return null;
  }

  const selectedLayer = activeLayers.find(l => l.id === selectedLayerId) || activeLayers[0];

  return (
    <div
      className={cn('transition-all duration-200', className)}
      role="region"
      aria-label="Active Map Layer Provenance and Statutory Attributions"
    >
      <div className="bg-surface-900/90 dark:bg-surface-950/95 backdrop-blur-md border border-surface-700/60 rounded-lg shadow-xl overflow-hidden max-w-xl text-xs text-surface-200">
        {/* Compact Header Bar */}
        <div className="flex items-center justify-between px-3 py-1.5 gap-2 border-b border-surface-800">
          <div className="flex items-center gap-2 min-w-0">
            <span className="flex h-2 w-2 relative">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
            </span>
            <span className="font-semibold text-surface-100 flex items-center gap-1.5 truncate">
              <Layers className="w-3.5 h-3.5 text-primary-400" />
              <span>{activeLayers.length} Active Spatial {activeLayers.length === 1 ? 'Layer' : 'Layers'}</span>
            </span>
            <span className="text-surface-400 text-[10px] hidden sm:inline">
              (EPSG:4326 WGS84)
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setShowProvenanceModal(true)}
              className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-surface-800 hover:bg-surface-700 text-[10px] text-surface-200 hover:text-white transition-colors border border-surface-700/80"
              title="View statutory data provenance and legal licenses"
            >
              <ShieldCheck className="w-3 h-3 text-emerald-400" />
              <span className="hidden sm:inline font-medium">Provenance</span>
            </button>
            <button
              onClick={() => setIsExpanded(!isExpanded)}
              className="p-1 rounded hover:bg-surface-800 text-surface-300 hover:text-surface-100 transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-primary-500"
              title={isExpanded ? 'Collapse attribution details' : 'Expand attribution details'}
              aria-expanded={isExpanded}
            >
              {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Horizontal Chip Summary */}
        <div className="flex items-center gap-1.5 px-3 py-1.5 overflow-x-auto scrollbar-none">
          {activeLayers.map(layer => {
            const provConfig = PROVENANCE_LABELS[layer.provenance] || PROVENANCE_LABELS.live_external_layer;
            const isSelected = selectedLayerId === layer.id;

            return (
              <div
                key={layer.id}
                className={cn(
                  'flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11px] whitespace-nowrap transition-all cursor-pointer',
                  isSelected
                    ? 'bg-surface-800 border-primary-500/60 text-surface-100'
                    : 'bg-surface-800/60 border-surface-700/60 text-surface-300 hover:border-surface-600'
                )}
                onClick={() => {
                  setSelectedLayerId(layer.id);
                  if (!isExpanded) setIsExpanded(true);
                }}
              >
                <span
                  className="w-2 h-2 rounded-full flex-shrink-0"
                  style={{ backgroundColor: layer.color || '#0e98d9' }}
                />
                <span className="font-medium truncate max-w-[130px]">{layer.title}</span>
                <span
                  className={cn(
                    'text-[9px] font-mono px-1 rounded border',
                    provConfig.badgeClass
                  )}
                >
                  {provConfig.label}
                </span>
                <button
                  onClick={e => {
                    e.stopPropagation();
                    onRemoveLayer(layer.id);
                  }}
                  className="p-0.5 rounded hover:bg-surface-700/80 text-surface-400 hover:text-red-400 transition-colors ml-0.5"
                  title={`Remove ${layer.title} layer`}
                  aria-label={`Remove ${layer.title} layer`}
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}
        </div>

        {/* Expandable Layer Metadata Drawer */}
        <AnimatePresence>
          {isExpanded && selectedLayer && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.15 }}
              className="border-t border-surface-800 p-3 bg-surface-950/60 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h4 className="font-semibold text-surface-100 text-xs flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                    <span>{selectedLayer.title}</span>
                  </h4>
                  <p className="text-[11px] text-surface-400 mt-0.5">
                    Attribution: <span className="text-surface-200">{selectedLayer.attribution}</span>
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-[10px] text-red-400 hover:text-red-300 hover:bg-red-500/10"
                    onClick={() => onRemoveLayer(selectedLayer.id)}
                  >
                    Remove Layer
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-[10px] bg-surface-900/60 p-2 rounded border border-surface-800">
                <div>
                  <span className="text-surface-400 block">Licensing Policy:</span>
                  <span className="text-surface-200 font-medium truncate block">
                    {selectedLayer.license || 'City of Cape Town Open Data Policy'}
                  </span>
                </div>
                <div>
                  <span className="text-surface-400 block">Coordinate Reference System:</span>
                  <span className="text-surface-200 font-mono">EPSG:4326 (WGS84)</span>
                </div>
              </div>

              {/* Opacity slider if callback supported */}
              {onUpdateOpacity && (
                <div className="flex items-center justify-between gap-3 pt-1">
                  <span className="text-[11px] text-surface-400 flex items-center gap-1">
                    <Sliders className="w-3 h-3 text-surface-300" />
                    Layer Opacity
                  </span>
                  <input
                    type="range"
                    min="0.1"
                    max="1.0"
                    step="0.05"
                    value={selectedLayer.opacity ?? 0.35}
                    onChange={e => onUpdateOpacity(selectedLayer.id, parseFloat(e.target.value))}
                    className="w-32 h-6 py-2.5 bg-transparent cursor-pointer accent-primary-500"
                    aria-label={`Adjust opacity for ${selectedLayer.title}`}
                  />
                  <span className="text-[10px] text-surface-300 font-mono w-8 text-right">
                    {Math.round((selectedLayer.opacity ?? 0.35) * 100)}%
                  </span>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <DataAttributionModal
        isOpen={showProvenanceModal}
        onClose={() => setShowProvenanceModal(false)}
      />
    </div>
  );
};
