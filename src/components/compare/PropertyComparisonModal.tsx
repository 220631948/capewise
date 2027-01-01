/**
 * ============================================================
 * FILE: src/components/compare/PropertyComparisonModal.tsx
 * PURPOSE:
 *   Strictly user-triggered controlled quick-compare dialog for side-by-side
 *   "Property Parity Comparison" of shortlisted compare items, opened from
 *   CompareTray's "Quick Peek" trigger.
 *
 * RESPONSIBILITIES:
 *   - Render controlled Dialog driven by `open` and `onOpenChange` props (never auto-opens).
 *   - Display hydrated `ComparisonDossierEntry` metrics from `CompareContext.dossierEntries`
 *     and `hydrationStatus`, with loading skeletons while hydrating and "Not recorded"
 *     for absent fields.
 *   - Provide "Open Full Compare" navigation to `/app/compare`, per-item remove, and clear-all.
 *
 * ARCHITECTURE ROLE:
 *   Optional in-place quick-peek overlay launched from `CompareTray` without leaving
 *   the current workspace view; scenario scoring and exports remain on `/app/compare`.
 *
 * KEY ELEMENTS:
 *   - PropertyComparisonModalProps (`open`, `onOpenChange`).
 *   - PropertyComparisonModal (exported React.FC).
 *   - Shared formatZar ZAR helper from @/utils/formatters.
 *
 * DEPENDENCIES:
 *   - @/contexts/CompareContext (useCompareState).
 *   - @/services/comparisonDossierService (normalizeParcelToDossierEntry, ComparisonDossierEntry).
 *   - react-router (useNavigate); lucide-react; @/components/ui (Button, IconButton, Dialog, Skeleton).
 *
 * DATA FLOW:
 *   Input:
 *     `open`, `onOpenChange` props; `compareItems`, `dossierEntries`, `hydrationStatus` from context.
 *   Output:
 *     `removeFromCompare` / `clearCompare` mutations; `onOpenChange(false)`; `/app/compare` navigation.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Reflowed comparison cards, add-property card, metric grids, and
 *     specification rows into a single vertical column below the `sm` (640px)
 *     breakpoint to satisfy WCAG 2.2 SC 1.4.10 Reflow at 320px / 400% zoom while
 *     preserving side-by-side cards at `sm` and wider viewports.
 *   - 2026-12-28: Converted to controlled `open`/`onOpenChange` dialog triggered strictly
 *     from `CompareTray`, removed auto-minimizing effect and competing floating pill,
 *     migrated metric rendering to hydrated `CompareContext.dossierEntries` with loading
 *     skeletons, added "Open Full Compare" header action, and enforced semantic tokens.
 *   - 2026-11-29: removed fabricated fallbacks. Absent values render as
 *     "Not recorded" / "Suburb not recorded" / "Zoning not recorded" /
 *     "Property type not recorded" instead of invented data. No placeholder
 *     parcel is ever synthesised to fill a comparison column.
 *
 * AI AGENT NOTES:
 *   - Missing dossier fields must render as "Not recorded" (never invented defaults).
 *   - Do not duplicate scenario-scoring or export dialogs here; those live on `/app/compare`.
 * ============================================================
 */
