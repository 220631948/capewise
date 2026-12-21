/**
 * ============================================================
 * FILE: src/services/legendService.ts
 * PURPOSE:
 *   Dynamic legend generation for MapLibre thematic layers.
 *   Generates legend descriptors from renderer classification
 *   results, colour schemes, and layer configurations.
 *
 * RESPONSIBILITIES:
 *   - Build legend items from classification breaks + colours
 *   - Generate MapLibre-compatible legend descriptor
 *   - Support all renderer types (graduated, unique values, graduated symbols)
 *   - Provide layout hints for UI (horizontal, vertical, compact)
 *
 * ARCHITECTURE ROLE:
 *   Domain service consumed by MapLegend component, LayerPanel,
 *   and any legend UI component.
 *
 * KEY ELEMENTS:
 *   - LegendType enum
 *   - LegendItem interface
 *   - LegendDescriptor interface
 *   - LegendService class
 *
 * DEPENDENCIES:
 *   - classificationService (formatBreakLabel)
 *   - colourSchemeService
 *
 * CHANGE NOTES:
 *   - 2026-11-12: Created for Phase 3 Cartography (Part B.9)
 * ============================================================
 */

export enum LegendType {
  GRADUATED_COLOURS = 'graduated_colours',
  UNIQUE_VALUES = 'unique_values',
  GRADUATED_SYMBOLS = 'graduated_symbols',
  PROPORTIONAL_SYMBOLS = 'proportional_symbols',
  HEATMAP = 'heatmap',
  DOT_DENSITY = 'dot_density',
  CONTINUOUS = 'continuous',
}

export enum LegendOrientation {
  VERTICAL = 'vertical',
  HORIZONTAL = 'horizontal',
}

export interface LegendItem {
  label: string;
  colour: string;
  index: number;
  min?: number;
  max?: number;
  count?: number;
  symbol?: 'circle' | 'square' | 'triangle' | 'cross';
  size?: number;
  isOther?: boolean;
}

export interface LegendDescriptor {
  id: string;
  title: string;
  type: LegendType;
  orientation: LegendOrientation;
  items: LegendItem[];
  unit?: string;
  classificationMethod?: string;
  totalCount?: number;
  missingCount?: number;
  showNoData?: boolean;
  className?: string;
  interactive?: boolean;
  footer?: string;
}

export interface LegendServiceOptions {
  defaultOrientation?: LegendOrientation;
  showCounts?: boolean;
  showRange?: boolean;
  decimals?: number;
  unitLabel?: string;
  maxItems?: number;
}

function formatBreakLabel(breaks: number[], index: number, decimals: number): string {
  if (index < 0 || index >= breaks.length) return '';
  const upper = breaks[index];
  const lower = index === 0 ? -Infinity : breaks[index - 1];
  if (!isFinite(lower)) return `≤ ${upper.toFixed(decimals)}`;
  return `${lower.toFixed(decimals)} – ${upper.toFixed(decimals)}`;
}

function interpolateColour(colour1: string, colour2: string, t: number): string {
  const c1 = hexToRgb(colour1);
  const c2 = hexToRgb(colour2);
  const r = Math.round(c1.r + (c2.r - c1.r) * t);
  const g = Math.round(c1.g + (c2.g - c1.g) * t);
  const b = Math.round(c1.b + (c2.b - c1.b) * t);
  return rgbToHex(r, g, b);
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '');
  const bigint = parseInt(clean, 16);
  return {
    r: (bigint >> 16) & 255,
    g: (bigint >> 8) & 255,
    b: bigint & 255,
  };
}

function rgbToHex(r: number, g: number, b: number): string {
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
}

