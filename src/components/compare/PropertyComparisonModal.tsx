/**
 * ============================================================
 * FILE: src/components/compare/PropertyComparisonModal.tsx
 * PURPOSE:
 *   Full-screen modal for side-by-side "Property Parity Comparison" of
 *   selected compare items. Auto-minimizes to a floating pill when fewer
 *   than 2 items are selected so the user can add another property.
 *
 * RESPONSIBILITIES:
 *   - Render per-item columns (rateable value, zoning, cadastral specs, valuation trend chart).
 *   - Auto-minimize/maximize based on compareItems.length.
 *   - Support removing items, clearing all, and minimizing the modal.
 *
 * ARCHITECTURE ROLE:
 *   Dedicated compare view layer driven by CompareContext state.
 *
 * KEY ELEMENTS:
 *   - PropertyComparisonModal (exported React.FC).
 *   - Minimized floating pill state and dual-pane expanded layout.
 *   - Shared formatZar ZAR helper from @/utils/formatters.
 *
 * DEPENDENCIES:
 *   - @/contexts/CompareContext (useCompareState).
 *   - @/components/charts/ValuationTrendChart; lucide-react; ../ui/Button.
 *
 * DATA FLOW:
 *   Input:
 *     compareItems from context.
 *   Output:
 *     removeFromCompare/clearCompare mutations; rendered modal/pill.
 *
 * CHANGE NOTES:
 *   - Returns null when the compare list is empty.
 *   - Cadastral area read from data.properties['SHAPE.STArea()'].
 *   - Columns are 480px wide with horizontal scroll for >2 items.
 *   - 2026-11-29: removed fabricated fallbacks. Absent values render as
 *     "Not recorded" / "Suburb not recorded" / "Zoning not recorded" /
 *     "Property type not recorded" instead of invented data. No placeholder
 *     parcel is ever synthesised to fill a comparison column.
 *
 * AI AGENT NOTES:
 *   - data fields are loosely typed; a missing value must render as
 *     "Not recorded", never as an invented default. Formatting a missing
 *     valuation as "ZAR 0" asserts a fact the dataset does not carry.
 *   - The single-item column carries exactly one CTA (minimize to the map to
 *     pick another parcel); it never fabricates a second item.
 * ============================================================
 */