import React from 'react';
import { useNavigate } from 'react-router';
import { X, Scale, MapPin, Building2, Tag, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { IconButton } from '@/components/ui/IconButton';
import { Skeleton } from '@/components/ui/Skeleton';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/Dialog';
import { useCompareState } from '@/contexts/CompareContext';
import { useDestructiveAction } from '@/contexts/DestructiveActionContext';
import { useListDeletionFocus } from '@/hooks/useListDeletionFocus';
import {
  normalizeParcelToDossierEntry,
  type ComparisonDossierEntry,
} from '@/services/comparisonDossierService';
import { formatZar } from '@/utils/formatters';

export interface PropertyComparisonModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function formatZoningDisplay(entry: ComparisonDossierEntry): string {
  if (entry.zoningCode && entry.zoningName && entry.zoningName !== entry.zoningCode) {
    return `${entry.zoningCode} — ${entry.zoningName}`;
  }
  return entry.zoningCode || entry.zoningName || 'Zoning not recorded';
}

function formatControlsSummary(entry: ComparisonDossierEntry): string | null {
  const rules = entry.dmsRules;
  if (!rules) return null;
  const parts: string[] = [];
  if (rules.maxFloorFactor !== null) parts.push(`FAR ${rules.maxFloorFactor}`);
  if (rules.maxCoveragePct !== null) parts.push(`Coverage ${rules.maxCoveragePct}%`);
  if (rules.maxHeightM !== null) parts.push(`Height ${rules.maxHeightM}m`);
  return parts.length > 0 ? parts.join(' • ') : null;
}

export const PropertyComparisonModal: React.FC<PropertyComparisonModalProps> = ({
  open,
  onOpenChange,
}) => {
  const {
    compareItems,
    dossierEntries,
    hydrationStatus,
    removeFromCompare,
    clearCompare,
    restoreCompareItems,
  } = useCompareState();
  const { deferDelete } = useDestructiveAction();
  const navigate = useNavigate();
  const closeButtonRef = React.useRef<HTMLButtonElement>(null);
  const clearedAllRef = React.useRef(false);
  const compareItemIds = React.useMemo(() => compareItems.map((item) => item.id), [compareItems]);
  const { registerItemRef, focusAfterDelete } = useListDeletionFocus({
    itemKeys: compareItemIds,
    fallbackRef: closeButtonRef,
    resolveFallback: () => document.getElementById('main-content'),
  });

  if (!open || compareItems.length === 0) return null;

  const handleOpenFullCompare = () => {
    onOpenChange(false);
    navigate('/app/compare');
  };

  const handleClearAll = () => {
    if (compareItems.length === 0) return;
    const snapshot = compareItems.map((item) => ({ ...item }));
    deferDelete({
      key: 'compare:clear-all',
      title: 'Compare list cleared',
      description: `Removed ${snapshot.length} comparison ${snapshot.length === 1 ? 'item' : 'items'}.`,
      undoAltText: 'Undo clearing comparison items',
      onOptimisticHide: () => {
        clearedAllRef.current = true;
        clearCompare();
        onOpenChange(false);
      },
      onFocusAfterHide: () => {
        const focusMain = () => {
          const fallback = document.getElementById('main-content');
          if (fallback?.isConnected) {
            fallback.focus({ preventScroll: true });
          }
        };
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(focusMain);
        } else {
          focusMain();
        }
      },
      onUndo: () => {
        restoreCompareItems(snapshot);
      },
      onCommit: () => {},
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="6xl"
        hideCloseButton
        onCloseAutoFocus={(event) => {
          if (clearedAllRef.current) {
            clearedAllRef.current = false;
            event.preventDefault();
            const fallback = document.getElementById('main-content');
            if (fallback?.isConnected) {
              fallback.focus({ preventScroll: true });
            }
          }
        }}
        className="bg-surface-50 border-surface-200 rounded-3xl shadow-elevation-3 flex flex-col max-h-[90vh] overflow-hidden p-0 gap-0"
      >
        {/* Header */}
        <div className="p-3 sm:p-5 border-b border-surface-200 flex flex-wrap items-center justify-between gap-3 bg-surface-50 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 bg-primary-tint-strong text-fg-primary-tint rounded-xl shrink-0">
              <Scale className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <DialogTitle className="font-bold text-surface-900 text-lg tracking-tight break-words">
                Property Parity Comparison
              </DialogTitle>
              <DialogDescription className="text-xs text-surface-500 break-words">
                Quick side-by-side preview of hydrated spatial attributes and municipal valuations
              </DialogDescription>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              type="button"
              size="sm"
              onClick={handleOpenFullCompare}
              className="text-xs min-h-[44px] px-3.5 flex items-center gap-1.5"
            >
              Open Full Compare
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleClearAll}
              className="text-xs min-h-[44px] px-3"
            >
              Clear All
            </Button>
            <IconButton
              ref={closeButtonRef}
              type="button"
              icon={X}
              label="Close comparison"
              onClick={() => onOpenChange(false)}
              className="hover:bg-surface-200/60 rounded-xl text-surface-500 hover:text-surface-900"
            />
          </div>
        </div>

        {/* Content Body */}
        <div
          data-testid="property-comparison-body"
          className="flex-1 overflow-y-auto sm:overflow-x-auto p-3 sm:p-6 bg-surface-100/50"
        >
          <div
            data-testid="property-comparison-cards"
            className="flex flex-col sm:flex-row gap-4 sm:gap-6 w-full sm:w-auto sm:h-full sm:min-w-max"
          >
            {compareItems.map((item, index) => {
              const entry = dossierEntries[item.id] ?? normalizeParcelToDossierEntry(item);
              const status = hydrationStatus[item.id] ?? entry.hydrationStatus;
              const isLoading = status === 'loading';
              const formattedValuation =
                entry.valuationZar === null
                  ? 'Not recorded'
                  : formatZar(entry.valuationZar, { fallback: 'Not recorded', spaceAfterSymbol: true });
              const formattedMonthlyRates =
                entry.monthlyRatesZar === null
                  ? 'Not recorded'
                  : `${formatZar(entry.monthlyRatesZar, { fallback: 'Not recorded', spaceAfterSymbol: true })} / mo`;
              const formattedArea =
                entry.extentM2 !== null
                  ? `${Math.round(entry.extentM2).toLocaleString('en-ZA')} m²`
                  : 'Not recorded';
              const controlsSummary = formatControlsSummary(entry);
              const locationSubtitle =
                entry.suburb ||
                entry.allotmentArea ||
                entry.address ||
                item.subtitle ||
                'Suburb not recorded';

              return (
                <div
                  key={`${item.id}-${index}`}
                  data-testid="property-comparison-card"
                  className="w-full max-w-full sm:w-[420px] md:w-[460px] shrink-0 bg-surface-50 rounded-2xl border border-surface-200 shadow-sm flex flex-col sm:h-full overflow-hidden relative"
                >
                  <div className="absolute top-4 right-4 z-10">
                    <IconButton
                      ref={registerItemRef(item.id)}
                      type="button"
                      size="compact"
                      icon={X}
                      label={`Remove ${entry.title || item.title} from comparison`}
                      onClick={() => {
                        focusAfterDelete(item.id);
                        removeFromCompare(item.id);
                      }}
                      className="bg-surface-50/80 hover:bg-state-error/15 hover:text-state-error text-fg-secondary rounded-lg shadow-sm backdrop-blur-sm border border-surface-200"
                    />
                  </div>

                  {/* Item Header */}
                  <div className="p-4 sm:p-6 border-b border-surface-200 bg-surface-50">
                    <div className="flex items-center gap-2 mb-2">
                      <span className="px-2.5 py-1 bg-primary-tint text-fg-primary-tint font-bold text-[10px] tracking-widest uppercase rounded-full border border-primary-tint">
                        Option {index + 1}
                      </span>
                      <span className="text-[10px] text-surface-500 font-medium uppercase">
                        {item.type.replace('-', ' ')}
                      </span>
                    </div>
                    <h3 className="text-xl font-bold text-surface-900 tracking-tight pr-10 break-words">
                      {entry.title || item.title}
                    </h3>
                    <p className="text-sm text-surface-500 flex items-center gap-1.5 mt-1 min-w-0">
                      <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate min-w-0">{locationSubtitle}</span>
                    </p>
                  </div>

                  {/* Item Attributes Body */}
                  <div className="flex-1 sm:overflow-y-auto p-4 sm:p-6 space-y-6">
                    {isLoading ? (
                      <div className="space-y-4" role="status" aria-label={`Loading comparison metrics for ${entry.title || item.title}`}>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <Skeleton className="h-20 w-full rounded-xl" />
                          <Skeleton className="h-20 w-full rounded-xl" />
                        </div>
                        <div className="space-y-2.5 pt-2">
                          <Skeleton className="h-4 w-40 rounded" />
                          <Skeleton className="h-6 w-full rounded" />
                          <Skeleton className="h-6 w-full rounded" />
                          <Skeleton className="h-6 w-full rounded" />
                          <Skeleton className="h-6 w-full rounded" />
                        </div>
                      </div>
                    ) : (
                      <>
                        {/* Key Metrics */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="min-w-0 p-4 bg-surface-100/60 rounded-xl border border-surface-200">
                            <div className="flex items-center gap-1.5 text-surface-500 mb-1">
                              <Tag className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span className="text-[10px] font-bold uppercase tracking-widest">
                                {entry.type === 'area' ? 'Median Valuation' : 'Rateable Value'}
                              </span>
                            </div>
                            <p className="font-mono text-lg font-bold text-surface-900 break-words">
                              {formattedValuation}
                            </p>
                          </div>
                          <div className="min-w-0 p-4 bg-surface-100/60 rounded-xl border border-surface-200">
                            <div className="flex items-center gap-1.5 text-surface-500 mb-1">
                              <Building2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span className="text-[10px] font-bold uppercase tracking-widest">
                                {entry.type === 'area' ? 'Rate per m²' : 'Zoning'}
                              </span>
                            </div>
                            <p className="text-sm font-semibold text-surface-900 truncate" title={entry.type === 'area' ? undefined : formatZoningDisplay(entry)}>
                              {entry.type === 'area'
                                ? entry.zarPerSqm != null
                                  ? `${formatZar(entry.zarPerSqm, { fallback: 'Not recorded', spaceAfterSymbol: true })} / m²`
                                  : 'Not recorded'
                                : formatZoningDisplay(entry)}
                            </p>
                          </div>
                        </div>

                        <div className="space-y-3">
                          <h4 className="text-xs font-bold uppercase tracking-widest text-surface-500 border-b border-surface-200 pb-2">
                            {entry.type === 'area' ? 'Suburb Roll Metrics' : 'Cadastral & Valuation Specifications'}
                          </h4>
                          <dl className="space-y-2 text-sm">
                            {entry.type === 'area' ? (
                              <>
                                <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-1 border-b border-surface-100">
                                  <dt className="text-surface-500 font-medium text-xs min-w-0 break-words">Rated Properties</dt>
                                  <dd className="font-mono font-bold text-surface-900 text-xs min-w-0 break-words">
                                    {entry.propertyCount != null
                                      ? entry.propertyCount.toLocaleString('en-ZA')
                                      : 'Not recorded'}
                                  </dd>
                                </div>
                                <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-1 border-b border-surface-100">
                                  <dt className="text-surface-500 font-medium text-xs min-w-0 break-words">Valuation Roll Change</dt>
                                  <dd className="font-mono font-semibold text-surface-900 text-xs min-w-0 break-words">
                                    {entry.valueChangePct != null
                                      ? `${entry.valueChangePct >= 0 ? '+' : ''}${entry.valueChangePct.toFixed(1)}%`
                                      : 'Not recorded'}
                                  </dd>
                                </div>
                              </>
                            ) : (
                              <>
                                <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-1 border-b border-surface-100">
                                  <dt className="text-surface-500 font-medium text-xs min-w-0 break-words">Total Area</dt>
                                  <dd className="font-bold text-surface-900 font-mono text-xs min-w-0 break-words">
                                    {formattedArea}
                                  </dd>
                                </div>
                                <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-1 border-b border-surface-100">
                                  <dt className="text-surface-500 font-medium text-xs min-w-0 break-words">Monthly Municipal Rates</dt>
                                  <dd className="font-mono font-semibold text-surface-900 text-xs min-w-0 break-words">
                                    {formattedMonthlyRates}
                                  </dd>
                                </div>
                                <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-1 border-b border-surface-100">
                                  <dt className="text-surface-500 font-medium text-xs min-w-0 break-words">Zoning Category</dt>
                                  <dd className="font-semibold text-surface-900 text-xs text-right min-w-0 break-words">
                                    {entry.zoningCategory || 'Not recorded'}
                                  </dd>
                                </div>
                                {controlsSummary && (
                                  <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-1 border-b border-surface-100">
                                    <dt className="text-surface-500 font-medium text-xs min-w-0 break-words">Development Controls</dt>
                                    <dd className="font-mono text-surface-900 text-xs text-right min-w-0 break-words">
                                      {controlsSummary}
                                    </dd>
                                  </div>
                                )}
                              </>
                            )}
                            <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-1 border-b border-surface-100">
                              <dt className="text-surface-500 font-medium text-xs min-w-0 break-words">Municipality</dt>
                              <dd className="font-semibold text-surface-900 text-xs text-right min-w-0 break-words">
                                {entry.municipality || 'Not recorded'}
                              </dd>
                            </div>
                            <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-1 border-b border-surface-100">
                              <dt className="text-surface-500 font-medium text-xs min-w-0 break-words">Centroid Longitude</dt>
                              <dd className="font-mono text-surface-900 text-xs min-w-0 break-words">
                                {entry.center ? entry.center.lng.toFixed(5) : 'Not recorded'}
                              </dd>
                            </div>
                            <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-1 border-b border-surface-100">
                              <dt className="text-surface-500 font-medium text-xs min-w-0 break-words">Centroid Latitude</dt>
                              <dd className="font-mono text-surface-900 text-xs min-w-0 break-words">
                                {entry.center ? entry.center.lat.toFixed(5) : 'Not recorded'}
                              </dd>
                            </div>
                          </dl>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              );
            })}

            {compareItems.length === 1 && (
              <div
                data-testid="property-comparison-add-card"
                className="w-full max-w-full sm:w-[420px] md:w-[460px] shrink-0 bg-surface-50/50 rounded-2xl border-2 border-dashed border-surface-200 flex flex-col items-center justify-center p-5 sm:p-8 text-center sm:h-full"
              >
                <div className="w-16 h-16 bg-surface-50 border border-surface-200 rounded-2xl shadow-sm flex items-center justify-center mb-4">
                  <Scale className="w-8 h-8 text-surface-400" aria-hidden="true" />
                </div>
                <h3 className="font-bold text-surface-900 mb-2">Add another property</h3>
                <p className="text-sm text-surface-500 max-w-[280px] mb-4">
                  Select &ldquo;Compare&rdquo; on another parcel to enable side-by-side comparative analysis.
                </p>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => onOpenChange(false)}
                  className="rounded-full px-4 min-h-[44px]"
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
