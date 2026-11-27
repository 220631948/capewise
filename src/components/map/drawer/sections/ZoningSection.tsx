/**
 * ============================================================
 * FILE: src/components/map/drawer/sections/ZoningSection.tsx
 * PURPOSE:
 *   Zoning information section for RightDetailDrawer.
 *   Displays DMS 2015 zoning classification, development parameters,
 *   and statutory context for the selected parcel.
 *
 * RESPONSIBILITIES:
 *   - Render zoning classification with color-coded badge
 *   - Display permissible floor factor, max height, ground coverage
 *   - Display permitted and consent land uses
 *   - Show statutory context with DMS 2015 reference
 *   - Handle loading and empty states gracefully
 *
 * ARCHITECTURE ROLE:
 *   Leaf section component in the drawer modularization tree.
 *   Owned by RightDetailDrawer shell via DrawerTabComponentProps.
 * ============================================================
 */
import React from 'react';
import type { DrawerTabComponentProps } from '@/components/map/drawer/types';
import { cn } from '@/lib/utils';

/**
 * Determine the color token for a given DMS zoning code.
 * Returns a Tailwind color class for visual zoning categorization.
 */
function getZoningColor(zoningCode: string | undefined): string {
  if (!zoningCode) return 'bg-gray-200 text-gray-900 dark:bg-gray-700 dark:text-gray-200';

  const code = zoningCode.toUpperCase();

  // Residential zones - blues
  if (code.startsWith('SR') || code.startsWith('GR')) return 'bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200';

  // Commercial zones - purples
  if (code.startsWith('GB') || code.startsWith('MU')) return 'bg-purple-100 text-purple-800 dark:bg-purple-900/50 dark:text-purple-200';

  // Industrial zones - oranges
  if (code.startsWith('M') || code.startsWith('I')) return 'bg-orange-100 text-orange-800 dark:bg-orange-900/50 dark:text-orange-200';

  // Agricultural/Open space - greens
  if (code.startsWith('AG') || code.startsWith('OS')) return 'bg-green-100 text-green-800 dark:bg-green-900/50 dark:text-green-200';

  // Default - gray
  return 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-200';
}

/**
 * Format a zoning code for display, adding spacing between letters and numbers.
 */
/**
 * Narrow an index-signature `unknown` value to a string.
 * ErfRecord carries `[key: string]: unknown`, so open-data fields are `unknown`
 * at compile time even when the runtime value is a plain string.
 */
function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** Narrow an index-signature `unknown` value to a finite number. */
function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * Format a zoning code for display, adding spacing between letters and numbers.
 */
function formatZoningCode(code: string | undefined): string {
  if (!code) return '—';
  return code
    .replace(/([A-Z])([0-9])/g, '$1 $2')
    .replace(/([0-9])([A-Z])/g, '$1 $2');
}

/**
 * Format a numeric value for display, adding units where appropriate.
 */
function formatMeasurement(value: number | undefined, unit: string): string {
  if (value === undefined || value === null) return '—';
  return `${Number(value).toLocaleString()}${unit}`;
}

export interface ZoningSectionProps {
  tabContext: DrawerTabComponentProps;
  className?: string;
}

