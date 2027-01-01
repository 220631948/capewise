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
 *   Mounted within MapPage viewport overlay; receives active layer state
 *   and callbacks from GeospatialProviderRegistry and injectedOpenDataLayers.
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
 *
 * DATA FLOW:
 *   Input:
 *     activeLayers: Array<{ id, title, attribution, provenance, license, color, opacity, visible }>
 *     onRemoveLayer: (layerId: string) => void
 *     onUpdateOpacity: (layerId: string, opacity: number) => void
 *   Output:
 *     Visual attribution tags and layer management events
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Kept full-opacity text-state-error on hidden error layer chips (using
 *     border-dashed instead of opacity-60) to satisfy ui:tokens dimmed semantic state text gate.
 *   - 2026-12-27: Migrated container, header, chips, provenance button, and metadata drawer
 *     to semantic tokens (bg-elevated/95, bg-muted, text-fg-primary, text-fg-secondary,
 *     border-border-default), fixing 1.05:1 light-mode contrast on header/drawer copy.
 *    - 2026-11-29 (unslop pass 8): the header status dot is no longer an animate-ping
 *     ring - the bar reports loaded layers, not live telemetry, so the ping stayed
 *     on permanently (M12). Outer and chip transitions name the property they
 *     change (L17). Provenance badge raised from 9px to 11px (L18).
 *   - 2026-10-28: Replaced bg-surface-900/60 with bg-surface-100/60 and updated text tokens
 *     to text-surface-900 / text-surface-600, fixing 3.07:1 contrast failure on EPSG:4326 badge.
 *   - Built to satisfy CapeWise Layer Lifecycle & Provenance Audit requirements
 *   - Follows Tailwind 4 design system (surface-* and primary-* tokens only)
 *   - Fully accessible with ARIA live regions and keyboard navigation
 *   - Opacity slider touch target enlarged to 24px (h-6 py-2.5) for WCAG 2.5.8 compliance.
 *   - 2026-09-09: Integrated DataAttributionModal for statutory open data licensing and provenance review.
 *   - 2026-10-28 (B3): reverted the neutral-* pin to auto-flipping surface-* chrome
 *     (neutral has no @theme entry and cannot flip; surface-50/100 are the light end).
 *   - 2026-10-26: Normalized attribution bar and details drawer to neutral-900/950 to prevent dark-mode white inversion.
 *
 * AI AGENT NOTES:
 *   - Do not obscure native MapLibre attribution / scale bar controls
 *   - Ensure contrast complies with WCAG 2.2 AA in both light and dark themes
 * ============================================================
 */

import React, { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ShieldCheck,
  Layers,
  X,
  AlertTriangle,
  Eye,
  EyeOff,
  Sliders,
  ChevronUp,
  ChevronDown
} from 'lucide-react';
import type { ProvenanceType, GeospatialLayerSource } from '@/types/geospatialProvider';
import { Button } from '@/components/ui/Button';
import { IconButton } from '@/components/ui/IconButton';
import { cn } from '@/lib/utils';
import { DataAttributionModal } from '@/components/gis/DataAttributionModal';
import { useListDeletionFocus } from '@/hooks/useListDeletionFocus';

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
  layerKind?: 'vector' | 'raster';
  loadStatus?: 'loading' | 'active' | 'error';
  errorMessage?: string;
}

export interface LayerAttributionBarProps {
  activeLayers: ActiveInjectedLayer[];
  onRemoveLayer: (layerId: string) => void;
  onUpdateOpacity?: (layerId: string, opacity: number) => void;
  onToggleVisibility?: (layerId: string) => void;
  className?: string;
}

const PROVENANCE_LABELS: Record<ProvenanceType, { label: string; badgeClass: string }> = {
  live_external_layer: {
    label: 'LIVE UPSTREAM',
    badgeClass: 'bg-primary-500/10 text-primary-700 dark:text-primary-400 border-primary-500/30'
  },
  cached_layer: {
    label: 'CACHED (TIER 1)',
    badgeClass: 'bg-state-success/10 text-state-success border-state-success/30'
  },
  persisted_import: {
    label: 'IMPORTED FEED',
    badgeClass: 'bg-state-info/10 text-primary-700 dark:text-primary-400 border-state-info/30'
  },
  derived_layer: {
    label: 'AI / SPATIAL DERIVED',
    badgeClass: 'bg-state-warning/10 text-state-warning border-state-warning/30'
  }
};

