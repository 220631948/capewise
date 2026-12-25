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
 */

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { cn } from '@/lib/utils';
import { ShieldAlert } from 'lucide-react';
import { layerDataRights, type LayerDataRights } from '@/registry/mapLayerRegistry';

import { Input } from '@/components/ui/Input';
import { Select, SelectItem } from '@/components/ui/select';
import { Label } from '@/components/ui/Label';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';
import { Switch } from '@/components/ui/Switch';
import {
  ClassificationMethod,
  calculateBreaks,
  formatBreakLabel,
} from '@/services/classificationService';
import {
  getSchemeColours,
  listColourSchemes,
  ColourSchemeType,
} from '@/services/colourSchemeService';
const Slider = ({ value, min, max, step, onValueChange, className }: any) => (
  <input
    type="range"
    min={min}
    max={max}
    step={step}
    value={value?.[0] ?? 0}
    onChange={(e) => onValueChange?.([parseFloat(e.target.value)])}
    className={className}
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
    title:
      rights === 'restricted'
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
    placement:
      'point' | 'line' | 'line-center' | 'polygon-centroid' | 'polygon-internal' | 'polygon-offset';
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

export type RendererType =
  | 'unique_values'
  | 'graduated_colours'
  | 'graduated_symbols'
  | 'proportional_symbols'
  | 'single_symbol'
  | 'heatmap'
  | 'dot_density';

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

const Section = ({
  title,
  description,
  children,
  className = '',
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
}) => (
  <div className={cn('space-y-4', className)}>
    <div className="flex items-center justify-between">
      <h4 className="text-sm font-semibold text-surface-900 dark:text-surface-100">{title}</h4>
      {description && (
        <span className="text-xs text-surface-500 dark:text-surface-400">{description}</span>
      )}
    </div>
    {children}
  </div>
);

const FieldRow = ({
  label,
  description,
  children,
  className = '',
}: {
  label: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
}) => (
  <div className={cn('space-y-1.5', className)}>
    <div className="flex items-center justify-between">
      <Label className="text-xs font-medium text-surface-700 dark:text-surface-300">{label}</Label>
      {description && (
        <span className="text-[10px] text-surface-500 dark:text-surface-400">{description}</span>
      )}
    </div>
    {children}
  </div>
);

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
  const [localConfig, setLocalConfig] = useState<LayerSymbologyConfig>(
    config || {
      rendererType: 'unique_values',
      valueField: fields[0]?.name || '',
    }
  );
  const [classificationPreview, setClassificationPreview] = useState<any>(null);
  const [availableSchemes] = useState(() => listColourSchemes());

  // Update local config when props change
  useEffect(() => {
    if (config) setLocalConfig(config);
  }, [config]);

  const updateConfig = useCallback(
    (updates: Partial<LayerSymbologyConfig>) => {
      const newConfig = { ...localConfig, ...updates };
      setLocalConfig(newConfig);
      onConfigChange(newConfig);
    },
    [localConfig, onConfigChange]
  );

  // Run classification and persist the resulting class boundaries into the config.
  //
  // The preview alone was a dead end: the renderer needs the boundaries to build a
  // step expression, so calculating them without writing them back meant Jenks,
  // quantile, equal-interval, geometric and standard-deviation could never reach
  // the map. Writing them here keeps the renderer pure and makes the legend and
  // the paint agree by construction.
  const runClassificationPreview = useCallback(
    (field: string) => {
      if (sampleValues.length === 0) return;
      const config = localConfig.graduatedColoursConfig;
      if (!config) return;

      const result = calculateBreaks(sampleValues, config.method, config.classCount, {
        breaks: config.manualBreaks,
      });
      setClassificationPreview(result);
      // Persist boundaries for the renderer, without clobbering a manual override.
      const manual = config.manualBreaks;
      if (manual && manual.length > 0) return;
      if (
        config.breaks &&
        config.breaks.length === result.breaks.length &&
        config.breaks.every((b, i) => b === result.breaks[i])
      ) {
        return;
      }
      updateConfig({ graduatedColoursConfig: { ...config, breaks: result.breaks, field } });
    },
    [sampleValues, localConfig.graduatedColoursConfig, updateConfig]
  );

  // Handle field change
  const handleFieldChange = useCallback(
    (field: string) => {
      updateConfig({ valueField: field });
      // Re-run classification preview
      if (sampleValues.length > 0) {
        runClassificationPreview(field);
      }
    },
    [updateConfig, sampleValues, runClassificationPreview]
  );

  // Graduated symbols classify on their own field; same persistence rule applies.
  const runGraduatedSymbolsPreview = useCallback(
    (field: string) => {
      if (sampleValues.length === 0) return;
      const config = localConfig.graduatedSymbolsConfig;
      if (!config) return;
      const result = calculateBreaks(sampleValues, config.method, config.classCount);
      if (
        config.breaks &&
        config.breaks.length === result.breaks.length &&
        config.breaks.every((b, i) => b === result.breaks[i])
      ) {
        return;
      }
      updateConfig({ graduatedSymbolsConfig: { ...config, breaks: result.breaks, field } });
    },
    [sampleValues, localConfig.graduatedSymbolsConfig, updateConfig]
  );

  // Handle classification changes
  const handleClassificationChange = useCallback(
    (updates: Partial<LayerSymbologyConfig['graduatedColoursConfig']>) => {
      const newConfig = { ...localConfig.graduatedColoursConfig, ...updates };
      updateConfig({ graduatedColoursConfig: newConfig });
      if (sampleValues.length > 0) {
        runClassificationPreview(localConfig.valueField);
      }
    },
    [localConfig, updateConfig, runClassificationPreview, sampleValues.length]
  );

  // Renderer type tabs
  const renderTabs = () => (
    <>
      {/* Unique Values Tab */}
      <TabsContent value="unique_values" className="space-y-4">
        <Section title="Value Field" description="Attribute field to categorize">
          <FieldRow label="Field" description="Select the attribute field to map">
            <Select value={localConfig.valueField} onValueChange={handleFieldChange}>
              {fields
                .filter((f) => f.type === 'string')
                .map((f) => (
                  <SelectItem key={f.name} value={f.name}>
                    {f.alias || f.name}
                  </SelectItem>
                ))}
            </Select>
          </FieldRow>
        </Section>

        <Section title="Colour Scheme" description="Select colour palette for categories">
          <FieldRow label="Scheme">
            <Select
              value={localConfig.uniqueValueConfig?.colourScheme || 'CapeWiseQualitative'}
              onValueChange={(v) =>
                updateConfig({
                  uniqueValueConfig: { ...localConfig.uniqueValueConfig, colourScheme: v },
                })
              }
            >
              {listColourSchemes(ColourSchemeType.QUALITATIVE).map((s) => (
                <SelectItem key={s.name} value={s.name}>
                  {s.name}
                </SelectItem>
              ))}
            </Select>
          </FieldRow>
        </Section>

        <Section title="Categories" description="Manage individual category visibility and colours">
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {(localConfig.uniqueValueConfig?.categories || []).map((cat, i) => (
              <div
                key={i}
                className="flex items-center gap-2 p-2 bg-surface-50 dark:bg-surface-800/50 rounded-lg"
              >
                <input
                  type="checkbox"
                  checked={cat.visible}
                  onChange={(e) => {
                    const cats = [...(localConfig.uniqueValueConfig?.categories || [])];
                    cats[i] = { ...cats[i], visible: e.target.checked };
                    updateConfig({
                      uniqueValueConfig: { ...localConfig.uniqueValueConfig, categories: cats },
                    });
                  }}
                  className="h-4 w-4"
                />
                <input
                  type="color"
                  value={cat.colour}
                  onChange={(e) => {
                    const cats = [...(localConfig.uniqueValueConfig?.categories || [])];
                    cats[i] = { ...cats[i], colour: e.target.value };
                    updateConfig({
                      uniqueValueConfig: { ...localConfig.uniqueValueConfig, categories: cats },
                    });
                  }}
                  className="w-6 h-6 rounded border-0 cursor-pointer"
                />
                <input
                  type="text"
                  value={cat.label}
                  onChange={(e) => {
                    const cats = [...(localConfig.uniqueValueConfig?.categories || [])];
                    cats[i] = { ...cats[i], label: e.target.value };
                    updateConfig({
                      uniqueValueConfig: { ...localConfig.uniqueValueConfig, categories: cats },
                    });
                  }}
                  className="flex-1 text-xs bg-transparent border-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded px-1"
                />
              </div>
            ))}
          </div>
        </Section>
      </TabsContent>

      {/* Graduated Colours Tab */}
      <TabsContent value="graduated_colours" className="space-y-4">
        <Section title="Value Field" description="Numeric attribute field to classify">
          <FieldRow label="Field">
            <Select value={localConfig.valueField} onValueChange={handleFieldChange}>
              {fields
                .filter((f) => SAMPLE_FIELD_TYPES.includes(f.type))
                .map((f) => (
                  <SelectItem key={f.name} value={f.name}>
                    {f.alias || f.name}
                  </SelectItem>
                ))}
            </Select>
          </FieldRow>
        </Section>

        <Section title="Classification Method" description="How to divide data into classes">
          <FieldRow label="Method">
            <Select
              value={localConfig.graduatedColoursConfig?.method || 'natural_breaks'}
              onValueChange={(v) =>
                handleClassificationChange({ method: v as ClassificationMethod })
              }
            >
              {Object.entries(CLASSIFICATION_METHOD_LABELS).map(([key, label]) => (
                <SelectItem key={key} value={key}>
                  {label}
                </SelectItem>
              ))}
            </Select>
          </FieldRow>
        </Section>

        <Section title="Class Count" description="Number of classes (2-10)">
          <FieldRow label="Classes">
            <Slider
              value={[localConfig.graduatedColoursConfig?.classCount || 5]}
              min={2}
              max={10}
              step={1}
              onValueChange={(v) => handleClassificationChange({ classCount: v[0] })}
              className="w-64"
            />
            <span className="text-sm font-mono text-surface-600 dark:text-surface-400 w-8 text-right">
              {localConfig.graduatedColoursConfig?.classCount || 5}
            </span>
          </FieldRow>
        </Section>

        <Section title="Colour Scheme" description="Sequential palette for quantitative data">
          <FieldRow label="Scheme">
            <Select
              value={localConfig.graduatedColoursConfig?.colourScheme || 'CapeWiseBlues'}
              onValueChange={(v) => handleClassificationChange({ colourScheme: v })}
            >
              {listColourSchemes(ColourSchemeType.SEQUENTIAL).map((s) => (
                <SelectItem key={s.name} value={s.name}>
                  {s.name}
                </SelectItem>
              ))}
              {listColourSchemes(ColourSchemeType.DIVERGING).map((s) => (
                <SelectItem key={s.name} value={s.name}>
                  {s.name} (Diverging)
                </SelectItem>
              ))}
              {listColourSchemes(ColourSchemeType.CONTINUOUS).map((s) => (
                <SelectItem key={s.name} value={s.name}>
                  {s.name} (Continuous)
                </SelectItem>
              ))}
            </Select>
          </FieldRow>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs text-surface-600 dark:text-surface-400 cursor-pointer">
              <input
                type="checkbox"
                checked={localConfig.graduatedColoursConfig?.reverseColours}
                onChange={(e) => handleClassificationChange({ reverseColours: e.target.checked })}
                className="h-3 w-3"
              />
              <span>Reverse</span>
            </label>
          </div>
        </Section>

        <Section title="Opacity & Outline" description="Visual styling">
          <FieldRow label="Fill Opacity">
            <Slider
              value={[localConfig.graduatedColoursConfig?.fillOpacity || 0.4]}
              min={0}
              max={1}
              step={0.05}
              onValueChange={(v) => handleClassificationChange({ fillOpacity: v[0] })}
              className="w-64"
            />
            <span className="text-sm font-mono text-surface-600 dark:text-surface-400 w-8 text-right">
              {(localConfig.graduatedColoursConfig?.fillOpacity || 0.4).toFixed(2)}
            </span>
          </FieldRow>
          <FieldRow label="Outline">
            <div className="flex items-center gap-2">
              <Slider
                value={[localConfig.graduatedColoursConfig?.outlineWidth || 1]}
                min={0}
                max={3}
                step={0.5}
                onValueChange={(v) => handleClassificationChange({ outlineWidth: v[0] })}
                className="w-40"
              />
              <span className="text-sm font-mono w-8 text-right">
                {(localConfig.graduatedColoursConfig?.outlineWidth || 1).toFixed(1)}
              </span>
              <input
                type="color"
                value={localConfig.graduatedColoursConfig?.outlineColour || '#ffffff'}
                onChange={(e) => handleClassificationChange({ outlineColour: e.target.value })}
                className="w-6 h-6 rounded border-0"
              />
            </div>
          </FieldRow>
        </Section>

        {/* Manual Breaks Editor */}
        {localConfig.graduatedColoursConfig?.method === 'manual' && (
          <Section
            title="Manual Breaks"
            description="Enter custom class upper bounds (comma-separated)"
          >
            <textarea
              value={localConfig.graduatedColoursConfig?.manualBreaks?.join(', ') || ''}
              onChange={(e) =>
                handleClassificationChange({
                  manualBreaks: e.target.value
                    .split(',')
                    .map((v) => parseFloat(v.trim()))
                    .filter((v) => !isNaN(v)),
                })
              }
              className="w-full min-h-[80px] p-2 text-xs bg-surface-50 dark:bg-surface-800 border border-surface-200 dark:border-surface-700 rounded-lg font-mono outline-none focus:ring-1 focus:ring-primary-500"
              placeholder="e.g., 100, 500, 1000, 5000, 10000"
            />
            <p className="text-[10px] text-surface-500 dark:text-surface-400">
              Enter upper bounds for each class. Number of values = number of classes.
            </p>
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
                    <div
                      className="w-6 h-3 rounded"
                      style={{
                        backgroundColor: getSchemeColours(
                          'CapeWiseBlues',
                          classificationPreview.classCount
                        )[i],
                      }}
                    />
                    <span className="font-mono text-[10px]">
                      {getSchemeColours('CapeWiseBlues', classificationPreview.classCount)[i]}
                    </span>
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
            <Select value={localConfig.valueField} onValueChange={handleFieldChange}>
              {fields
                .filter((f) => SAMPLE_FIELD_TYPES.includes(f.type))
                .map((f) => (
                  <SelectItem key={f.name} value={f.name}>
                    {f.alias || f.name}
                  </SelectItem>
                ))}
            </Select>
          </FieldRow>
        </Section>

        <Section title="Symbol Settings" description="Symbol appearance">
          <FieldRow label="Symbol">
            <Select
              value={localConfig.graduatedSymbolsConfig?.symbol || 'circle'}
              onValueChange={(v) =>
                updateConfig({
                  graduatedSymbolsConfig: {
                    ...localConfig.graduatedSymbolsConfig,
                    symbol: v as any,
                  },
                })
              }
            >
              <SelectItem value="circle">Circle</SelectItem>
              <SelectItem value="square">Square</SelectItem>
              <SelectItem value="triangle">Triangle</SelectItem>
            </Select>
          </FieldRow>
          <FieldRow label="Base Size (px)">
            <Slider
              value={[localConfig.graduatedSymbolsConfig?.baseSize || 4]}
              min={2}
              max={20}
              step={1}
              onValueChange={(v) =>
                updateConfig({
                  graduatedSymbolsConfig: { ...localConfig.graduatedSymbolsConfig, baseSize: v[0] },
                })
              }
              className="w-64"
            />
            <span className="text-sm font-mono w-8 text-right">
              {localConfig.graduatedSymbolsConfig?.baseSize || 4}px
            </span>
          </FieldRow>
          <FieldRow label="Max Size (px)">
            <Slider
              value={[localConfig.graduatedSymbolsConfig?.maxSize || 24]}
              min={4}
              max={48}
              step={2}
              onValueChange={(v) =>
                updateConfig({
                  graduatedSymbolsConfig: { ...localConfig.graduatedSymbolsConfig, maxSize: v[0] },
                })
              }
              className="w-64"
            />
            <span className="text-sm font-mono w-8 text-right">
              {localConfig.graduatedSymbolsConfig?.maxSize || 24}px
            </span>
          </FieldRow>
        </Section>

        <Section title="Classification" description="Classification method for symbol sizes">
          <FieldRow label="Method">
            <Select
              value={localConfig.graduatedSymbolsConfig?.method || 'natural_breaks'}
              onValueChange={(v) => {
                updateConfig({
                  graduatedSymbolsConfig: {
                    ...localConfig.graduatedSymbolsConfig,
                    method: v as ClassificationMethod,
                  },
                });
                runGraduatedSymbolsPreview(localConfig.valueField);
              }}
            >
              {Object.entries(CLASSIFICATION_METHOD_LABELS).map(([key, label]) => (
                <SelectItem key={key} value={key}>
                  {label}
                </SelectItem>
              ))}
            </Select>
          </FieldRow>
          <FieldRow label="Classes">
            <Slider
              value={[localConfig.graduatedSymbolsConfig?.classCount || 5]}
              min={2}
              max={8}
              step={1}
              onValueChange={(v) => {
                updateConfig({
                  graduatedSymbolsConfig: {
                    ...localConfig.graduatedSymbolsConfig,
                    classCount: v[0],
                  },
                });
                runGraduatedSymbolsPreview(localConfig.valueField);
              }}
              className="w-64"
            />
            <span className="text-sm font-mono w-8 text-right">
              {localConfig.graduatedSymbolsConfig?.classCount || 5}
            </span>
          </FieldRow>
        </Section>
      </TabsContent>

      {/* Proportional Symbols Tab */}
      <TabsContent value="proportional_symbols" className="space-y-4">
        <Section title="Value Field" description="Numeric attribute for symbol sizing">
          <FieldRow label="Field">
            <Select value={localConfig.valueField} onValueChange={handleFieldChange}>
              {fields
                .filter((f) => SAMPLE_FIELD_TYPES.includes(f.type))
                .map((f) => (
                  <SelectItem key={f.name} value={f.name}>
                    {f.alias || f.name}
                  </SelectItem>
                ))}
            </Select>
          </FieldRow>
        </Section>

        <Section title="Symbol Settings" description="Proportional symbol sizing">
          <FieldRow label="Symbol">
            <Select
              value={localConfig.proportionalSymbolsConfig?.symbol || 'circle'}
              onValueChange={(v) =>
                updateConfig({
                  proportionalSymbolsConfig: {
                    ...localConfig.proportionalSymbolsConfig,
                    symbol: v as any,
                  },
                })
              }
            >
              <SelectItem value="circle">Circle</SelectItem>
              <SelectItem value="square">Square</SelectItem>
            </Select>
          </FieldRow>
          <FieldRow label="Min Size (px)">
            <Slider
              value={[localConfig.proportionalSymbolsConfig?.minSize || 4]}
              min={2}
              max={20}
              step={1}
              onValueChange={(v) =>
                updateConfig({
                  proportionalSymbolsConfig: {
                    ...localConfig.proportionalSymbolsConfig,
                    minSize: v[0],
                  },
                })
              }
              className="w-64"
            />
            <span className="text-sm font-mono w-8 text-right">
              {localConfig.proportionalSymbolsConfig?.minSize || 4}px
            </span>
          </FieldRow>
          <FieldRow label="Max Size (px)">
            <Slider
              value={[localConfig.proportionalSymbolsConfig?.maxSize || 32]}
              min={4}
              max={64}
              step={2}
              onValueChange={(v) =>
                updateConfig({
                  proportionalSymbolsConfig: {
                    ...localConfig.proportionalSymbolsConfig,
                    maxSize: v[0],
                  },
                })
              }
              className="w-64"
            />
            <span className="text-sm font-mono w-8 text-right">
              {localConfig.proportionalSymbolsConfig?.maxSize || 32}px
            </span>
          </FieldRow>
          <FieldRow label="Colour">
            <input
              type="color"
              value={localConfig.proportionalSymbolsConfig?.colour || '#0e98d9'}
              onChange={(e) =>
                updateConfig({
                  proportionalSymbolsConfig: {
                    ...localConfig.proportionalSymbolsConfig,
                    colour: e.target.value,
                  },
                })
              }
              className="w-10 h-10 rounded border-0 cursor-pointer"
            />
            <input
              type="text"
              value={localConfig.proportionalSymbolsConfig?.colour || '#0e98d9'}
              onChange={(e) =>
                updateConfig({
                  proportionalSymbolsConfig: {
                    ...localConfig.proportionalSymbolsConfig,
                    colour: e.target.value,
                  },
                })
              }
              className="w-24 text-xs font-mono"
            />
          </FieldRow>
        </Section>

        <Section title="Value Range" description="Data value range for proportional scaling">
          <FieldRow label="Min Value">
            <Input
              type="number"
              value={localConfig.proportionalSymbolsConfig?.minValue || 0}
              onChange={(e) =>
                updateConfig({
                  proportionalSymbolsConfig: {
                    ...localConfig.proportionalSymbolsConfig,
                    minValue: parseFloat(e.target.value),
                  },
                })
              }
              className="w-32"
            />
          </FieldRow>
          <FieldRow label="Max Value">
            <Input
              type="number"
              value={localConfig.proportionalSymbolsConfig?.maxValue || 1000}
              onChange={(e) =>
                updateConfig({
                  proportionalSymbolsConfig: {
                    ...localConfig.proportionalSymbolsConfig,
                    maxValue: parseFloat(e.target.value),
                  },
                })
              }
              className="w-32"
            />
          </FieldRow>
        </Section>
      </TabsContent>

      {/* Labels Tab (common to all renderers) */}
      <TabsContent value="labels" className="space-y-4">
        <Section
          title="Labels"
          description="Feature labelling configuration"
          className="flex items-center justify-between"
        >
          <Switch
            checked={localConfig.labelConfig?.enabled || false}
            onCheckedChange={(checked) =>
              updateConfig({ labelConfig: { ...localConfig.labelConfig, enabled: checked } })
            }
          />
        </Section>

        {localConfig.labelConfig?.enabled && (
          <>
            <Section title="Label Field" description="Attribute field to display">
              <FieldRow label="Field">
                <Select
                  value={localConfig.labelConfig?.field || ''}
                  onValueChange={(v) =>
                    updateConfig({ labelConfig: { ...localConfig.labelConfig, field: v } })
                  }
                >
                  {fields.map((f) => (
                    <SelectItem key={f.name} value={f.name}>
                      {f.alias || f.name}
                    </SelectItem>
                  ))}
                </Select>
              </FieldRow>
            </Section>

            <Section title="Placement" description="Where to place labels relative to features">
              <FieldRow label="Placement">
                <Select
                  value={localConfig.labelConfig?.placement || 'point'}
                  onValueChange={(v) =>
                    updateConfig({
                      labelConfig: { ...localConfig.labelConfig, placement: v as any },
                    })
                  }
                >
                  <SelectItem value="point">Point</SelectItem>
                  <SelectItem value="line">Line</SelectItem>
                  <SelectItem value="line-center">Line Center</SelectItem>
                  <SelectItem value="polygon-centroid">Polygon Centroid</SelectItem>
                  <SelectItem value="polygon-internal">Polygon Internal</SelectItem>
                </Select>
              </FieldRow>
            </Section>

            <Section title="Appearance" description="Label text styling">
              <FieldRow label="Font Size (px)">
                <Slider
                  value={[localConfig.labelConfig?.fontSize || 11]}
                  min={8}
                  max={24}
                  step={1}
                  onValueChange={(v) =>
                    updateConfig({ labelConfig: { ...localConfig.labelConfig, fontSize: v[0] } })
                  }
                  className="w-64"
                />
                <span className="text-sm font-mono w-8 text-right">
                  {localConfig.labelConfig?.fontSize || 11}px
                </span>
              </FieldRow>
              <FieldRow label="Text Colour">
                <input
                  type="color"
                  value={localConfig.labelConfig?.textColor || '#1e293b'}
                  onChange={(e) =>
                    updateConfig({
                      labelConfig: { ...localConfig.labelConfig, textColor: e.target.value },
                    })
                  }
                  className="w-10 h-10 rounded border-0"
                />
                <input
                  type="text"
                  value={localConfig.labelConfig?.textColor || '#1e293b'}
                  onChange={(e) =>
                    updateConfig({
                      labelConfig: { ...localConfig.labelConfig, textColor: e.target.value },
                    })
                  }
                  className="w-24 text-xs font-mono"
                />
              </FieldRow>
              <FieldRow label="Halo Colour">
                <input
                  type="color"
                  value={localConfig.labelConfig?.haloColor || '#ffffff'}
                  onChange={(e) =>
                    updateConfig({
                      labelConfig: { ...localConfig.labelConfig, haloColor: e.target.value },
                    })
                  }
                  className="w-10 h-10 rounded border-0"
                />
                <input
                  type="text"
                  value={localConfig.labelConfig?.haloColor || '#ffffff'}
                  onChange={(e) =>
                    updateConfig({
                      labelConfig: { ...localConfig.labelConfig, haloColor: e.target.value },
                    })
                  }
                  className="w-24 text-xs font-mono"
                />
              </FieldRow>
              <FieldRow label="Halo Width (px)">
                <Slider
                  value={[localConfig.labelConfig?.haloWidth || 1.5]}
                  min={0}
                  max={4}
                  step={0.5}
                  onValueChange={(v) =>
                    updateConfig({ labelConfig: { ...localConfig.labelConfig, haloWidth: v[0] } })
                  }
                  className="w-64"
                />
                <span className="text-sm font-mono w-8 text-right">
                  {localConfig.labelConfig?.haloWidth || 1.5}px
                </span>
              </FieldRow>
            </Section>

            <Section title="Visibility" description="Scale-dependent label visibility">
              <FieldRow label="Min Zoom">
                <Slider
                  value={[localConfig.labelConfig?.minZoom || 10]}
                  min={0}
                  max={22}
                  step={1}
                  onValueChange={(v) =>
                    updateConfig({ labelConfig: { ...localConfig.labelConfig, minZoom: v[0] } })
                  }
                  className="w-64"
                />
                <span className="text-sm font-mono w-8 text-right">
                  {localConfig.labelConfig?.minZoom || 10}
                </span>
              </FieldRow>
              <FieldRow label="Max Zoom">
                <Slider
                  value={[localConfig.labelConfig?.maxZoom || 22]}
                  min={0}
                  max={22}
                  step={1}
                  onValueChange={(v) =>
                    updateConfig({ labelConfig: { ...localConfig.labelConfig, maxZoom: v[0] } })
                  }
                  className="w-64"
                />
                <span className="text-sm font-mono w-8 text-right">
                  {localConfig.labelConfig?.maxZoom || 22}
                </span>
              </FieldRow>
            </Section>

            <Section title="Collision & Overlap" description="Label collision handling">
              <FieldRow label="Allow Overlap">
                <Switch
                  checked={localConfig.labelConfig?.allowOverlap || false}
                  onCheckedChange={(checked) =>
                    updateConfig({
                      labelConfig: { ...localConfig.labelConfig, allowOverlap: checked },
                    })
                  }
                />
              </FieldRow>
              <FieldRow label="Min Distance (px)">
                <Slider
                  value={[localConfig.labelConfig?.minDistance || 100]}
                  min={0}
                  max={500}
                  step={10}
                  onValueChange={(v) =>
                    updateConfig({ labelConfig: { ...localConfig.labelConfig, minDistance: v[0] } })
                  }
                  className="w-64"
                />
                <span className="text-sm font-mono w-8 text-right">
                  {localConfig.labelConfig?.minDistance || 100}px
                </span>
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
