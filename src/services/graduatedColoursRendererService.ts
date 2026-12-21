/**
 * ============================================================
 * FILE: src/services/graduatedColoursRendererService.ts
 * PURPOSE:
 *   Graduated Colours (quantitative choropleth) renderer for
 *   MapLibre GL. Builds interpolate/match expressions for
 *   quantitative data classification with support for all
 *   classification methods and colour schemes.
 *
 * RESPONSIBILITIES:
 *   - Build MapLibre interpolate expressions for continuous gradients
 *   - Build MapLibre match expressions for classified choropleth
 *   - Handle classification breaks and colour assignment
 *   - Generate MapLibre-ready paint properties
 *
 * ARCHITECTURE ROLE:
 *   Domain service consumed by SymbologyPanel, ActiveVectorLayer,
 *   and any quantitative choropleth workflow.
 *
 * KEY ELEMENTS:
 *   - GraduatedColoursRenderer class
 *   - buildInterpolateExpression() — continuous gradient
 *   - buildMatchExpression() — classified choropleth
 *   - getPaintProperties() — complete MapLibre paint object
 *
 * DEPENDENCIES:
 *   - classificationService (calculateBreaks)
 *   - colourSchemeService (getSchemeColours, generateContinuousStops)
 *
 * DATA FLOW:
 *   Input: data values, attribute field, classification options
 *   Output: MapLibre paint object + legend descriptor
 *
 * CHANGE NOTES:
 *   - 2026-11-12: Created for Phase 3 Cartography (Parts B.7-B.11)
 * ============================================================
 */

import { calculateBreaks, ClassificationResult } from './classificationService';
import { getSchemeColours } from './colourSchemeService';

export interface GraduatedColoursOptions {
  /** Attribute field to classify (e.g., 'valuationZar', 'population') */
  valueProperty: string;
  /** Classification method */
  method:
    | 'natural_breaks'
    | 'quantile'
    | 'equal_interval'
    | 'geometric_interval'
    | 'standard_deviation'
    | 'manual';
  /** Number of classes (default 5) */
  classCount?: number;
  /** Colour scheme name (from colourSchemeService) */
  colourScheme?: string;
  /** Reverse colour order */
  reverseColours?: boolean;
  /** Manual breaks (for manual method) */
  manualBreaks?: number[];
  /** Opacity for fills (0-1) */
  fillOpacity?: number;
  /** Outline opacity */
  outlineOpacity?: number;
  /** Outline width */
  outlineWidth?: number;
  /** Outline colour (hex) */
  outlineColour?: string;
  /** Unit label for legend (e.g., 'm²', 'people', 'ZAR') */
  unitLabel?: string;
  /** Decimals for break labels */
  decimals?: number;
}

export interface RendererResult {
  /** MapLibre paint property object */
  paint: Record<string, unknown>;
  /** Classification result with breaks */
  classification: {
    breaks: number[];
    method: string;
    classCount: number;
    min: number;
    max: number;
  };
  /** Legend items for UI */
  legendItems: LegendItem[];
  /** MapLibre paint property object (for fill layers) */
  fillPaint: Record<string, unknown>;
  /** MapLibre paint property object (for line/outline layers) */
  linePaint?: Record<string, unknown>;
}

export interface LegendItem {
  label: string;
  colour: string;
  index: number;
  min?: number;
  max?: number;
  count?: number;
}

export interface GraduatedColoursRendererOptions {
  /** Raw data values for classification */
  values: (number | null | undefined)[];
  /** Options for renderer */
  options: GraduatedColoursOptions;
}

/**
 * Build MapLibre interpolate expression for continuous gradient
 */
function buildInterpolateExpression(
  property: string,
  stops: [number, string][],
  baseOpacity: number
): unknown[] {
  const expr: unknown[] = ['interpolate', ['linear'], ['get', property]];
  for (const [stop, colour] of stops) {
    expr.push(stop, colour);
  }
  // Note: opacity handled separately via fill-opacity paint property
  return expr;
}

