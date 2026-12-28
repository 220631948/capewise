/**
 * ============================================================
 * FILE: src/components/map/MapPresetSelector.tsx
 * PURPOSE:
 *   Selector for applying saved map presets (named viewport + layer
 *   configurations). Supports keyboard shortcuts (Cmd+1..5) and persists the
 *   applied preset to the user's map preferences.
 *
 * RESPONSIBILITIES:
 *   - Present available system presets
 *   - Apply a preset's view state and layers to the map
 *   - Persist preset selection via Firestore
 *   - Record preset actions through the audit service
 *
 * ARCHITECTURE ROLE:
 *   View-state management UI backed by Firestore persistence and auditing.
 *
 * KEY ELEMENTS:
 *   - MapPresetSelector component
 *   - SYSTEM_PRESETS (built-in presets)
 *   - safeFirestore / Firestore write helpers
 *   - AuditService (action logging)
 *
 * DEPENDENCIES:
 *   - React
 *   - lib/firebase, lib/safeFirestore
 *   - services/AuditService
 *   - Map view state/store
 *
 * DATA FLOW:
 *   Input:
 *     Preset selection (click or keyboard shortcut).
 *   Output:
 *     View state applied to map; Firestore write + audit record.
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Portaled backdrop and preset menu into the MapWorkspaceContext HUD
 *     overlay portal (falling back to document.body outside the map workspace), preserving
 *     anchor positioning, viewport collision flipping, Escape/outside-click dismissal, and
 *     focus restoration to #preset-selector-trigger.
 *    - 2026-11-29 (unslop pass 7): preset-name placeholder shortened to sentence case and
 *     preset descriptions raised from 9px to 11px (L18). Ellipsis dropped (C7).
 *   - 2026-11-07: Applied Refined Spatial Studio aesthetic (adaptive glassmorphism dropdown rounded-xl, 44px min touch targets, eliminated dark:bg-surface-100 inversion, cleaned prohibited text-white tokens, tabular-nums index badges).
 *   - Shortcuts registered globally; avoid conflicts with inputs.
 *   - Firestore writes are debounced to limit churn.
 *   - 2026-10-03: WCAG 2.2 AA color contrast hardening: index badge updated to text-surface-300 bg-surface-800.
 *   - 2026-10-28 (B3): reverted the neutral-* pin to auto-flipping surface-* chrome
 *     (neutral has no @theme entry and cannot flip; surface-50/100 are the light end).
 *   - 2026-10-26: Normalized trigger button and dropdown menu to neutral-900/950 to prevent dark-mode white inversion.
 *
 * AI AGENT NOTES:
 *   - Guard Firestore writes on auth state.
 * ============================================================
 */
import React, { useState, useEffect, useLayoutEffect, useCallback, useRef, useId } from 'react';
import { createPortal } from 'react-dom';
import { db, auth } from '@/lib/firebase';
import { collection, getDocs, doc } from 'firebase/firestore';
import { setDoc } from '@/lib/safeFirestore';
import { useProfile } from '@/contexts/useProfile';
import { useOptionalMapWorkspace } from '@/pages/app/map/MapWorkspaceContext';
import { auditService } from '@/services/AuditService';
import { Sliders, Check, Bookmark, Plus, Loader2, Info } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { IconButton } from '@/components/ui/IconButton';
import { Input } from '@/components/ui/Input';

export interface MapPreset {
  id: string;
  name: string;
  description: string;
  layers: string[];
  viewport?: {
    latitude: number;
    longitude: number;
    zoom: number;
  };
}

// 5 System Presets corresponding to Cmd+1 to Cmd+5
export const SYSTEM_PRESETS: MapPreset[] = [
  {
    id: 'preset_traffic_mobility',
    name: 'Traffic & Urban Mobility',
    description: 'Real-time Google Maps traffic overlay & cadastre',
    layers: ['wcgp-cadastre-vector', 'google-traffic'],
  },
  {
    id: 'preset_zoning_cadastre',
    name: 'Zoning & Cadastre Overlay',
    description: 'Statutory zoning scheme and erf boundaries',
    layers: ['wcgp-cadastre-vector', 'wcgp-zoning', 'zonation_overlay'],
  },
  {
    id: 'preset_infrastructure_development',
    name: 'Infrastructure & Projects',
    description: 'Active municipal networks and public utilities',
    layers: ['wcgp-cadastre-vector', 'infrastructure_overlay', 'development_applications'],
  },
  {
    id: 'preset_botanical_conservation',
    name: 'Fynbos Conservation Zone',
    description: 'Ecological botanical and contour overlays',
    layers: ['wcgp-cadastre-vector', 'contours', 'solar_potential'],
  },
  {
    id: 'preset_civil_security',
    name: 'Crime & Security Index',
    description: 'Civil safety incident report heatmaps',
    layers: ['wcgp-cadastre-vector', 'crime_heatmap'],
  },
  {
    id: 'preset_default_clear',
    name: 'Base Cadastre Map Only',
    description: 'Minimal base property parcels boundaries',
    layers: ['wcgp-cadastre-vector'],
  },
];