import React, { useState } from 'react';
import { X, Scale, MapPin, Building2, Tag, Minimize2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/Dialog';
import { useCompareState } from '@/contexts/CompareContext';
import { ValuationTrendChart } from '@/components/charts/ValuationTrendChart';
import { formatZar } from '@/utils/formatters';

export const PropertyComparisonModal: React.FC = () => {
  const { compareItems, removeFromCompare, clearCompare } = useCompareState();
  const [isMinimized, setIsMinimized] = useState(false);

  // Auto-minimize if only 1 item to allow selecting another
  React.useEffect(() => {
    if (compareItems.length === 1) {
      setIsMinimized(true);
    } else if (compareItems.length >= 2) {
      setIsMinimized(false);
    }
  }, [compareItems.length]);

  if (compareItems.length === 0) return null;

  if (isMinimized) {
    return (
      <div className="fixed bottom-6 cursor-pointer left-1/2 -translate-x-1/2 z-dock bg-surface-50 rounded-full shadow-2xl border border-primary-200 px-5 py-3 flex items-center gap-4 animate-in slide-in-from-bottom-5">
        <div className="flex items-center gap-2">
          <div className="p-1.5 bg-primary-100 text-primary-700 rounded-full animate-pulse">
            <Scale className="w-4 h-4" />
          </div>
          <span className="text-sm font-bold text-surface-900">
            {compareItems.length} Parcel{compareItems.length > 1 ? 's' : ''} Selected
          </span>
        </div>
        <p className="text-xs text-surface-500 hidden sm:block">
          Select another property to compare
        </p>
        <div className="flex items-center gap-2 pl-4 border-l border-surface-200">
          <Button
            size="sm"
            onClick={() => setIsMinimized(false)}
            className="h-8 text-xs bg-primary-700 hover:bg-primary-800 text-white rounded-full px-4"
          >
            Compare
          </Button>
          <button
            onClick={clearCompare}
            aria-label="Clear all compared properties"
            className="p-1 hover:bg-surface-200 rounded-full text-surface-400 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  // Render a dual pane for exactly 2 or more items (up to 4, but we focus on dual for this UX pattern)
  return (
    <Dialog
      open={true}
      onOpenChange={(open) => {
        if (!open) setIsMinimized(true);
      }}
    >
      <DialogContent
        size="6xl"
        hideCloseButton
        className="bg-surface-50 border-surface-200 rounded-3xl shadow-2xl flex flex-col max-h-[90vh] overflow-hidden p-0 gap-0"
      >
        {/* Header */}
        <div className="p-5 border-b border-surface-200 flex items-center justify-between bg-surface-50 shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-primary-100 text-primary-700 rounded-xl">
              <Scale className="w-5 h-5" />
            </div>
            <div>
              <DialogTitle className="font-bold text-surface-900 text-lg tracking-tight">
                Property Parity Comparison
              </DialogTitle>
              <DialogDescription className="text-xs text-surface-500">
                Side-by-side analysis of spatial attributes and municipal evaluations
              </DialogDescription>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsMinimized(true)}
              className="text-xs h-8 flex items-center gap-1.5 border-primary-200 text-primary-700 hover:bg-primary-50"
            >
              <Minimize2 className="w-3.5 h-3.5" /> Minimize
            </Button>
            <Button variant="outline" size="sm" onClick={clearCompare} className="text-xs h-8">
              Clear All
            </Button>
            <button
              onClick={() => setIsMinimized(true)}
              aria-label="Close comparison"
              className="p-2 hover:bg-surface-200/50 rounded-xl text-surface-400 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content Body - Horizontal scroll if more than 2, but we mostly focus on dual */}
        <div className="flex-1 overflow-x-auto p-6 bg-surface-100/50">
          <div className="flex gap-6 h-full min-w-max">
            {compareItems.map((item, index) => {
              const data = item.data;
              const rawValuation =
                data?.landValue ?? data?.lastValuation ?? data?.valuationZar ?? null;
              const formattedValuation =
                rawValuation === null || rawValuation === undefined || rawValuation === ''
                  ? 'Not recorded'
                  : formatZar(Number(rawValuation), { fallback: 'Not recorded' });

              return (
                <div
                  key={`${item.id}-${index}`}
                  className="w-[480px] bg-surface-50 rounded-2xl border border-surface-200 shadow-sm flex flex-col h-full overflow-hidden relative"
                >
                  <div className="absolute top-4 right-4 z-10">
                    <button
                      onClick={() => removeFromCompare(item.id)}
                      aria-label="Remove property from comparison"
                      className="p-1.5 bg-surface-50/80 hover:bg-state-error/15 hover:text-state-error text-surface-400 rounded-lg shadow-sm backdrop-blur-sm transition-all border border-surface-200"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Item Header */}
                  <div className="p-6 border-b border-surface-100 bg-gradient-to-br from-surface-50 to-white">
                    <div className="flex items-center gap-2 mb-2">
                      <span className="px-2.5 py-1 bg-primary-50 text-primary-700 font-bold text-[10px] tracking-widest uppercase rounded-full border border-primary-100">
                        Option {index + 1}
                      </span>
                      <span className="text-[10px] text-surface-400 font-medium">{item.type}</span>
                    </div>
                    <h3 className="text-xl font-bold text-surface-900 tracking-tight">
                      {item.title}
                    </h3>
                    <p className="text-sm text-surface-500 flex items-center gap-1.5 mt-1">
                      <MapPin className="w-3.5 h-3.5" />
                      {item.subtitle || data?.suburb || 'Suburb not recorded'}
                    </p>
                  </div>

                  {/* Item Attributes Body */}
                  <div className="flex-1 overflow-y-auto p-6 space-y-6">
                    {/* Key Metrics */}
                    <div className="grid grid-cols-2 gap-3">
                      <div className="p-4 bg-surface-50 rounded-xl border border-surface-100">
                        <div className="flex items-center gap-1.5 text-surface-400 mb-1">
                          <Tag className="w-3.5 h-3.5" />
                          <span className="text-[10px] font-bold uppercase tracking-widest">
                            Rateable Value
                          </span>
                        </div>
                        <p className="font-mono text-lg font-bold text-surface-900">
                          {formattedValuation}
                        </p>
                      </div>
                      <div className="p-4 bg-surface-50 rounded-xl border border-surface-100">
                        <div className="flex items-center gap-1.5 text-surface-400 mb-1">
                          <Building2 className="w-3.5 h-3.5" />
                          <span className="text-[10px] font-bold uppercase tracking-widest">
                            Zoning
                          </span>
                        </div>
                        <p className="text-sm font-semibold text-surface-900 truncate">
                          {data?.zoning || 'Zoning not recorded'}
                        </p>
                      </div>
                    </div>

                    <div className="space-y-3">
                      <h4 className="text-xs font-bold uppercase tracking-widest text-surface-500 border-b border-surface-100 pb-2">
                        Cadastral Specifications
                      </h4>
                      <dl className="space-y-2 text-sm">
                        <div className="flex justify-between py-1 border-b border-surface-50">
                          <dt className="text-surface-500 font-medium text-xs">Total Area</dt>
                          <dd className="font-bold text-surface-900 font-mono text-xs">
                            {data?.properties?.['SHAPE.STArea()']
                              ? `${Math.round(data.properties['SHAPE.STArea()'])} m²`
                              : 'Unknown'}
                          </dd>
                        </div>
                        <div className="flex justify-between py-1 border-b border-surface-50">
                          <dt className="text-surface-500 font-medium text-xs">Property Type</dt>
                          <dd className="font-semibold text-surface-900 text-xs">
                            {data?.propertyType || 'Property type not recorded'}
                          </dd>
                        </div>
                        <div className="flex justify-between py-1 border-b border-surface-50">
                          <dt className="text-surface-500 font-medium text-xs">Bedrooms</dt>
                          <dd className="font-semibold text-surface-900 text-xs">
                            {data?.bedrooms || 'N/A'}
                          </dd>
                        </div>
                        <div className="flex justify-between py-1 border-b border-surface-50">
                          <dt className="text-surface-500 font-medium text-xs">
                            Centroid Longitude
                          </dt>
                          <dd className="font-mono text-surface-900 text-xs">
                            {data?.center?.lng ? data.center.lng.toFixed(5) : 'Unknown'}
                          </dd>
                        </div>
                        <div className="flex justify-between py-1 border-b border-surface-50">
                          <dt className="text-surface-500 font-medium text-xs">
                            Centroid Latitude
                          </dt>
                          <dd className="font-mono text-surface-900 text-xs">
                            {data?.center?.lat ? data.center.lat.toFixed(5) : 'Unknown'}
                          </dd>
                        </div>
                      </dl>
                    </div>

                    {/* Chart Context */}
                    <div className="space-y-3 pt-2">
                      <h4 className="text-xs font-bold uppercase tracking-widest text-surface-500 border-b border-surface-100 pb-2">
                        Historical Trajectory
                      </h4>
                      <div className="h-[200px] bg-surface-50 border border-surface-100 rounded-xl p-2 pb-0">
                        <ValuationTrendChart data={data?.history || []} />
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}

            {compareItems.length === 1 && (
              <div className="w-[480px] bg-surface-50/50 rounded-2xl border-2 border-dashed border-surface-200 flex flex-col items-center justify-center p-8 text-center h-full">
                <div className="w-16 h-16 bg-surface-50 border border-surface-200 rounded-2xl shadow-sm flex items-center justify-center mb-4">
                  <Scale className="w-8 h-8 text-surface-300" />
                </div>
                <h3 className="font-bold text-surface-900 mb-2">Add another property</h3>
                <p className="text-sm text-surface-500 max-w-[280px] mb-4">
                  Select "Compare" on another ERF parcel to enable side-by-side comparative analysis
                  of metrics and history.
                </p>
                <Button
                  size="sm"
                  onClick={() => setIsMinimized(true)}
                  className="bg-primary-700 hover:bg-primary-800 text-white rounded-full px-4"
                >
                  Pick another parcel
                </Button>
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