export const LayerAttributionBar: React.FC<LayerAttributionBarProps> = ({
  activeLayers,
  onRemoveLayer,
  onUpdateOpacity,
  onToggleVisibility,
  className
}) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
  const [showProvenanceModal, setShowProvenanceModal] = useState(false);

  const layerIds = useMemo(
    () => (activeLayers || []).map((layer) => layer.id),
    [activeLayers],
  );
  const { registerItemRef, focusAfterDelete } = useListDeletionFocus({
    itemKeys: layerIds,
    resolveFallback: () => document.getElementById('main-content'),
  });

  if (!activeLayers || activeLayers.length === 0) {
    return null;
  }

  const selectedLayer = activeLayers.find(l => l.id === selectedLayerId) || activeLayers[0];
  const failedLayers = activeLayers.filter(l => l.loadStatus === 'error');
  const hasFailures = failedLayers.length > 0;

  return (
    <div
      className={cn(
        'absolute bottom-8 left-14 z-[var(--z-controls,20)] pointer-events-auto',
        className
      )}
      role="region"
      aria-label="Active Map Layer Provenance and Statutory Attributions"
    >
      <div className="bg-elevated/95 backdrop-blur-md border border-border-default rounded-lg shadow-xl overflow-hidden max-w-xl text-xs text-fg-primary">
        {/* Compact Header Bar */}
        <div className="flex items-center justify-between px-3 py-1.5 gap-2 border-b border-border-default">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={cn(
                'relative inline-flex rounded-full h-2 w-2',
                hasFailures ? 'bg-state-error' : 'bg-state-success'
              )}
            ></span>
            <span className="font-semibold text-fg-primary flex items-center gap-1.5 truncate">
              <Layers className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" />
              <span>{activeLayers.length} Active Spatial {activeLayers.length === 1 ? 'Layer' : 'Layers'}</span>
            </span>
            <span className="text-fg-secondary text-[10px] hidden sm:inline">
              (EPSG:4326 WGS84)
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setShowProvenanceModal(true)}
              className="min-h-6 flex items-center gap-1 px-1.5 py-0.5 rounded bg-muted hover:bg-muted/80 text-[10px] text-fg-primary transition-colors border border-border-control"
              title="View statutory data provenance and legal licenses"
            >
              <ShieldCheck className="w-3 h-3 text-state-success" />
              <span className="hidden sm:inline font-medium">Provenance</span>
            </button>
            <IconButton
              type="button"
              size="sm"
              variant="ghost"
              icon={isExpanded ? ChevronDown : ChevronUp}
              label={isExpanded ? 'Collapse attribution details' : 'Expand attribution details'}
              title={isExpanded ? 'Collapse attribution details' : 'Expand attribution details'}
              aria-expanded={isExpanded}
              onClick={() => setIsExpanded(!isExpanded)}
              className="hover:bg-muted text-fg-secondary hover:text-fg-primary"
            />
          </div>
        </div>

        {/* Tile Load Error Banner when any raster overlay fails */}
        {hasFailures && (
          <div
            role="alert"
            className="flex items-center gap-2 px-3 py-1.5 bg-state-error/10 border-b border-state-error/30 text-[11px] text-state-error"
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">
              Tile load failed for {failedLayers.map(l => l.title).join(', ')}.
            </span>
          </div>
        )}

        {/* Horizontal Chip Summary */}
        <div className="flex items-center gap-1.5 px-3 py-1.5 overflow-x-auto scrollbar-none">
          {activeLayers.map(layer => {
            const provConfig = PROVENANCE_LABELS[layer.provenance] || PROVENANCE_LABELS.live_external_layer;
            const isSelected = selectedLayerId === layer.id;
            const isFailed = layer.loadStatus === 'error';
            const isHidden = layer.visible === false;

            return (
              <div
                key={layer.id}
                className={cn(
                  'flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full border text-[11px] whitespace-nowrap transition-colors',
                  isFailed
                    ? isHidden
                      ? 'bg-state-error/10 border-state-error/50 border-dashed text-state-error'
                      : 'bg-state-error/10 border-state-error/50 text-state-error'
                    : isSelected
                      ? isHidden
                        ? 'bg-muted border-primary-500/60 text-fg-primary opacity-60'
                        : 'bg-muted border-primary-500/60 text-fg-primary'
                      : isHidden
                        ? 'bg-muted/60 border-border-default text-fg-secondary hover:border-primary-500/40 opacity-60'
                        : 'bg-muted/60 border-border-default text-fg-secondary hover:border-primary-500/40'
                )}
              >
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => {
                    setSelectedLayerId(layer.id);
                    if (!isExpanded) setIsExpanded(true);
                  }}
                  className="min-h-6 flex items-center gap-1.5 cursor-pointer rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  {isFailed ? (
                    <AlertTriangle className="w-3 h-3 text-state-error shrink-0" aria-hidden="true" />
                  ) : (
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: layer.color || 'var(--color-primary-500)' }}
                      aria-hidden="true"
                    />
                  )}
                  <span className="font-medium truncate max-w-[130px]">{layer.title}</span>
                  <span
                    className={cn(
                      'text-[11px] font-mono px-1 rounded border',
                      isFailed
                        ? 'bg-state-error/15 text-state-error border-state-error/40'
                        : provConfig.badgeClass
                    )}
                  >
                    {isFailed ? 'TILE ERROR' : provConfig.label}
                  </span>
                </button>
                {onToggleVisibility && layer.layerKind === 'raster' && (
                  <IconButton
                    type="button"
                    size="compact"
                    variant="ghost"
                    icon={isHidden ? EyeOff : Eye}
                    iconClassName="w-3 h-3"
                    onClick={() => onToggleVisibility(layer.id)}
                    className="rounded hover:bg-muted text-fg-secondary hover:text-fg-primary"
                    title={isHidden ? `Show ${layer.title} layer` : `Hide ${layer.title} layer`}
                    label={isHidden ? `Show ${layer.title} layer` : `Hide ${layer.title} layer`}
                  />
                )}
                <IconButton
                  ref={registerItemRef(layer.id)}
                  type="button"
                  size="compact"
                  variant="ghost"
                  icon={X}
                  iconClassName="w-3 h-3"
                  onClick={() => {
                    focusAfterDelete(layer.id);
                    onRemoveLayer(layer.id);
                  }}
                  className="rounded hover:bg-muted text-fg-secondary hover:text-state-error ml-0.5"
                  title={`Remove ${layer.title} layer`}
                  label={`Remove ${layer.title} layer`}
                />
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
              className="border-t border-border-default p-3 bg-canvas/80 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h4 className="font-semibold text-fg-primary text-xs flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-state-success" />
                    <span>{selectedLayer.title}</span>
                  </h4>
                  <p className="text-[11px] text-fg-secondary mt-0.5">
                    Attribution: <span className="text-fg-primary">{selectedLayer.attribution}</span>
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-[10px] text-state-error hover:text-state-error hover:bg-state-error/10"
                    onClick={() => {
                      focusAfterDelete(selectedLayer.id);
                      onRemoveLayer(selectedLayer.id);
                    }}
                  >
                    Remove Layer
                  </Button>
                </div>
              </div>

              {selectedLayer.loadStatus === 'error' && (
                <div className="p-2 rounded bg-state-error/10 border border-state-error/30 text-[11px] text-state-error flex items-start gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>
                    {selectedLayer.errorMessage || 'Unable to load raster tiles from upstream provider.'}
                  </span>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2 text-[10px] bg-muted/60 p-2 rounded border border-border-default">
                <div>
                  <span className="text-fg-secondary block">Licensing Policy:</span>
                  <span className="text-fg-primary font-medium truncate block">
                    {selectedLayer.license || 'City of Cape Town Open Data Policy'}
                  </span>
                </div>
                <div>
                  <span className="text-fg-secondary block">Coordinate Reference System:</span>
                  <span className="text-fg-primary font-mono">EPSG:4326 (WGS84)</span>
                </div>
              </div>

              {/* Opacity slider if callback supported */}
              {onUpdateOpacity && (
                <div className="flex items-center justify-between gap-3 pt-1">
                  <span className="text-[11px] text-fg-secondary flex items-center gap-1">
                    <Sliders className="w-3 h-3 text-fg-secondary" />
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
                  <span className="text-[10px] text-fg-secondary font-mono w-8 text-right">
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