export const ZoningSection: React.FC<ZoningSectionProps> = ({
  tabContext,
  className,
}) => {
  const { feature } = tabContext;

  if (!feature) {
    return (
      <div className={cn('flex flex-col gap-4 py-4', className)}>
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
            Zoning
          </span>
        </div>
        <div className="flex items-center gap-2 text-gray-500 dark:text-gray-400 text-sm">
          <span className="w-8 h-8 rounded bg-gray-200 dark:bg-gray-700 flex items-center justify-center text-sm">
            <span className="text-xs">?</span>
          </span>
          <span className="text-sm font-medium">No parcel selected</span>
        </div>
      </div>
    );
  }

  const zoningCode = (feature.zoningCode || feature.properties?.zoning || feature.properties?.ZONING) as
    | string
    | undefined;
  const zoningCategory =
    asString(feature.zoningCategory) ||
    asString(feature.properties?.zoningCategory) ||
    asString(feature.properties?.category) ||
    undefined;
  const zoningScheme =
    asString(feature.zoningScheme) ||
    asString(feature.properties?.zoningScheme) ||
    asString(feature.properties?.['zoningScheme']) ||
    'DMS 2015';
  const marketValuation =
    feature.lastValuation ?? asNumber(feature.properties?.currentValuationZar) ?? undefined;
  const extentM2 = feature.areaSqm ?? feature.properties?.areaSqm ?? undefined;
  const permittedUses: string[] | undefined = Array.isArray(feature.properties?.permittedUses)
    ? feature.properties.permittedUses.filter((u): u is string => typeof u === 'string')
    : undefined;
  const consentUses: string[] | undefined = Array.isArray(feature.properties?.consentUses)
    ? feature.properties.consentUses.filter((u): u is string => typeof u === 'string')
    : undefined;

  return (
    <div className={cn('flex flex-col gap-4 py-4', className)}>
      {/* Zoning classification header */}
      <div className="flex items-center gap-2">
        <span className={`text-xs font-semibold text-gray-800 dark:text-gray-200 uppercase tracking-wider ${getZoningColor(zoningCode)}`}>
          {formatZoningCode(zoningCode)}
        </span>
        <span className="text-sm font-semibold text-gray-800 dark:text-gray-200">
          {zoningCategory || 'Unknown zoning'}
        </span>
        <span className="text-xs text-gray-500 dark:text-gray-400 uppercase tracking-wider">
          {zoningScheme}
        </span>
      </div>

      {/* Development parameters grid */}
      <div className="grid grid-cols-2 gap-2">
        <div className="bg-gray-50 dark:bg-gray-800/50 rounded-lg p-3">
          <div className="text-xs text-gray-500 dark:text-gray-400 uppercase tracking-wider">
            Max Floor Factor
          </div>
          <div className="text-sm font-semibold text-gray-800 dark:text-gray-200">
            {asNumber(feature.floorFactor) ?? asNumber(feature.properties?.floorFactor) ?? '—'}
          </div>
        </div>
        <div className="bg-gray-50 dark:bg-gray-800/50 rounded-lg p-3">
          <div className="text-xs text-gray-500 dark:text-gray-400 uppercase tracking-wider">
            Max Coverage
          </div>
          <div className="text-sm font-semibold text-gray-800 dark:text-gray-200">
            {asNumber(feature.coverage) !== undefined
              ? `${asNumber(feature.coverage)}%`
              : (asNumber(feature.properties?.groundCoverage) ?? '—')}
          </div>
        </div>
        <div className="bg-gray-50 dark:bg-gray-800/50 rounded-lg p-3">
          <div className="text-xs text-gray-500 dark:text-gray-400 uppercase tracking-wider">
            Max Height (m)
          </div>
          <div className="text-sm font-semibold text-gray-800 dark:text-gray-200">
            {asNumber(feature.maxHeight) ?? asNumber(feature.properties?.maxHeight) ?? '—'}
          </div>
        </div>
        <div className="bg-gray-50 dark:bg-gray-800/50 rounded-lg p-3">
          <div className="text-xs text-gray-500 dark:text-gray-400 uppercase tracking-wider">
            Market Value (ZAR)
          </div>
          <div className="text-sm font-semibold text-gray-800 dark:text-gray-200">
            {marketValuation !== undefined ? `R ${Number(marketValuation).toLocaleString()}` : '—'}
          </div>
        </div>
        <div className="bg-gray-50 dark:bg-gray-800/50 rounded-lg p-3">
          <div className="text-xs text-gray-500 dark:text-gray-400 uppercase tracking-wider">
            Extent (m²)
          </div>
          <div className="text-sm font-semibold text-gray-800 dark:text-gray-200">
            {extentM2 !== undefined ? Number(extentM2).toLocaleString() : '—'}
          </div>
        </div>
      </div>

      {/* Permitted uses */}
      <div className="mt-4">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
            Permitted Uses
          </span>
        </div>
        <div className="flex flex-wrap gap-1">
          {permittedUses?.map((use: string) => (
            <span key={use} className="px-2 py-1 text-xs bg-gray-100 dark:bg-gray-700 rounded text-gray-700 dark:text-gray-300">
              {use}
            </span>
          )) || (
            <span className="text-xs text-gray-500 dark:text-gray-400">No permitted uses listed</span>
          )}
        </div>
      </div>

      {/* Consent uses */}
      <div className="mt-3">
        <div className="flex items-center gap-2 mb-1">
          <span className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
            Consent Uses
          </span>
        </div>
        <div className="flex flex-wrap gap-1">
          {consentUses?.map((use: string) => (
            <span key={use} className="px-2 py-1 text-xs bg-yellow-50 dark:bg-yellow-900/30 text-yellow-700 dark:text-yellow-200 rounded">
              {use}
            </span>
          )) || (
            <span className="text-xs text-gray-500 dark:text-gray-400">No consent uses listed</span>
          )}
        </div>
      </div>

      {/* Statutory context */}
      <div className="mt-4">
        <div className="flex items-center gap-2 mb-2">
          <span className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
            Statutory Context
          </span>
        </div>
        <div className="text-xs text-gray-600 dark:text-gray-300 leading-relaxed">
          <span className="font-semibold text-gray-800 dark:text-gray-200">Zoning Scheme:</span>
          {zoningScheme}<br />
          <span className="font-semibold text-gray-800 dark:text-gray-200">Source:</span>
          City of Cape Town Open Data (cct-cadastre)<br />
          <span className="font-semibold text-gray-800 dark:text-gray-200">Retrieved:</span>
          {new Date().toLocaleDateString('en-ZA')}
        </div>
      </div>
    </div>
  );
};