function interpolateColourFromStops(stops: [number, string][], stop: number): string {
  for (let i = 0; i < stops.length - 1; i++) {
    if (stop >= stops[i][0] && stop <= stops[i + 1][0]) {
      const t = (stop - stops[i][0]) / (stops[i + 1][0] - stops[i][0]);
      return interpolateColour(stops[i][1], stops[i + 1][1], t);
    }
    return stops[stops.length - 1][1];
  }

  function hexToRgb(hex: string): { r: number; g: number; b: number } {
    const clean = hex.replace('#', '');
    const bigint = parseInt(clean, 16);
    return {
      r: (bigint >> 16) & 255,
      g: (bigint >> 8) & 255,
      b: bigint & 255,
    };
  }

  function rgbToHex(r: number, g: number, b: number): string {
    return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
  }
}

export class LegendService {
  private options: LegendServiceOptions;

  constructor(options: LegendServiceOptions = {}) {
    this.options = {
      defaultOrientation: LegendOrientation.VERTICAL,
      showCounts: true,
      showRange: true,
      decimals: 2,
      unitLabel: '',
      maxItems: 20,
      ...options,
    };
  }

  buildGraduatedColoursLegend(
    classification: {
      breaks: number[];
      method: string;
      classCount: number;
      min: number;
      max: number;
    },
    colours: string[],
    options: {
      unitLabel?: string;
      fieldLabel?: string;
      showCounts?: boolean;
      counts?: number[];
      missingCount?: number;
      classificationMethod?: string;
    } = {}
  ): LegendDescriptor {
    const {
      unitLabel = '',
      fieldLabel = '',
      showCounts = true,
      counts = [],
      missingCount = 0,
      classificationMethod,
    } = options;
    const decimals = this.options.decimals ?? 2;

    const items: LegendItem[] = [];
    for (let i = 0; i < classification.breaks.length; i++) {
      const min = i === 0 ? classification.min : classification.breaks[i - 1];
      const max = classification.breaks[i];
      const label = formatBreakLabel(classification.breaks, i, decimals);
      const fullLabel = unitLabel ? `${label} ${unitLabel}` : label;

      items.push({
        label: fullLabel,
        colour: colours[i] || '#cccccc',
        index: i,
        min,
        max,
        count: showCounts && counts[i] ? counts[i] : undefined,
      });
    }

    return {
      id: `graduated-${Date.now()}`,
      title: 'Graduated Colours',
      type: LegendType.GRADUATED_COLOURS,
      orientation: LegendOrientation.VERTICAL,
      items,
      unit: '',
      classificationMethod,
      totalCount: options.counts?.reduce((a, b) => a + b, 0),
      missingCount,
      showNoData: true,
      footer:
        'All values are statutory estimates per DMS 2015. Formal rights require Section 13 zoning certificate.',
    };
  }

  buildUniqueValuesLegend(
    categories: Array<{ value: string; label: string; colour: string; count?: number }>,
    options: {
      fieldLabel?: string;
      showCounts?: boolean;
      missingCount?: number;
    } = {}
  ): LegendDescriptor {
    const { fieldLabel = '', showCounts = true, missingCount = 0 } = options;

    const items: LegendItem[] = categories.map((cat, i) => ({
      label: cat.label,
      colour: cat.colour,
      index: i,
      count: showCounts && cat.count ? cat.count : undefined,
    }));

    return {
      id: `unique-${Date.now()}`,
      title: fieldLabel || 'Categories',
      type: LegendType.UNIQUE_VALUES,
      orientation: LegendOrientation.VERTICAL,
      items,
      unit: '',
      totalCount: categories.reduce((sum, c) => sum + (c.count || 0), 0),
      missingCount,
      showNoData: true,
    };
  }

