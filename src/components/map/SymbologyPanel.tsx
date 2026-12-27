/**
 * ============================================================
 * FILE: src/components/map/SymbologyPanel.tsx
 * PURPOSE:
 *   Symbology configuration panel for CapeWise vector layers.
 *   Provides UI for Unique Values, Graduated Colours, Graduated Symbols,
 *   and Proportional Symbols renderers with full classification,
 *   colour scheme, and labelling controls.
 *
 * RESPONSIBILITIES:
 *   - Renderer type selector (Unique Values / Graduated Colours / Graduated Symbols / Proportional)
 *   - Field selector (attribute to map)
 *   - Classification method & class count
 *   - Colour scheme picker
 *   - Manual break editor
 *   - Colour ramp editor
 *   - Label configuration
 *   - Live preview of MapLibre paint properties
 *
 * ARCHITECTURE ROLE:
 *   Part B.7-B.11 Cartography. Mounted in LayerPanel or as
 *   standalone drawer for layer configuration.
 *
 * KEY ELEMENTS:
 *   - SymbologyPanel (main component)
 *   - RendererTypeTabs
 *   - FieldSelector
 *   - ClassificationControls
 *   - ColourSchemePicker
 *   - ManualBreaksEditor
 *   - ColourRampEditor
 *   - LabelConfigEditor
 *
 * DEPENDENCIES:
 *   - React, Radix UI primitives
 *   - classificationService, colourSchemeService, graduatedColoursRendererService
 *   - UI primitives (Button, Card, Select, Slider, Input, Tabs)
 *
 * DATA FLOW:
 *   Input: Layer config, available fields, active layer data
 *   Output: Updated layer symbology config (saved to layer registry)
 *
 * CHANGE NOTES:
 *   - 2026-11-12: Created for Phase 3 Cartography (Parts B.7-B.11)
 *   - Extends ThematicStyles palette system
 *   - Integrates with ActiveVectorLayer rendering
 * ============================================================
 *   - 2026-11-29 (symbology loop): classification is now persisted into the config as `breaks` for both graduated renderers, so Jenks/quantile/equal-interval/geometric/standard-deviation reach the map. The preview alone was a dead end because the renderer needs the boundaries to build a step expression.
 *   - 2026-12-26: Offloaded classification to a dedicated Web Worker via `useClassificationWorker` with debounced slider dispatches, split visual-only graduated-colour controls (`handleGraduatedVisualChange`) from classification controls (`handleClassificationChange` / `handleGraduatedSymbolsClassificationChange`), exported pure state transition helpers, and eliminated stale `localConfig` closures.
 */

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { cn } from '@/lib/utils';
import { ShieldAlert } from 'lucide-react';
import { layerDataRights, type LayerDataRights } from '@/registry/mapLayerRegistry';


import { Input } from '@/components/ui/Input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Label } from '@/components/ui/Label';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';
import { Switch } from '@/components/ui/Switch';
import { Checkbox } from '@/components/ui/Checkbox';
import classificationService, {
  ClassificationMethod,
  formatBreakLabel,
  type ClassificationResult,
} from '@/services/classificationService';
import { getSchemeColours, listColourSchemes, ColourSchemeType } from '@/services/colourSchemeService';
import { useClassificationWorker } from '@/hooks/useClassificationWorker';
interface SymbologySliderProps {
  id?: string | undefined;
  value?: number[];
  min: number;
  max: number;
  step?: number;
  onValueChange?: (value: number[]) => void;
  className?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-valuetext'?: string;
}

const Slider = ({
  id,
  value,
  min,
  max,
  step,
  onValueChange,
  className,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  'aria-valuetext': ariaValueText,
}: SymbologySliderProps) => (
  <input
    id={id}
    type="range"
    min={min}
    max={max}
    step={step}
    value={value?.[0] ?? 0}
    onChange={(e) => onValueChange?.([parseFloat(e.target.value)])}
    className={className}
    aria-label={ariaLabel}
    aria-labelledby={ariaLabelledBy}
    aria-valuetext={ariaValueText}
  />
);


/**
 * The rights notice shown above every renderer control.
 *
 * Owner-confirmed intent (design doc, owner decision 2026-11-30): ONE neutral
 * body, and the reproduction claim the `restricted` branch used to make —
 * "the publisher reserves reproduction and transmission of this data" —
 * removed, because the retrieved CoCT Open Data Terms of Use (verified in the
 * Phase 0 reconciliation) does not support it. The token-compliance reviewer
 * then caught that a single TITLE is false for a restricted layer — a decision
 * IS on file for `zoning_dms` — so the title states the record factually while
 * the body stays identical. Title split pending owner ratification.
 */
export function rightsNoticeFor(rights: LayerDataRights): {
  tone: 'error' | 'warning';
  title: string;
  body: string;
} {
  return {
    tone: rights === 'restricted' ? 'error' : 'warning',
    title: rights === 'restricted'
      ? 'Re-styling this layer is not permitted'
      : 'No rights decision is recorded for this layer',
    body: 'Configured symbology is withheld; the layer renders as published in the meantime.',
  };
}

export interface SymbologyPanelProps {
  /** Active layer ID */
  layerId: string;
  /** Available attribute fields from layer data */
  fields: Array<{ name: string; type: string; alias?: string }>;
  /** Current layer symbology config */
  config?: LayerSymbologyConfig;
  /** Callback when config changes */
  onConfigChange: (config: LayerSymbologyConfig) => void;
  /** Sample data values for classification preview */
  sampleValues?: (number | null | undefined)[];
  /** Whether panel is in compact mode */
  compact?: boolean;
}