/**
 * Build MapLibre match expression for classified choropleth
 */
function buildMatchExpression(
  property: string,
  breaks: number[],
  colours: string[],
  fallbackColour: string
): unknown[] {
  const match: unknown[] = ['match', ['get', property]];
  const breaksCount = breaks.length;

  for (let i = 0; i < breaks.length; i++) {
    // For match expression, we need to check ranges
    // MapLibre match does exact match, so we use a different approach:
    // We'll use a step expression instead for classified data
    // Actually, for classified data we use step expression with breaks
    // This is handled by buildStepExpression below
    return buildStepExpression(property, breaks, colours, '#cccccc');
  }
}

/**
 * Build MapLibre step expression for classified choropleth
 * Step expression: value -> class colour based on upper bounds
 */
function buildStepExpression(
  property: string,
  breaks: number[],
  colours: string[],
  fallbackColour: string
): unknown[] {
  const expr: unknown[] = ['step', ['get', property]];

  for (let i = 0; i < breaks.length; i++) {
    expr.push(breaks[i], colours[i]);
  }

  expr.push('#cccccc'); // fallback for values above max break or null

  return expr;
}

/**
 * Build complete paint properties for a graduated colours layer
 */
export function buildGraduatedColoursPaint(
  options: GraduatedColoursOptions & {
    classification: ClassificationResult;
    schemeColours: string[];
  }
): { fillPaint: Record<string, unknown>; linePaint?: Record<string, unknown> } {
  const {
    classification,
    fillOpacity = 0.4,
    outlineOpacity = 0.8,
    outlineWidth = 1,
    outlineColour = '#ffffff',
    unitLabel = '',
    decimals = 2,
  } = options;
  const schemeColours = options.schemeColours || options['schemeColours'] || [];
  const colours = schemeColours.slice(0, classification.classCount);

  // Build step expression for fill-colour
  const fillColourExpr = buildStepExpression(
    options.valueProperty,
    classification.breaks,
    colours,
    '#cccccc'
  );

  const fillPaint: Record<string, unknown> = {
    'fill-color': fillColourExpr,
    'fill-opacity': fillOpacity,
  };

  const linePaint: Record<string, unknown> = {
    'line-color': '#ffffff',
    'line-width': 1,
    'line-opacity': 0.8,
  };

  return { fillPaint, linePaint };
}

/**
 * Main renderer class
 */
export class GraduatedColoursRenderer {
  private options: GraduatedColoursOptions;
  private classification: ClassificationResult | null = null;
  private schemeColours: string[] = [];

  constructor(options: GraduatedColoursOptions) {
    this.options = {
      classCount: 5,
      fillOpacity: 0.4,
      outlineOpacity: 0.8,
      outlineWidth: 1,
      outlineColour: '#ffffff',
      decimals: 2,
      ...options,
    };
  }

  /**
   * Classify data and prepare renderer
   */
  classify(values: (number | null | undefined)[]): ClassificationResult {
    const methodMap: Record<
      string,
      | 'natural_breaks'
      | 'quantile'
      | 'equal_interval'
      | 'geometric_interval'
      | 'standard_deviation'
      | 'manual'
    > = {
      natural_breaks: 'natural_breaks',
      quantile: 'quantile',
      equal_interval: 'equal_interval',
      geometric_interval: 'geometric_interval',
      standard_deviation: 'standard_deviation',
      manual: 'manual',
    };

    const method = methodMap[this.options.method] || 'equal_interval';
    const classCount = this.options.classCount || 5;

    this.classification = calculateBreaks(
      values,
      this.options.method as any,
      this.options.classCount,
      {
        breaks: this.options.manualBreaks,
      }
    );

    // Get colours from colour scheme
    const schemeName = this.options.colourScheme || 'CapeWiseBlues';
    this.schemeColours = getSchemeColours(
      this.options.colourScheme || 'CapeWiseBlues',
      this.classification.classCount,
      { reversed: this.options.reverseColours }
    );

    return this.classification;
  }