  buildGraduatedSymbolsLegend(
    classification: {
      breaks: number[];
      method: string;
      classCount: number;
      min: number;
      max: number;
    },
    symbolSizes: number[],
    baseColour: string,
    options: {
      unitLabel?: string;
      classificationMethod?: string;
    } = {}
  ): LegendDescriptor {
    const { classificationMethod } = options;
    const items: LegendItem[] = [];

    for (let i = 0; i < classification.breaks.length; i++) {
      const min = i === 0 ? classification.min : classification.breaks[i - 1];
      const max = classification.breaks[i];
      const label = formatBreakLabel(classification.breaks, i, 0);

      items.push({
        label: `${classification.breaks[i].toFixed(0)}+`,
        colour: '#0e98d9',
        index: i,
        min: i === 0 ? classification.min : classification.breaks[i - 1],
        max: classification.breaks[i],
        symbol: 'circle',
        size: symbolSizes[i] || 8,
      });
    }

    return {
      id: `graduated-symbols-${Date.now()}`,
      title: 'Graduated Symbols',
      type: LegendType.GRADUATED_SYMBOLS,
      orientation: LegendOrientation.VERTICAL,
      items,
      unit: '',
      classificationMethod: options.classificationMethod,
      showNoData: true,
    };
  }

  buildContinuousLegend(
    colourStops: [number, string][],
    options: {
      min: number;
      max: number;
      unitLabel?: string;
      labelCount?: number;
      title?: string;
    } = { min: 0, max: 100 }
  ): LegendDescriptor {
    const { min, max, unitLabel = '', labelCount = 5, title = 'Continuous' } = options;

    const items: LegendItem[] = [];

    for (let i = 0; i <= 4; i++) {
      const stop = i / 4;
      const value = min + (i / 4) * (max - min);
      const colour = interpolateColourFromStops(colourStops, i / 4);

      items.push({
        label: `${value.toFixed(0)}`,
        colour,
        index: i,
        min: value,
        max: value,
      });
    }

    return {
      id: `continuous-${Date.now()}`,
      title: 'Continuous',
      type: LegendType.CONTINUOUS,
      orientation: LegendOrientation.HORIZONTAL,
      items,
      unit: '',
      showNoData: true,
    };
  }

  buildFromRendererResult(
    rendererResult: {
      classification: {
        breaks: number[];
        method: string;
        classCount: number;
        min: number;
        max: number;
      };
      legendItems: Array<{
        label: string;
        colour: string;
        index: number;
        min?: number;
        max?: number;
      }>;
    },
    options: {
      unitLabel?: string;
      fieldLabel?: string;
      classificationMethod?: string;
      counts?: number[];
    } = {}
  ): LegendDescriptor {
    const { unitLabel = '', fieldLabel = '', classificationMethod, counts = [] } = options;

    const items: LegendItem[] = rendererResult.legendItems.map((item, i) => ({
      label: item.label,
      colour: item.colour,
      index: item.index,
      min: item.min,
      max: item.max,
      count: options.counts?.[i],
    }));

    return {
      id: `renderer-${Date.now()}`,
      title: fieldLabel || 'Graduated Colours',
      type: LegendType.GRADUATED_COLOURS,
      orientation: LegendOrientation.VERTICAL,
      items: rendererResult.legendItems,
      unit: unitLabel,
      classificationMethod,
      totalCount: counts?.reduce((a, b) => a + b, 0),
      showNoData: true,
    };
  }

  buildCompactLegend(
    items: LegendItem[],
    options: {
      maxItems?: number;
      orientation?: LegendOrientation;
      title?: string;
    } = {}
  ): LegendDescriptor {
    const { maxItems = 6, orientation = LegendOrientation.HORIZONTAL, title } = options;
    const trimmedItems = items.slice(0, maxItems);

    return {
      id: `compact-${Date.now()}`,
      title: title || 'Legend',
      type: LegendType.UNIQUE_VALUES,
      orientation,
      items: trimmedItems,
      unit: '',
      showNoData: false,
    };
  }

  setOptions(options: Partial<LegendServiceOptions>): void {
    this.options = { ...this.options, ...options };
  }

  getOptions(): LegendServiceOptions {
    return { ...this.options };
  }
}

export { formatBreakLabel, interpolateColour, interpolateColourFromStops };
export default LegendService;