export interface LayerSymbologyConfig {
  rendererType: RendererType;
  valueField: string;
  // Unique Values
  uniqueValueConfig?: {
    field: string;
    colourScheme: string;
    categories: Array<{ value: string; label: string; colour: string; visible: boolean }>;
  };
  // Graduated Colours
  graduatedColoursConfig?: {
    field: string;
    method: ClassificationMethod;
    classCount: number;
    colourScheme: string;
    reverseColours: boolean;
    fillOpacity: number;
    outlineOpacity: number;
    outlineWidth: number;
    outlineColour: string;
    unitLabel: string;
    /**
     * Class upper bounds from classificationService.calculateBreaks
     * (length = classCount). Written when the editor classifies, so the
     * renderer is pure and Jenks/quantile/equal-interval/geometric/
     * standard-deviation all reach the map. manualBreaks is the legacy
     * hand-entered path and is used only when breaks is absent.
     */
    breaks?: number[];
    manualBreaks?: number[];
  };
  // Graduated Symbols
  graduatedSymbolsConfig?: {
    field: string;
    method: ClassificationMethod;
    classCount: number;
    baseSize: number;
    maxSize: number;
    symbol: 'circle' | 'square' | 'triangle';
    colourScheme: string;
    reverseColours: boolean;
    /** Class upper bounds from calculateBreaks; drives radius and colour stops. */
    breaks?: number[];
  };
  // Proportional Symbols
  proportionalSymbolsConfig?: {
    field: string;
    minSize: number;
    maxSize: number;
    minValue: number;
    maxValue: number;
    symbol: 'circle' | 'square';
    colour: string;
  };
  // Labels
  labelConfig?: {
    enabled: boolean;
    field: string;
    placement: 'point' | 'line' | 'line-center' | 'polygon-centroid' | 'polygon-internal' | 'polygon-offset';
    fontSize: number;
    fontFamily: string;
    textColor: string;
    haloColor: string;
    haloWidth: number;
    minZoom: number;
    maxZoom: number;
    allowOverlap: boolean;
    minDistance: number;
  };
  // General
  opacity?: number;
  visible?: boolean;
}

export type RendererType = 'unique_values' | 'graduated_colours' | 'graduated_symbols' | 'proportional_symbols' | 'single_symbol' | 'heatmap' | 'dot_density';

const RENDERER_TYPE_LABELS: Record<RendererType, string> = {
  unique_values: 'Unique Values',
  graduated_colours: 'Graduated Colours',
  graduated_symbols: 'Graduated Symbols',
  proportional_symbols: 'Proportional Symbols',
  single_symbol: 'Single Symbol',
  heatmap: 'Heatmap',
  dot_density: 'Dot Density',
};

const CLASSIFICATION_METHOD_LABELS: Record<ClassificationMethod, string> = {
  natural_breaks: 'Natural Breaks (Jenks)',
  quantile: 'Quantile',
  equal_interval: 'Equal Interval',
  geometric_interval: 'Geometric Interval',
  standard_deviation: 'Standard Deviation',
  manual: 'Manual Breaks',
};

const SAMPLE_FIELD_TYPES = ['number', 'integer', 'float', 'double', 'string', 'date'];

/** Tab order for the symbology panel; 'labels' is shared across every renderer. */
const TAB_ORDER = [
  'unique_values',
  'graduated_colours',
  'graduated_symbols',
  'proportional_symbols',
  'labels',
] as const;

// ------------------------------------------------------------
// Helper Components
// ------------------------------------------------------------

const Section = ({ title, description, children, className = '' }: { title: string; description?: string; children: React.ReactNode; className?: string }) => (
  <div className={cn('space-y-4', className)}>
    <div className="flex items-center justify-between">
      <h4 className="text-sm font-semibold text-surface-900 dark:text-surface-100">{title}</h4>
      {description && <span className="text-xs text-surface-500 dark:text-surface-400">{description}</span>}
    </div>
    {children}
  </div>
);

const SelectField = ({
  value,
  onValueChange,
  placeholder,
  children,
}: {
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  children: React.ReactNode;
}) => (
  <Select value={value} onValueChange={onValueChange}>
    <SelectTrigger>
      <SelectValue placeholder={placeholder} />
    </SelectTrigger>
    <SelectContent>{children}</SelectContent>
  </Select>
);

const FieldRow = ({ label, description, htmlFor, children, className = '' }: { label: string; description?: string; htmlFor?: string; children: React.ReactNode; className?: string }) => (
  <div className={cn('space-y-1.5', className)}>
    <div className="flex items-center justify-between">
      <Label htmlFor={htmlFor} className="text-xs font-medium text-surface-700 dark:text-surface-300">{label}</Label>
      {description && <span className="text-[10px] text-surface-500 dark:text-surface-400">{description}</span>}
    </div>
    {children}
  </div>
);

export type GraduatedColoursConfig = NonNullable<LayerSymbologyConfig['graduatedColoursConfig']>;
export type GraduatedSymbolsConfig = NonNullable<LayerSymbologyConfig['graduatedSymbolsConfig']>;
export type GraduatedVisualUpdates = Partial<
  Pick<
    GraduatedColoursConfig,
    'colourScheme' | 'reverseColours' | 'fillOpacity' | 'outlineOpacity' | 'outlineWidth' | 'outlineColour' | 'unitLabel'
  >
>;
export type GraduatedClassificationUpdates = Partial<
  Pick<GraduatedColoursConfig, 'field' | 'method' | 'classCount' | 'manualBreaks'>
>;
export type GraduatedSymbolsClassificationUpdates = Partial<
  Pick<GraduatedSymbolsConfig, 'field' | 'method' | 'classCount'>
>;

function mergeGraduatedColoursConfig(
  currentConfig: LayerSymbologyConfig,
  updates: Partial<GraduatedColoursConfig>
): GraduatedColoursConfig {
  return {
    field: currentConfig.valueField,
    method: ClassificationMethod.NATURAL_BREAKS,
    classCount: 5,
    colourScheme: 'CapeWiseBlues',
    reverseColours: false,
    fillOpacity: 0.4,
    outlineOpacity: 1,
    outlineWidth: 1,
    outlineColour: '#ffffff',
    unitLabel: '',
    ...currentConfig.graduatedColoursConfig,
    ...updates,
  };
}

function mergeGraduatedSymbolsConfig(
  currentConfig: LayerSymbologyConfig,
  updates: Partial<GraduatedSymbolsConfig>
): GraduatedSymbolsConfig {
  return {
    field: currentConfig.valueField,
    method: ClassificationMethod.NATURAL_BREAKS,
    classCount: 5,
    baseSize: 4,
    maxSize: 24,
    symbol: 'circle',
    colourScheme: 'CapeWiseBlues',
    reverseColours: false,
    ...currentConfig.graduatedSymbolsConfig,
    ...updates,
  };
}