  /**
   * Get MapLibre fill paint properties
   */
  getFillPaint(): Record<string, unknown> {
    if (!this.classification || this.schemeColours.length === 0) {
      return { 'fill-color': '#cccccc', 'fill-opacity': 0.4 };
    }

    const colours = this.schemeColours.slice(0, this.classification!.classCount);
    const stepExpr = buildStepExpression(
      this.options.valueProperty,
      this.classification!.breaks,
      this.schemeColours.slice(0, this.classification!.classCount),
      '#cccccc'
    );

    return {
      'fill-color': buildStepExpression(
        this.options.valueProperty,
        this.classification!.breaks,
        this.schemeColours.slice(0, this.classification!.classCount),
        '#cccccc'
      ),
      'fill-opacity': this.options.fillOpacity ?? 0.4,
    };
  }

  /**
   * Get MapLibre line/outline paint properties
   */
  getLinePaint(): Record<string, unknown> {
    return {
      'line-color': this.options.outlineColour ?? '#ffffff',
      'line-width': this.options.outlineWidth ?? 1,
      'line-opacity': this.options.outlineOpacity ?? 0.8,
    };
  }

  /**
   * Get complete paint properties (fill + line)
   */
  getPaint(): { fillPaint: Record<string, unknown>; linePaint: Record<string, unknown> } {
    return {
      fillPaint: this.getFillPaint(),
      linePaint: this.getLinePaint(),
    };
  }

  /**
   * Generate legend items for UI
   */
  getLegendItems(
    unitLabel: string = '',
    decimals: number = 2
  ): Array<{
    label: string;
    colour: string;
    index: number;
    min?: number;
    max?: number;
  }> {
    if (!this.classification || this.schemeColours.length === 0) return [];

    const items = [];
    const colours = this.schemeColours.slice(0, this.classification!.classCount);

    for (let i = 0; i < this.classification!.breaks.length; i++) {
      const min = i === 0 ? this.classification!.min : this.classification!.breaks[i - 1];
      const max = this.classification!.breaks[i];
      items.push({
        label: `${min.toFixed(2)} – ${max.toFixed(2)}${this.options.unitLabel ? ' ' + this.options.unitLabel : ''}`,
        colour: this.schemeColours[i],
        index: i,
        min,
        max,
      });
    }

    return items;
  }

  /**
   * Get complete renderer result
   */
  getResult(values: (number | null | undefined)[]): {
    paint: { fillPaint: Record<string, unknown>; linePaint: Record<string, unknown> };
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
  } {
    if (!this.classification) {
      this.classify(values);
    }

    const legendItems = this.getLegendItems(this.options.unitLabel, this.options.decimals);

    return {
      paint: this.getPaint(),
      classification: {
        breaks: this.classification!.breaks,
        method: this.options.method,
        classCount: this.classification!.classCount,
        min: this.classification!.min,
        max: this.classification!.max,
      },
      legendItems,
    };
  }
}

/**
 * Convenience function: create renderer and get result in one call
 */
export function createGraduatedColoursRenderer(
  values: (number | null | undefined)[],
  options: GraduatedColoursOptions
): {
  paint: { fillPaint: Record<string, unknown>; linePaint: Record<string, unknown> };
  classification: {
    breaks: number[];
    method: string;
    classCount: number;
    min: number;
    max: number;
  };
  legendItems: Array<{ label: string; colour: string; index: number; min?: number; max?: number }>;
} {
  const renderer = new GraduatedColoursRenderer(options);
  return renderer.getResult(values);
}

export { buildStepExpression, buildMatchExpression, buildInterpolateExpression };

export default GraduatedColoursRenderer;