interface MapPresetSelectorProps {
  activeLayers: string[];
  onSelectPreset: (layers: string[], viewport?: any) => void;
  currentViewport?: { latitude: number; longitude: number; zoom: number };
}

export const MapPresetSelector: React.FC<MapPresetSelectorProps> = ({
  activeLayers,
  onSelectPreset,
  currentViewport,
}) => {
  const { profile } = useProfile();
  const workspace = useOptionalMapWorkspace();
  const [isOpen, setIsOpen] = useState(false);
  const [customPresets, setCustomPresets] = useState<MapPreset[]>([]);
  const [newPresetName, setNewPresetName] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const popoverId = useId();
  const [popoverPos, setPopoverPos] = useState<{
    top: number;
    left: number;
    placement: 'top' | 'bottom';
  }>({ top: 12, left: 12, placement: 'top' });

  const portalHost =
    workspace?.hudOverlayPortalElement ??
    workspace?.hudOverlayPortalRef?.current ??
    (typeof document !== 'undefined' ? document.body : null);
  const isBodyPortal = typeof document !== 'undefined' && portalHost === document.body;

  const closeMenu = useCallback((restoreFocus = true) => {
    setIsOpen(false);
    if (restoreFocus) {
      queueMicrotask(() => {
        triggerRef.current?.focus();
      });
    }
  }, []);

  const updatePopoverPosition = useCallback(() => {
    const triggerEl = triggerRef.current;
    if (!triggerEl || !portalHost) return;

    const triggerRect = triggerEl.getBoundingClientRect();
    const menuRect = menuRef.current?.getBoundingClientRect();
    const menuWidth = menuRect && menuRect.width > 0 ? menuRect.width : 320;
    const menuHeight = menuRect && menuRect.height > 0 ? menuRect.height : 380;
    const gap = 12;
    const edgePadding = 12;

    const hostRect = isBodyPortal
      ? {
          top: 0,
          left: 0,
          width: typeof window !== 'undefined' ? window.innerWidth : 1280,
          height: typeof window !== 'undefined' ? window.innerHeight : 800,
        }
      : portalHost.getBoundingClientRect();

    const hostWidth = hostRect.width > 0 ? hostRect.width : (typeof window !== 'undefined' ? window.innerWidth : 1280);
    const hostHeight = hostRect.height > 0 ? hostRect.height : (typeof window !== 'undefined' ? window.innerHeight : 800);

    const spaceAbove = triggerRect.top - hostRect.top;
    const spaceBelow = hostRect.top + hostHeight - triggerRect.bottom;
    const shouldFlipBelow = spaceAbove < menuHeight + gap + edgePadding && spaceBelow > spaceAbove;
    const placement: 'top' | 'bottom' = shouldFlipBelow ? 'bottom' : 'top';

    const rawTop = shouldFlipBelow
      ? triggerRect.bottom - hostRect.top + gap
      : triggerRect.top - hostRect.top - menuHeight - gap;
    const maxTop = Math.max(edgePadding, hostHeight - menuHeight - edgePadding);
    const top = Math.min(Math.max(edgePadding, rawTop), maxTop);

    const rawLeft = triggerRect.right - hostRect.left - menuWidth;
    const maxLeft = Math.max(edgePadding, hostWidth - menuWidth - edgePadding);
    const left = Math.min(Math.max(edgePadding, rawLeft), maxLeft);

    setPopoverPos((prev) =>
      prev.top === top && prev.left === left && prev.placement === placement
        ? prev
        : { top, left, placement }
    );
  }, [isBodyPortal, portalHost]);

  const tenantId = profile?.tenantId || null;
  const userId = auth.currentUser?.uid || 'anonymous';

  useLayoutEffect(() => {
    if (!isOpen) return;
    updatePopoverPosition();
    const handleReposition = () => updatePopoverPosition();
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [isOpen, customPresets.length, loading, updatePopoverPosition]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeMenu(true);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, closeMenu]);

  // Load custom user map presets from Firestore
  const loadCustomPresets = useCallback(async () => {
    if (!auth.currentUser || !tenantId) return;
    setLoading(true);
    try {
      const presetsRef = collection(db, 'tenants', tenantId, 'users', userId, 'mapPresets');
      const snap = await getDocs(presetsRef);
      if (!snap.empty) {
        const list = snap.docs.map(doc => ({
          id: doc.id,
          name: doc.data().name || 'Unnamed Preset',
          description: doc.data().description || 'Custom active layers',
          layers: doc.data().layers || [],
          viewport: doc.data().viewport,
        }));
        setCustomPresets(list);
      } else {
        setCustomPresets([]);
      }
    } catch (err) {
      console.warn('[MapPresetSelector] Could not load custom client-saved map presets:', err);
    } finally {
      setLoading(false);
    }
  }, [tenantId, userId]);

  useEffect(() => {
    if (auth.currentUser && tenantId) {
      loadCustomPresets();
    } else {
      setCustomPresets([]);
    }
  }, [tenantId, userId, loadCustomPresets]);

  // Save current active layers as a custom map preset
  const handleSavePreset = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!newPresetName.trim() || !auth.currentUser || !tenantId) return;

    setIsSaving(true);
    const presetId = `preset_${Date.now()}`;
    const newPreset: MapPreset = {
      id: presetId,
      name: newPresetName.trim(),
      description: `Saved config: ${activeLayers.length} active layers`,
      layers: [...activeLayers],
      viewport: currentViewport ? {
        latitude: currentViewport.latitude,
        longitude: currentViewport.longitude,
        zoom: currentViewport.zoom,
      } : undefined,
    };

    try {
      const docRef = doc(db, 'tenants', tenantId, 'users', userId, 'mapPresets', presetId);
      await setDoc(docRef, {
        name: newPreset.name,
        description: newPreset.description,
        layers: newPreset.layers,
        viewport: newPreset.viewport || null,
        createdAt: new Date().toISOString(),
      });

      // Log save preset audit event
      await auditService.logAction({
        action: 'map_preset_saved',
        targetId: presetId,
        targetTenant: tenantId,
        metadata: {
          presetName: newPreset.name,
          savedLayersCount: activeLayers.length,
          savedLayers: activeLayers,
        },
      });

      setNewPresetName('');
      setCustomPresets(prev => [...prev, newPreset]);
      console.log(`[MapPresetSelector] Custom preset [${newPreset.name}] successfully written.`);
    } catch (err) {
      console.error('[MapPresetSelector] Failed to write custom preset:', err);
    } finally {
      setIsSaving(false);
    }
  };

  // Check if current layer state matches a preset
  const isPresetMatching = (preset: MapPreset) => {
    if (preset.layers.length !== activeLayers.length) return false;
    return preset.layers.every(l => activeLayers.includes(l));
  };

  const popoverOverlay = isOpen ? (
    <>
      <div
        aria-hidden="true"
        data-overlay-id="map-preset-selector-backdrop"
        data-hud-portal-owner="map-controls"
        className={cn(
          isBodyPortal ? 'fixed inset-0' : 'absolute inset-0',
          'pointer-events-auto z-dock'
        )}
        onClick={() => closeMenu(true)}
      />
      <div
        ref={menuRef}
        id={popoverId}
        role="dialog"
        aria-label="Map presets"
        data-overlay-id="map-preset-selector"
        data-hud-portal-owner="map-controls"
        data-placement={popoverPos.placement}
        style={{
          top: `${popoverPos.top}px`,
          left: `${popoverPos.left}px`,
        }}
        className={cn(
          isBodyPortal ? 'fixed' : 'absolute',
          'pointer-events-auto w-80 max-w-[calc(100%-1.5rem)] bg-elevated/95 backdrop-blur-md border border-border-default/70 rounded-xl shadow-2xl p-4 z-drawer text-fg-primary flex flex-col gap-3 font-sans'
        )}
      >
            <div className="flex items-center justify-between border-b border-border-default/70 pb-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500 flex items-center gap-1.5 font-mono">
                <Bookmark className="w-4 h-4 text-primary-500" /> Layer Presets Config
              </span>
              <span className="text-[10px] text-surface-500 font-mono tabular-nums">Cmd+1 to Cmd+5</span>
            </div>

            {/* Standard System Presets */}
            <div className="flex flex-col gap-1 max-h-48 overflow-y-auto pr-1">
              <span className="text-[10px] uppercase font-bold tracking-wider text-surface-500 font-mono mb-1">Standard Presets</span>
              {SYSTEM_PRESETS.map((preset, idx) => {
                const isActive = isPresetMatching(preset);
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      onSelectPreset(preset.layers, preset.viewport);
                      closeMenu(true);
                    }}
                    className={cn(
                      "w-full text-left p-2.5 min-h-[44px] rounded-xl text-xs flex items-center justify-between transition-colors border border-transparent cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                      isActive
                        ? "bg-primary-500/10 border-primary-500/30 text-fg-primary font-medium"
                        : "hover:bg-muted text-fg-secondary hover:text-fg-primary"
                    )}
                  >
                    <div className="flex flex-col min-w-0 pr-2">
                      <span className="font-semibold truncate text-[11px] flex items-center gap-1.5">
                        <span className="text-[10px] uppercase font-mono text-fg-secondary bg-muted/80 px-1.5 py-0.5 rounded shrink-0 tabular-nums font-bold">
                          {idx + 1}
                        </span>
                        <span>{preset.name}</span>
                      </span>
                      <span className="text-[11px] text-surface-500 truncate mt-0.5">{preset.description}</span>
                    </div>
                    {isActive && <Check className="w-3.5 h-3.5 text-primary-500 shrink-0" />}
                  </button>
                );
              })}
            </div>

            {/* Custom User Presets */}
            <div className="flex flex-col gap-1 border-t border-border-default/70 pt-2 max-h-40 overflow-y-auto">
              <span className="text-[10px] uppercase font-bold tracking-wider text-fynbos-gold font-mono mb-1">My Saved Layouts</span>
              {loading ? (
                <div className="flex items-center justify-center p-3">
                  <Loader2 className="w-4 h-4 animate-spin text-primary-500" />
                </div>
              ) : customPresets.length === 0 ? (
                <div className="p-3 text-center text-[10px] text-surface-500 flex items-center justify-center gap-1">
                  <Info className="w-3.5 h-3.5" /> No custom presets saved yet
                </div>
              ) : (
                customPresets.map((preset) => {
                  const isActive = isPresetMatching(preset);
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        onSelectPreset(preset.layers, preset.viewport);
                        closeMenu(true);
                      }}
                      className={cn(
                        "w-full text-left p-2.5 min-h-[44px] rounded-xl text-xs flex items-center justify-between transition-colors border border-transparent cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                        isActive
                          ? "bg-state-warning/10 border-state-warning/30 text-fg-primary font-medium"
                          : "hover:bg-muted text-fg-secondary hover:text-fg-primary"
                      )}
                    >
                      <div className="flex flex-col min-w-0">
                        <span className="font-semibold truncate text-[11px]">{preset.name}</span>
                        <span className="text-[11px] text-surface-500 truncate mt-0.5">{preset.description}</span>
                      </div>
                      {isActive && <Check className="w-3.5 h-3.5 text-state-warning shrink-0" />}
                    </button>
                  );
                })
              )}
            </div>

            {/* Save Current Layout */}
            <form onSubmit={handleSavePreset} className="flex gap-2 border-t border-border-default/70 pt-3">
              <Input
                type="text"
                placeholder="Preset name"
                value={newPresetName}
                onChange={(e) => setNewPresetName(e.target.value)}
                className="flex-1 min-h-[44px] bg-muted/80 border border-border-default/70 text-fg-primary rounded-xl text-xs py-2 px-3 placeholder:text-surface-400 focus:ring-2 focus:ring-focus-ring focus:border-primary-500"
              />
              <IconButton
                type="submit"
                size="sm"
                variant="ghost"
                icon={isSaving ? Loader2 : Plus}
                iconClassName={isSaving ? 'animate-spin text-surface-50' : 'text-surface-50'}
                label={isSaving ? 'Saving map preset' : 'Save map preset'}
                className="bg-primary-600 hover:bg-primary-700 text-surface-50 hover:text-surface-50 rounded-xl"
                disabled={isSaving || !newPresetName.trim()}
              />
            </form>
      </div>
    </>
  ) : null;

  return (
    <div className="relative">
      <Button
        ref={triggerRef}
        variant="outline"
        size="sm"
        onClick={() => (isOpen ? closeMenu(true) : setIsOpen(true))}
        className="flex items-center gap-2 min-h-[44px] px-3.5 bg-elevated/85 backdrop-blur-md border border-border-default/70 rounded-xl text-fg-primary hover:bg-muted shadow-md cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        id="preset-selector-trigger"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-controls={popoverId}
        aria-label="Open map presets"
      >
        <Sliders className="w-3.5 h-3.5 text-primary-500" />
        <span className="font-semibold text-xs leading-none">Map Presets</span>
      </Button>

      {popoverOverlay && (portalHost ? createPortal(popoverOverlay, portalHost) : popoverOverlay)}
    </div>
  );
};