function classifyGraduatedColours(
  mergedConfig: GraduatedColoursConfig,
  sampleValues: (number | null | undefined)[]
): { graduatedColoursConfig: GraduatedColoursConfig; preview: ClassificationResult | null } {
  if (sampleValues.length === 0) {
    return { graduatedColoursConfig: mergedConfig, preview: null };
  }

  const result = classificationService.calculateBreaks(
    sampleValues,
    mergedConfig.method,
    mergedConfig.classCount,
    mergedConfig.manualBreaks ? { breaks: mergedConfig.manualBreaks } : undefined
  );

  const manual = mergedConfig.manualBreaks;
  if (manual && manual.length > 0) {
    return { graduatedColoursConfig: mergedConfig, preview: result };
  }
  if (
    mergedConfig.breaks &&
    mergedConfig.breaks.length === result.breaks.length &&
    mergedConfig.breaks.every((b, i) => b === result.breaks[i])
  ) {
    return { graduatedColoursConfig: mergedConfig, preview: result };
  }
  return {
    graduatedColoursConfig: { ...mergedConfig, breaks: result.breaks },
    preview: result,
  };
}

function classifyGraduatedSymbols(
  mergedConfig: GraduatedSymbolsConfig,
  sampleValues: (number | null | undefined)[]
): GraduatedSymbolsConfig {
  if (sampleValues.length === 0) return mergedConfig;

  const result = classificationService.calculateBreaks(
    sampleValues,
    mergedConfig.method,
    mergedConfig.classCount
  );
  if (
    mergedConfig.breaks &&
    mergedConfig.breaks.length === result.breaks.length &&
    mergedConfig.breaks.every((b, i) => b === result.breaks[i])
  ) {
    return mergedConfig;
  }
  return { ...mergedConfig, breaks: result.breaks };
}

/**
 * Pure transition for visual-only graduated-colours edits.
 * Never invokes classificationService.calculateBreaks.
 */
export function applyGraduatedVisualUpdate(
  currentConfig: LayerSymbologyConfig,
  updates: GraduatedVisualUpdates
): LayerSymbologyConfig {
  return {
    ...currentConfig,
    graduatedColoursConfig: mergeGraduatedColoursConfig(currentConfig, updates),
  };
}

/**
 * Pure transition for graduated-colours classification edits.
 * Computes breaks directly from the newly merged config (never a stale closure).
 */
export function applyGraduatedClassificationUpdate(
  currentConfig: LayerSymbologyConfig,
  updates: GraduatedClassificationUpdates,
  sampleValues: (number | null | undefined)[]
): { config: LayerSymbologyConfig; preview: ClassificationResult | null } {
  const merged = mergeGraduatedColoursConfig(currentConfig, updates);
  const { graduatedColoursConfig, preview } = classifyGraduatedColours(merged, sampleValues);
  return {
    config: { ...currentConfig, graduatedColoursConfig },
    preview,
  };
}

/**
 * Pure transition for graduated-symbols classification edits.
 * Computes breaks directly from the newly merged config (never a stale closure).
 */
export function applyGraduatedSymbolsClassificationUpdate(
  currentConfig: LayerSymbologyConfig,
  updates: GraduatedSymbolsClassificationUpdates,
  sampleValues: (number | null | undefined)[]
): LayerSymbologyConfig {
  const merged = mergeGraduatedSymbolsConfig(currentConfig, updates);
  const graduatedSymbolsConfig = classifyGraduatedSymbols(merged, sampleValues);
  return { ...currentConfig, graduatedSymbolsConfig };
}

/**
 * Pure transition for field changes across renderers.
 * Passes newly merged configs into break calculation without clobbering valueField.
 */
export function applyFieldChangeUpdate(
  currentConfig: LayerSymbologyConfig,
  activeTab: RendererType,
  field: string,
  sampleValues: (number | null | undefined)[]
): { config: LayerSymbologyConfig; preview: ClassificationResult | null } {
  const nextConfig: LayerSymbologyConfig = { ...currentConfig, valueField: field };
  let preview: ClassificationResult | null = null;

  if (currentConfig.graduatedColoursConfig || activeTab === 'graduated_colours') {
    const mergedColours = mergeGraduatedColoursConfig(nextConfig, { field });
    const classified = classifyGraduatedColours(mergedColours, sampleValues);
    nextConfig.graduatedColoursConfig = classified.graduatedColoursConfig;
    preview = classified.preview;
  }

  if (currentConfig.graduatedSymbolsConfig || activeTab === 'graduated_symbols') {
    const mergedSymbols = mergeGraduatedSymbolsConfig(nextConfig, { field });
    nextConfig.graduatedSymbolsConfig = classifyGraduatedSymbols(mergedSymbols, sampleValues);
  }

  return { config: nextConfig, preview };
}
// ------------------------------------------------------------
// Main Component
// ------------------------------------------------------------

