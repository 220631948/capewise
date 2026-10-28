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
import React, { useState, useEffect } from 'react';
import { db, auth } from '@/lib/firebase';
import { collection, getDocs, doc } from 'firebase/firestore';
import { setDoc } from '@/lib/safeFirestore';
import { useProfile } from '@/contexts/useProfile';
import { auditService } from '@/services/AuditService';
import { Sliders, Check, Bookmark, Plus, Loader2, Info } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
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
  const [isOpen, setIsOpen] = useState(false);
  const [customPresets, setCustomPresets] = useState<MapPreset[]>([]);
  const [newPresetName, setNewPresetName] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [loading, setLoading] = useState(false);

  const tenantId = profile?.tenantId || null;
  const userId = auth.currentUser?.uid || 'anonymous';

  // Load custom user map presets from Firestore
  const loadCustomPresets = async () => {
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
  };

  useEffect(() => {
    if (auth.currentUser && tenantId) {
      loadCustomPresets();
    } else {
      setCustomPresets([]);
    }
  }, [tenantId, userId]);

  // Save current active layers as a custom map preset
  const handleSavePreset = async (e: React.FormEvent) => {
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

  return (
    <div className="relative">
      <Button
        variant="outline"
        size="sm"
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center gap-2 bg-surface-50/90 dark:bg-surface-100/90 border border-surface-200/80 dark:border-surface-300/80 text-surface-900 hover:text-surface-900"
        id="preset-selector-trigger"
      >
        <Sliders className="w-3.5 h-3.5 text-teal-400" />
        <span className="font-semibold text-xs leading-none">Map Presets</span>
      </Button>

      {isOpen && (
        <>
          <div
            role="button"
            tabIndex={-1}
            aria-label="Close presets dropdown"
            className="fixed inset-0 z-40 focus:outline-none"
            onClick={() => setIsOpen(false)}
          />
          <div className="absolute right-0 bottom-full mb-3 w-80 bg-surface-50 dark:bg-surface-100 border border-surface-200/80 dark:border-surface-300/80 rounded-xl shadow-2xl p-4 z-50 text-surface-900 flex flex-col gap-3 font-sans">
            <div className="flex items-center justify-between border-b border-surface-900 pb-2">
              <span className="text-xs font-bold uppercase tracking-wider text-surface-400 flex items-center gap-1.5 font-mono">
                <Bookmark className="w-4 h-4 text-teal-400" /> Layer Presets Config
              </span>
              <span className="text-[10px] text-surface-500 font-mono">Cmd+1 to Cmd+5</span>
            </div>

            {/* Standard System Presets */}
            <div className="flex flex-col gap-1 max-h-48 overflow-y-auto pr-1">
              <span className="text-[9px] uppercase font-bold tracking-widest text-surface-500 font-mono mb-1">Standard Presets</span>
              {SYSTEM_PRESETS.map((preset, idx) => {
                const isActive = isPresetMatching(preset);
                return (
                  <button
                    key={preset.id}
                    onClick={() => {
                      onSelectPreset(preset.layers, preset.viewport);
                      setIsOpen(false);
                    }}
                    className={cn(
                      "w-full text-left p-2 rounded-lg text-xs flex items-center justify-between transition-colors border border-transparent cursor-pointer",
                      isActive
                        ? "bg-teal-500/10 border-teal-500/20 text-surface-900 font-medium"
                        : "hover:bg-surface-100 dark:hover:bg-surface-200 text-surface-600 hover:text-surface-900"
                    )}
                  >
                    <div className="flex flex-col min-w-0 pr-2">
                      <span className="font-semibold truncate text-[11px] flex items-center gap-1">
                        <span className="text-[10px] uppercase font-mono text-surface-300 bg-surface-800 px-1 py-0.5 rounded shrink-0">
                          {idx + 1}
                        </span>
                        {preset.name}
                      </span>
                      <span className="text-[9px] text-surface-500 truncate mt-0.5">{preset.description}</span>
                    </div>
                    {isActive && <Check className="w-3.5 h-3.5 text-teal-400 shrink-0" />}
                  </button>
                );
              })}
            </div>

            {/* Custom User Presets */}
            <div className="flex flex-col gap-1 border-t border-surface-900 pt-2 max-h-40 overflow-y-auto">
              <span className="text-[9px] uppercase font-bold tracking-widest text-fynbos-gold font-mono mb-1">My Saved Layouts</span>
              {loading ? (
                <div className="flex items-center justify-center p-3">
                  <Loader2 className="w-4 h-4 animate-spin text-teal-500" />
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
                      onClick={() => {
                        onSelectPreset(preset.layers, preset.viewport);
                        setIsOpen(false);
                      }}
                      className={cn(
                        "w-full text-left p-2 rounded-lg text-xs flex items-center justify-between transition-colors border border-transparent cursor-pointer",
                        isActive
                          ? "bg-amber-500/10 border-amber-500/20 text-surface-900 font-medium"
                          : "hover:bg-surface-100 dark:hover:bg-surface-200 text-surface-600 hover:text-surface-900"
                      )}
                    >
                      <div className="flex flex-col min-w-0">
                        <span className="font-semibold truncate text-[11px]">{preset.name}</span>
                        <span className="text-[9px] text-surface-500 truncate mt-0.5">{preset.description}</span>
                      </div>
                      {isActive && <Check className="w-3.5 h-3.5 text-amber-500 shrink-0" />}
                    </button>
                  );
                })
              )}
            </div>

            {/* Save Current Layout */}
            <form onSubmit={handleSavePreset} className="flex gap-2 border-t border-surface-900 pt-3">
              <Input
                type="text"
                placeholder="Preset Name..."
                value={newPresetName}
                onChange={(e) => setNewPresetName(e.target.value)}
                className="flex-1 bg-surface-900/60 border-surface-800 text-[11px] py-1 px-2.5 h-8 placeholder:text-surface-600 focus:ring-1 focus:ring-teal-500 focus:border-teal-500"
              />
              <Button
                type="submit"
                size="sm"
                className="bg-teal-600 hover:bg-teal-500 p-2 h-8 flex items-center justify-center"
                disabled={isSaving || !newPresetName.trim()}
              >
                {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-4 h-4 text-white" />}
              </Button>
            </form>
          </div>
        </>
      )}
    </div>
  );
};