export const SymbologyPanel: React.FC<SymbologyPanelProps> = ({
  layerId,
  fields,
  config,
  onConfigChange,
  sampleValues = [],
  compact = false,
}) => {
  const [activeTab, setActiveTab] = useState<RendererType>(config?.rendererType || 'unique_values');
  const [localConfig, setLocalConfig] = useState<LayerSymbologyConfig>(config || {
    rendererType: 'unique_values',
    valueField: fields[0]?.name || '',
  });
  const [classificationPreview, setClassificationPreview] = useState<ClassificationResult | null>(null);
  const [availableSchemes] = useState(() => listColourSchemes());

  // Track latest config and callback in refs so debounced/async worker
  // completions always merge against current state rather than stale closures.
  const localConfigRef = useRef<LayerSymbologyConfig>(localConfig);
  localConfigRef.current = localConfig;
  const onConfigChangeRef = useRef(onConfigChange);
  onConfigChangeRef.current = onConfigChange;

  const { classify } = useClassificationWorker();

  // Update local config when props change
  useEffect(() => {
    if (config) {
      localConfigRef.current = config;
      setLocalConfig(config);
    }
  }, [config]);

  const commitConfig = useCallback(
    (updater: (prev: LayerSymbologyConfig) => LayerSymbologyConfig): LayerSymbologyConfig => {
      const nextConfig = updater(localConfigRef.current);
      localConfigRef.current = nextConfig;
      setLocalConfig(nextConfig);
      onConfigChangeRef.current(nextConfig);
      return nextConfig;
    },
    []
  );

  const updateConfig = useCallback(
    (updates: Partial<LayerSymbologyConfig>) => {
      commitConfig((prev) => ({ ...prev, ...updates }));
    },
    [commitConfig]
  );

  // Schedule classification in the background worker and persist the resulting
  // class boundaries into the latest config once complete.
  const scheduleGraduatedColoursClassification = useCallback(
    (
      gradConfig: GraduatedColoursConfig,
      field: string,
      options?: { immediate?: boolean }
    ) => {
      if (sampleValues.length === 0) return;

      classify(
        {
          sampleValues,
          method: gradConfig.method,
          classCount: gradConfig.classCount,
          options: gradConfig.manualBreaks ? { breaks: gradConfig.manualBreaks } : undefined,
        },
        {
          immediate: options?.immediate ?? false,
          onResult: (result) => {
            setClassificationPreview(result);
            // Persist boundaries for the renderer, without clobbering a manual override
            // or overwriting visual edits made while the worker was in flight.
            const latest = localConfigRef.current;
            const latestGrad = latest.graduatedColoursConfig;
            if (!latestGrad) return;
            const manual = latestGrad.manualBreaks;
            if (manual && manual.length > 0) return;
            if (
              latestGrad.breaks &&
              latestGrad.breaks.length === result.breaks.length &&
              latestGrad.breaks.every((b, i) => b === result.breaks[i])
            ) {
              return;
            }
            commitConfig((prev) => {
              const prevGrad = prev.graduatedColoursConfig;
              if (!prevGrad) return prev;
              return {
                ...prev,
                graduatedColoursConfig: {
                  ...prevGrad,
                  breaks: result.breaks,
                  field: prev.valueField || field,
                },
              };
            });
          },
        }
      );
    },
    [sampleValues, classify, commitConfig]
  );

  // Graduated symbols classify on their own field; same async worker + persistence rule.
  const scheduleGraduatedSymbolsClassification = useCallback(
    (
      symConfig: GraduatedSymbolsConfig,
      field: string,
      options?: { immediate?: boolean }
    ) => {
      if (sampleValues.length === 0) return;

      classify(
        {
          sampleValues,
          method: symConfig.method,
          classCount: symConfig.classCount,
        },
        {
          immediate: options?.immediate ?? false,
          onResult: (result) => {
            const latest = localConfigRef.current;
            const latestSym = latest.graduatedSymbolsConfig;
            if (!latestSym) return;
            if (
              latestSym.breaks &&
              latestSym.breaks.length === result.breaks.length &&
              latestSym.breaks.every((b, i) => b === result.breaks[i])
            ) {
              return;
            }
            commitConfig((prev) => {
              const prevSym = prev.graduatedSymbolsConfig;
              if (!prevSym) return prev;
              return {
                ...prev,
                graduatedSymbolsConfig: {
                  ...prevSym,
                  breaks: result.breaks,
                  field: prev.valueField || field,
                },
              };
            });
          },
        }
      );
    },
    [sampleValues, classify, commitConfig]
  );

  // Handle field change
  const handleFieldChange = useCallback(
    (field: string) => {
      const nextConfig = commitConfig((prev) => ({
        ...prev,
        valueField: field,
        ...(prev.graduatedColoursConfig
          ? { graduatedColoursConfig: { ...prev.graduatedColoursConfig, field } }
          : {}),
        ...(prev.graduatedSymbolsConfig
          ? { graduatedSymbolsConfig: { ...prev.graduatedSymbolsConfig, field } }
          : {}),
      }));

      if (sampleValues.length === 0) return;
      if (activeTab === 'graduated_symbols' && nextConfig.graduatedSymbolsConfig) {
        scheduleGraduatedSymbolsClassification(nextConfig.graduatedSymbolsConfig, field, {
          immediate: true,
        });
      } else if (nextConfig.graduatedColoursConfig) {
        scheduleGraduatedColoursClassification(nextConfig.graduatedColoursConfig, field, {
          immediate: true,
        });
      }
    },
    [
      commitConfig,
      sampleValues.length,
      activeTab,
      scheduleGraduatedColoursClassification,
      scheduleGraduatedSymbolsClassification,
    ]
  );

  // Visual-only graduated colours changes update state & map paint immediately
  // without dispatching work to the classification worker.
  const handleGraduatedVisualChange = useCallback(
    (updates: GraduatedVisualUpdates) => {
      commitConfig((prev) => applyGraduatedVisualUpdate(prev, updates));
    },
    [commitConfig]
  );

  // Handle classification changes (method, classCount, manualBreaks)
  const handleClassificationChange = useCallback(
    (
      updates: GraduatedClassificationUpdates,
      options?: { immediate?: boolean }
    ) => {
      const nextConfig = commitConfig((prev) => ({
        ...prev,
        graduatedColoursConfig: mergeGraduatedColoursConfig(prev, updates),
      }));

      if (sampleValues.length > 0 && nextConfig.graduatedColoursConfig) {
        scheduleGraduatedColoursClassification(
          nextConfig.graduatedColoursConfig,
          nextConfig.valueField,
          options
        );
      }
    },
    [commitConfig, sampleValues.length, scheduleGraduatedColoursClassification]
  );

  // Handle graduated symbols classification changes (method, classCount)
  const handleGraduatedSymbolsClassificationChange = useCallback(
    (
      updates: GraduatedSymbolsClassificationUpdates,
      options?: { immediate?: boolean }
    ) => {
      const nextConfig = commitConfig((prev) => ({
        ...prev,
        graduatedSymbolsConfig: mergeGraduatedSymbolsConfig(prev, updates),
      }));

      if (sampleValues.length > 0 && nextConfig.graduatedSymbolsConfig) {
        scheduleGraduatedSymbolsClassification(
          nextConfig.graduatedSymbolsConfig,
          nextConfig.valueField,
          options
        );
      }
    },
    [commitConfig, sampleValues.length, scheduleGraduatedSymbolsClassification]
  );

  // Renderer type tabs
  const renderTabs = () => (
    <>
      {/* Unique Values Tab */}
      <TabsContent value="unique_values" className="space-y-4">
        <Section title="Value Field" description="Attribute field to categorize">
          <FieldRow label="Field" description="Select the attribute field to map">
            <SelectField value={localConfig.valueField} onValueChange={handleFieldChange}>
              {fields.filter(f => f.type === 'string').map(f => (
                <SelectItem key={f.name} value={f.name}>{f.alias || f.name}</SelectItem>
              ))}
            </SelectField>
          </FieldRow>
        </Section>

        <Section title="Colour Scheme" description="Select colour palette for categories">
          <FieldRow label="Scheme">
            <SelectField value={localConfig.uniqueValueConfig?.colourScheme || 'CapeWiseQualitative'} onValueChange={v => updateConfig({ uniqueValueConfig: { ...localConfig.uniqueValueConfig, colourScheme: v } })}>
              {listColourSchemes(ColourSchemeType.QUALITATIVE).map(s => (
                <SelectItem key={s.name} value={s.name}>{s.name}</SelectItem>
              ))}
            </SelectField>
          </FieldRow>
        </Section>

        <Section title="Categories" description="Manage individual category visibility and colours">
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {(localConfig.uniqueValueConfig?.categories || []).map((cat, i) => (
              <div key={i} className="flex items-center gap-2 p-2 bg-surface-50 dark:bg-surface-800/50 rounded-lg">
                <Checkbox
                  checked={cat.visible}
                  onCheckedChange={checked => {
                    const cats = [...(localConfig.uniqueValueConfig?.categories || [])];
                    cats[i] = { ...cats[i], visible: checked === true };
                    updateConfig({ uniqueValueConfig: { ...localConfig.uniqueValueConfig, categories: cats } });
                  }}
                  aria-label={`Toggle category ${cat.label || i + 1}`}
                />
                <input type="color" value={cat.colour} onChange={e => {
                  const cats = [...(localConfig.uniqueValueConfig?.categories || [])];
                  cats[i] = { ...cats[i], colour: e.target.value };
                  updateConfig({ uniqueValueConfig: { ...localConfig.uniqueValueConfig, categories: cats } });
                }} className="w-6 h-6 rounded border-0 cursor-pointer" />
                <input type="text" value={cat.label} onChange={e => {
                  const cats = [...(localConfig.uniqueValueConfig?.categories || [])];
                  cats[i] = { ...cats[i], label: e.target.value };
                  updateConfig({ uniqueValueConfig: { ...localConfig.uniqueValueConfig, categories: cats } });
                }} className="flex-1 text-xs bg-transparent border-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded px-1" />
              </div>
            ))}
          </div>
        </Section>
      </TabsContent>

      {/* Graduated Colours Tab */}
      <TabsContent value="graduated_colours" className="space-y-4">
        <Section title="Value Field" description="Numeric attribute field to classify">
          <FieldRow label="Field">
            <SelectField value={localConfig.valueField} onValueChange={handleFieldChange}>
              {fields.filter(f => SAMPLE_FIELD_TYPES.includes(f.type)).map(f => (
                <SelectItem key={f.name} value={f.name}>{f.alias || f.name}</SelectItem>
              ))}
            </SelectField>
          </FieldRow>
        </Section>

        <Section title="Classification Method" description="How to divide data into classes">
          <FieldRow label="Method">
            <SelectField value={localConfig.graduatedColoursConfig?.method || 'natural_breaks'} onValueChange={v => handleClassificationChange({ method: v as ClassificationMethod }, { immediate: true })}>
              {Object.entries(CLASSIFICATION_METHOD_LABELS).map(([key, label]) => (
                <SelectItem key={key} value={key}>{label}</SelectItem>
              ))}
            </SelectField>
          </FieldRow>
        </Section>

        <Section title="Class Count" description="Number of classes (2-10)">
          <FieldRow label="Classes" htmlFor="symbology-graduated-colours-classes">
            <Slider
              id="symbology-graduated-colours-classes"
              value={[localConfig.graduatedColoursConfig?.classCount || 5]}
              min={2}
              max={10}
              step={1}
              onValueChange={v => handleClassificationChange({ classCount: v[0] })}
              aria-label="Graduated colours class count"
              aria-valuetext={`${localConfig.graduatedColoursConfig?.classCount || 5} classes`}
              className="w-64"
            />
            <span className="text-sm font-mono text-surface-600 dark:text-surface-400 w-8 text-right">
              {localConfig.graduatedColoursConfig?.classCount || 5}
            </span>
          </FieldRow>
        </Section>

        <Section title="Colour Scheme" description="Sequential palette for quantitative data">
          <FieldRow label="Scheme">
            <SelectField value={localConfig.graduatedColoursConfig?.colourScheme || 'CapeWiseBlues'} onValueChange={v => handleGraduatedVisualChange({ colourScheme: v })}>
              {listColourSchemes(ColourSchemeType.SEQUENTIAL).map(s => (
                <SelectItem key={s.name} value={s.name}>{s.name}</SelectItem>
              ))}
              {listColourSchemes(ColourSchemeType.DIVERGING).map(s => (
                <SelectItem key={s.name} value={s.name}>{s.name} (Diverging)</SelectItem>
              ))}
              {listColourSchemes(ColourSchemeType.CONTINUOUS).map(s => (
                <SelectItem key={s.name} value={s.name}>{s.name} (Continuous)</SelectItem>
              ))}
            </SelectField>
          </FieldRow>
          <div className="flex items-center gap-2">
            <Checkbox
              id="symbology-reverse-colours"
              checked={Boolean(localConfig.graduatedColoursConfig?.reverseColours)}
              onCheckedChange={checked => handleGraduatedVisualChange({ reverseColours: checked === true })}
            />
            <label htmlFor="symbology-reverse-colours" className="text-xs text-surface-600 dark:text-surface-400 cursor-pointer">
              Reverse
            </label>
          </div>
        </Section>

        <Section title="Opacity & Outline" description="Visual styling">
          <FieldRow label="Fill Opacity" htmlFor="symbology-graduated-colours-fill-opacity">
            <Slider
              id="symbology-graduated-colours-fill-opacity"
              value={[localConfig.graduatedColoursConfig?.fillOpacity ?? 0.4]}
              min={0}
              max={1}
              step={0.05}
              onValueChange={v => handleGraduatedVisualChange({ fillOpacity: v[0] })}
              aria-label="Fill Opacity"
              aria-valuetext={`${Math.round((localConfig.graduatedColoursConfig?.fillOpacity ?? 0.4) * 100)}%`}
              className="w-64"
            />
            <span className="text-sm font-mono text-surface-600 dark:text-surface-400 w-8 text-right">
              {(localConfig.graduatedColoursConfig?.fillOpacity ?? 0.4).toFixed(2)}
            </span>
          </FieldRow>
          <FieldRow label="Outline" htmlFor="symbology-graduated-colours-outline-width">
            <div className="flex items-center gap-2">
              <Slider
                id="symbology-graduated-colours-outline-width"
                value={[localConfig.graduatedColoursConfig?.outlineWidth ?? 1]}
                min={0}
                max={3}
                step={0.5}
                onValueChange={v => handleGraduatedVisualChange({ outlineWidth: v[0] })}
                aria-label="Outline width"
                aria-valuetext={`${(localConfig.graduatedColoursConfig?.outlineWidth ?? 1).toFixed(1)} pixels`}
                className="w-40"
              />
              <span className="text-sm font-mono w-8 text-right">
                {(localConfig.graduatedColoursConfig?.outlineWidth ?? 1).toFixed(1)}
              </span>
              <input type="color" value={localConfig.graduatedColoursConfig?.outlineColour || '#ffffff'} onChange={e => handleGraduatedVisualChange({ outlineColour: e.target.value })} className="w-6 h-6 rounded border-0" />
            </div>
          </FieldRow>
        </Section>

        {/* Manual Breaks Editor */}
        {(localConfig.graduatedColoursConfig?.method === 'manual') && (
          <Section title="Manual Breaks" description="Enter custom class upper bounds (comma-separated)">
            <textarea
              value={localConfig.graduatedColoursConfig?.manualBreaks?.join(', ') || ''}
              onChange={e => handleClassificationChange({ manualBreaks: e.target.value.split(',').map(v => parseFloat(v.trim())).filter(v => !isNaN(v)) })}
              className="w-full min-h-[80px] p-2 text-xs bg-surface-50 dark:bg-surface-800 border border-surface-200 dark:border-surface-700 rounded-lg font-mono outline-none focus:ring-1 focus:ring-primary-500"
              placeholder="e.g., 100, 500, 1000, 5000, 10000"
            />
            <p className="text-[10px] text-surface-500 dark:text-surface-400">Enter upper bounds for each class. Number of values = number of classes.</p>
          </Section>
        )}

        {/* Classification Preview */}
        {classificationPreview && (
          <Section title="Classification Preview" description="Live preview of class breaks">
            <div className="space-y-2">
              <div className="grid grid-cols-5 gap-2 text-xs">
                <div className="font-medium text-surface-500">Class</div>
                <div className="font-medium text-surface-500">Range</div>
                <div className="font-medium text-surface-500">Colour</div>
                <div className="font-medium text-surface-500">Count</div>
              </div>
              {classificationPreview.breaks.map((upper: number, i: number) => (
                <div key={i} className="grid grid-cols-5 gap-2 text-xs">
                  <span>Class {i + 1}</span>
                  <span>{formatBreakLabel(classificationPreview.breaks, i, 2)}</span>
                  <div className="flex items-center gap-2">
                    <div className="w-6 h-3 rounded" style={{ backgroundColor: getSchemeColours('CapeWiseBlues', classificationPreview.classCount)[i] }} />
                    <span className="font-mono text-[10px]">{getSchemeColours('CapeWiseBlues', classificationPreview.classCount)[i]}</span>
                  </div>
                  <span className="text-surface-500">—</span>
                </div>
              ))}
            </div>
          </Section>
        )}
      </TabsContent>

      {/* Graduated Symbols Tab */}
      <TabsContent value="graduated_symbols" className="space-y-4">
        <Section title="Value Field" description="Numeric attribute for symbol sizing">
          <FieldRow label="Field">
            <SelectField value={localConfig.valueField} onValueChange={handleFieldChange}>
              {fields.filter(f => SAMPLE_FIELD_TYPES.includes(f.type)).map(f => (
                <SelectItem key={f.name} value={f.name}>{f.alias || f.name}</SelectItem>
              ))}
            </SelectField>
          </FieldRow>
        </Section>

        <Section title="Symbol Settings" description="Symbol appearance">
          <FieldRow label="Symbol">
            <SelectField value={localConfig.graduatedSymbolsConfig?.symbol || 'circle'} onValueChange={v => updateConfig({ graduatedSymbolsConfig: { ...localConfig.graduatedSymbolsConfig, symbol: v as any } })}>
              <SelectItem value="circle">Circle</SelectItem>
              <SelectItem value="square">Square</SelectItem>
              <SelectItem value="triangle">Triangle</SelectItem>
            </SelectField>
          </FieldRow>
          <FieldRow label="Base Size (px)" htmlFor="symbology-graduated-symbols-base-size">
            <Slider
              id="symbology-graduated-symbols-base-size"
              value={[localConfig.graduatedSymbolsConfig?.baseSize || 4]}
              min={2}
              max={20}
              step={1}
              onValueChange={v => updateConfig({ graduatedSymbolsConfig: { ...localConfig.graduatedSymbolsConfig, baseSize: v[0] } })}
              aria-label="Base Size (px)"
              aria-valuetext={`${localConfig.graduatedSymbolsConfig?.baseSize || 4} pixels`}
              className="w-64"
            />
            <span className="text-sm font-mono w-8 text-right">{localConfig.graduatedSymbolsConfig?.baseSize || 4}px</span>
          </FieldRow>
          <FieldRow label="Max Size (px)" htmlFor="symbology-graduated-symbols-max-size">
            <Slider
              id="symbology-graduated-symbols-max-size"
              value={[localConfig.graduatedSymbolsConfig?.maxSize || 24]}
              min={4}
              max={48}
              step={2}
              onValueChange={v => updateConfig({ graduatedSymbolsConfig: { ...localConfig.graduatedSymbolsConfig, maxSize: v[0] } })}
              aria-label="Max Size (px)"
              aria-valuetext={`${localConfig.graduatedSymbolsConfig?.maxSize || 24} pixels`}
              className="w-64"
            />
            <span className="text-sm font-mono w-8 text-right">{localConfig.graduatedSymbolsConfig?.maxSize || 24}px</span>
          </FieldRow>
        </Section>

        <Section title="Classification" description="Classification method for symbol sizes">
          <FieldRow label="Method">
            <SelectField value={localConfig.graduatedSymbolsConfig?.method || 'natural_breaks'} onValueChange={v => handleGraduatedSymbolsClassificationChange({ method: v as ClassificationMethod }, { immediate: true })}>
              {Object.entries(CLASSIFICATION_METHOD_LABELS).map(([key, label]) => (
                <SelectItem key={key} value={key}>{label}</SelectItem>
              ))}
            </SelectField>
          </FieldRow>
          <FieldRow label="Classes" htmlFor="symbology-graduated-symbols-classes">
            <Slider
              id="symbology-graduated-symbols-classes"
              value={[localConfig.graduatedSymbolsConfig?.classCount || 5]}
              min={2}
              max={8}
              step={1}
              onValueChange={v => handleGraduatedSymbolsClassificationChange({ classCount: v[0] })}
              aria-label="Graduated symbols class count"
              aria-valuetext={`${localConfig.graduatedSymbolsConfig?.classCount || 5} classes`}
              className="w-64"
            />
            <span className="text-sm font-mono w-8 text-right">{localConfig.graduatedSymbolsConfig?.classCount || 5}</span>
          </FieldRow>
        </Section>
      </TabsContent>

      {/* Proportional Symbols Tab */}
      <TabsContent value="proportional_symbols" className="space-y-4">
        <Section title="Value Field" description="Numeric attribute for symbol sizing">
          <FieldRow label="Field">
            <SelectField value={localConfig.valueField} onValueChange={handleFieldChange}>
              {fields.filter(f => SAMPLE_FIELD_TYPES.includes(f.type)).map(f => (
                <SelectItem key={f.name} value={f.name}>{f.alias || f.name}</SelectItem>
              ))}
            </SelectField>
          </FieldRow>
        </Section>

        <Section title="Symbol Settings" description="Proportional symbol sizing">
          <FieldRow label="Symbol">
            <SelectField value={localConfig.proportionalSymbolsConfig?.symbol || 'circle'} onValueChange={v => updateConfig({ proportionalSymbolsConfig: { ...localConfig.proportionalSymbolsConfig, symbol: v as any } })}>
              <SelectItem value="circle">Circle</SelectItem>
              <SelectItem value="square">Square</SelectItem>
            </SelectField>
          </FieldRow>
          <FieldRow label="Min Size (px)" htmlFor="symbology-proportional-symbols-min-size">
            <Slider
              id="symbology-proportional-symbols-min-size"
              value={[localConfig.proportionalSymbolsConfig?.minSize || 4]}
              min={2}
              max={20}
              step={1}
              onValueChange={v => updateConfig({ proportionalSymbolsConfig: { ...localConfig.proportionalSymbolsConfig, minSize: v[0] } })}
              aria-label="Min Size (px)"
              aria-valuetext={`${localConfig.proportionalSymbolsConfig?.minSize || 4} pixels`}
              className="w-64"
            />
            <span className="text-sm font-mono w-8 text-right">{localConfig.proportionalSymbolsConfig?.minSize || 4}px</span>
          </FieldRow>
          <FieldRow label="Max Size (px)" htmlFor="symbology-proportional-symbols-max-size">
            <Slider
              id="symbology-proportional-symbols-max-size"
              value={[localConfig.proportionalSymbolsConfig?.maxSize || 32]}
              min={4}
              max={64}
              step={2}
              onValueChange={v => updateConfig({ proportionalSymbolsConfig: { ...localConfig.proportionalSymbolsConfig, maxSize: v[0] } })}
              aria-label="Max Size (px)"
              aria-valuetext={`${localConfig.proportionalSymbolsConfig?.maxSize || 32} pixels`}
              className="w-64"
            />
            <span className="text-sm font-mono w-8 text-right">{localConfig.proportionalSymbolsConfig?.maxSize || 32}px</span>
          </FieldRow>
          <FieldRow label="Colour">
            <input type="color" value={localConfig.proportionalSymbolsConfig?.colour || '#0e98d9'} onChange={e => updateConfig({ proportionalSymbolsConfig: { ...localConfig.proportionalSymbolsConfig, colour: e.target.value } })} className="w-10 h-10 rounded border-0 cursor-pointer" />
            <input type="text" value={localConfig.proportionalSymbolsConfig?.colour || '#0e98d9'} onChange={e => updateConfig({ proportionalSymbolsConfig: { ...localConfig.proportionalSymbolsConfig, colour: e.target.value } })} className="w-24 text-xs font-mono" />
          </FieldRow>
        </Section>

        <Section title="Value Range" description="Data value range for proportional scaling">
          <FieldRow label="Min Value">
            <Input type="number" value={localConfig.proportionalSymbolsConfig?.minValue || 0} onChange={e => updateConfig({ proportionalSymbolsConfig: { ...localConfig.proportionalSymbolsConfig, minValue: parseFloat(e.target.value) } })} className="w-32" />
          </FieldRow>
          <FieldRow label="Max Value">
            <Input type="number" value={localConfig.proportionalSymbolsConfig?.maxValue || 1000} onChange={e => updateConfig({ proportionalSymbolsConfig: { ...localConfig.proportionalSymbolsConfig, maxValue: parseFloat(e.target.value) } })} className="w-32" />
          </FieldRow>
        </Section>
      </TabsContent>

      {/* Labels Tab (common to all renderers) */}
      <TabsContent value="labels" className="space-y-4">
        <Section title="Labels" description="Feature labelling configuration" className="flex items-center justify-between">
          <Switch
            checked={localConfig.labelConfig?.enabled || false}
            onCheckedChange={checked => updateConfig({ labelConfig: { ...localConfig.labelConfig, enabled: checked } })}
          />
        </Section>

        {localConfig.labelConfig?.enabled && (
          <>
            <Section title="Label Field" description="Attribute field to display">
              <FieldRow label="Field">
                <SelectField value={localConfig.labelConfig?.field || ''} onValueChange={v => updateConfig({ labelConfig: { ...localConfig.labelConfig, field: v } })}>
                  {fields.map(f => <SelectItem key={f.name} value={f.name}>{f.alias || f.name}</SelectItem>)}
                </SelectField>
              </FieldRow>
            </Section>

            <Section title="Placement" description="Where to place labels relative to features">
              <FieldRow label="Placement">
                <SelectField value={localConfig.labelConfig?.placement || 'point'} onValueChange={v => updateConfig({ labelConfig: { ...localConfig.labelConfig, placement: v as any } })}>
                  <SelectItem value="point">Point</SelectItem>
                  <SelectItem value="line">Line</SelectItem>
                  <SelectItem value="line-center">Line Center</SelectItem>
                  <SelectItem value="polygon-centroid">Polygon Centroid</SelectItem>
                  <SelectItem value="polygon-internal">Polygon Internal</SelectItem>
                </SelectField>
              </FieldRow>
            </Section>

            <Section title="Appearance" description="Label text styling">
              <FieldRow label="Font Size (px)" htmlFor="symbology-label-font-size">
                <Slider
                  id="symbology-label-font-size"
                  value={[localConfig.labelConfig?.fontSize || 11]}
                  min={8}
                  max={24}
                  step={1}
                  onValueChange={v => updateConfig({ labelConfig: { ...localConfig.labelConfig, fontSize: v[0] } })}
                  aria-label="Font Size (px)"
                  aria-valuetext={`${localConfig.labelConfig?.fontSize || 11} pixels`}
                  className="w-64"
                />
                <span className="text-sm font-mono w-8 text-right">{localConfig.labelConfig?.fontSize || 11}px</span>
              </FieldRow>
              <FieldRow label="Text Colour">
                <input type="color" value={localConfig.labelConfig?.textColor || '#1e293b'} onChange={e => updateConfig({ labelConfig: { ...localConfig.labelConfig, textColor: e.target.value } })} className="w-10 h-10 rounded border-0" />
                <input type="text" value={localConfig.labelConfig?.textColor || '#1e293b'} onChange={e => updateConfig({ labelConfig: { ...localConfig.labelConfig, textColor: e.target.value } })} className="w-24 text-xs font-mono" />
              </FieldRow>
              <FieldRow label="Halo Colour">
                <input type="color" value={localConfig.labelConfig?.haloColor || '#ffffff'} onChange={e => updateConfig({ labelConfig: { ...localConfig.labelConfig, haloColor: e.target.value } })} className="w-10 h-10 rounded border-0" />
                <input type="text" value={localConfig.labelConfig?.haloColor || '#ffffff'} onChange={e => updateConfig({ labelConfig: { ...localConfig.labelConfig, haloColor: e.target.value } })} className="w-24 text-xs font-mono" />
              </FieldRow>
              <FieldRow label="Halo Width (px)" htmlFor="symbology-label-halo-width">
                <Slider
                  id="symbology-label-halo-width"
                  value={[localConfig.labelConfig?.haloWidth || 1.5]}
                  min={0}
                  max={4}
                  step={0.5}
                  onValueChange={v => updateConfig({ labelConfig: { ...localConfig.labelConfig, haloWidth: v[0] } })}
                  aria-label="Halo Width (px)"
                  aria-valuetext={`${localConfig.labelConfig?.haloWidth || 1.5} pixels`}
                  className="w-64"
                />
                <span className="text-sm font-mono w-8 text-right">{localConfig.labelConfig?.haloWidth || 1.5}px</span>
              </FieldRow>
            </Section>

            <Section title="Visibility" description="Scale-dependent label visibility">
              <FieldRow label="Min Zoom" htmlFor="symbology-label-min-zoom">
                <Slider
                  id="symbology-label-min-zoom"
                  value={[localConfig.labelConfig?.minZoom || 10]}
                  min={0}
                  max={22}
                  step={1}
                  onValueChange={v => updateConfig({ labelConfig: { ...localConfig.labelConfig, minZoom: v[0] } })}
                  aria-label="Min Zoom"
                  aria-valuetext={`Zoom level ${localConfig.labelConfig?.minZoom || 10}`}
                  className="w-64"
                />
                <span className="text-sm font-mono w-8 text-right">{localConfig.labelConfig?.minZoom || 10}</span>
              </FieldRow>
              <FieldRow label="Max Zoom" htmlFor="symbology-label-max-zoom">
                <Slider
                  id="symbology-label-max-zoom"
                  value={[localConfig.labelConfig?.maxZoom || 22]}
                  min={0}
                  max={22}
                  step={1}
                  onValueChange={v => updateConfig({ labelConfig: { ...localConfig.labelConfig, maxZoom: v[0] } })}
                  aria-label="Max Zoom"
                  aria-valuetext={`Zoom level ${localConfig.labelConfig?.maxZoom || 22}`}
                  className="w-64"
                />
                <span className="text-sm font-mono w-8 text-right">{localConfig.labelConfig?.maxZoom || 22}</span>
              </FieldRow>
            </Section>

            <Section title="Collision & Overlap" description="Label collision handling">
              <FieldRow label="Allow Overlap">
                <Switch checked={localConfig.labelConfig?.allowOverlap || false} onCheckedChange={checked => updateConfig({ labelConfig: { ...localConfig.labelConfig, allowOverlap: checked } })} />
              </FieldRow>
              <FieldRow label="Min Distance (px)" htmlFor="symbology-label-min-distance">
                <Slider
                  id="symbology-label-min-distance"
                  value={[localConfig.labelConfig?.minDistance || 100]}
                  min={0}
                  max={500}
                  step={10}
                  onValueChange={v => updateConfig({ labelConfig: { ...localConfig.labelConfig, minDistance: v[0] } })}
                  aria-label="Min Distance (px)"
                  aria-valuetext={`${localConfig.labelConfig?.minDistance || 100} pixels`}
                  className="w-64"
                />
                <span className="text-sm font-mono w-8 text-right">{localConfig.labelConfig?.minDistance || 100}px</span>
              </FieldRow>
            </Section>
          </>
        )}
      </TabsContent>
    </>
  );

  // Rights state for this layer, surfaced before any renderer control. A
  // restricted publisher's polygons may be shown as published, but a configured
  // renderer re-classifies them, which the terms do not permit — so the user
  // needs to know the panel is read-only for this layer rather than editing
  // silently into a no-op.
  const layerRights = useMemo(() => layerDataRights(layerId), [layerId]);
  const rightsBlocked = layerRights !== 'approved';
  const rightsNotice = useMemo(() => rightsNoticeFor(layerRights), [layerRights]);

  return (
    <div className="p-3">
      {rightsBlocked && (
        <div
          role="note"
          className={cn(
            'mb-3 flex gap-2.5 rounded-lg border p-3',
            rightsNotice.tone === 'error'
              ? 'border-state-error/30 bg-state-error/10'
              : 'border-state-warning/30 bg-state-warning/10'
          )}
        >
          <ShieldAlert
            className={cn(
              'h-4 w-4 shrink-0 mt-0.5',
              rightsNotice.tone === 'error' ? 'text-state-error' : 'text-state-warning'
            )}
            aria-hidden="true"
          />
          <div className="min-w-0 space-y-1">
            <p
              className={cn(
                'text-[11px] font-semibold',
                rightsNotice.tone === 'error' ? 'text-state-error' : 'text-state-warning'
              )}
            >
              {rightsNotice.title}
            </p>
            <p className="text-[11px] leading-relaxed text-surface-700 dark:text-surface-300">
              {rightsNotice.body}
            </p>
          </div>
        </div>
      )}
      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as RendererType)}>
        <TabsList>
          {TAB_ORDER.map((tab) => (
            <TabsTrigger key={tab} value={tab}>
              {tab === 'labels' ? 'Labels' : RENDERER_TYPE_LABELS[tab]}
            </TabsTrigger>
          ))}
        </TabsList>
        {renderTabs()}
      </Tabs>
    </div>
  );
};

export default SymbologyPanel;