/**
 * ============================================================================
 * FILE: src/pages/app/AcquisitionIntelligencePage.tsx
 * PURPOSE:
 *   Dedicated Acquisition Intelligence screening portal (/app/acquisition-intelligence).
 *   Enables property developers, investors, and acquisition analysts to screen
 *   candidate parcels across Cape Town using multi-criteria deterministic filters,
 *   explainable 100-point scoring, dual table/card views, deep links to /app/map,
 *   and 1-click deals pipeline integration.
 *
 * RESPONSIBILITIES:
 *   - Render responsive page shell with page header, deal telemetry, and breadcrumb
 *   - Host AcquisitionIntelligencePanel with useDeals() integration
 *   - Show toast feedback upon successful deal creation
 *   - Provide 1-click navigation to /app/map with query parameters
 *
 * ARCHITECTURE ROLE:
 *   Protected application route mounted under /app in src/App.tsx with RequireAuth.
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useNavigate)
 *   - @/components/acquisition/AcquisitionIntelligencePanel
 *   - @/hooks/useDeals
 *   - @/components/ui/useToast
 *   - lucide-react icons
 *
 * CHANGE NOTES:
 *   - 2026-11-09: Created for CapeWise Property Intelligence Expansion (Slice 3).
 * ============================================================================
 */

import React, { useCallback } from 'react';
import { Link } from 'react-router';
import { Target, Map, ChevronRight, Building2 } from 'lucide-react';
import {
  AcquisitionIntelligencePanel,
  type ScoredParcel,
} from '@/components/acquisition/AcquisitionIntelligencePanel';
import { useDeals } from '@/hooks/useDeals';
import { useToast } from '@/components/ui/useToast';
import { useRouteMeta } from '@/hooks/useRouteMeta';

export const AcquisitionIntelligencePage: React.FC = () => {
  useRouteMeta({
    title: 'Acquisition Intelligence — CapeWise',
    description:
      'Deterministic screening, explainable composite scoring, and deals pipeline workflow for Cape Town land parcels.',
  });

  const { createDeal, deals } = useDeals();
  const { toast } = useToast();

  const handleCreateDeal = useCallback(
    async (parcel: ScoredParcel) => {
      try {
        await createDeal({
          title: `Acquisition: ERF ${parcel.erfNumber} (${parcel.suburb})`,
          erfNumber: parcel.erfNumber,
          propertyAddress: parcel.address,
          suburb: parcel.suburb,
          zoning: parcel.zoning,
          askingPriceZar: parcel.valuationZar ?? undefined,
          valuationZar: parcel.valuationZar ?? undefined,
          extentM2: parcel.extentM2 ?? undefined,
          stage: 'lead',
          notes: `Added from Acquisition Intelligence Screening.\nScore: ${parcel.score}/100\nConfidence: ${parcel.confidence}\nAssumptions: ${parcel.assumptions.join('; ')}`,
        });

        toast({
          title: 'Added to Deals Pipeline',
          description: `ERF ${parcel.erfNumber} in ${parcel.suburb} saved as a new deal lead.`,
        });
      } catch (err) {
        console.error('Failed to create deal from acquisition intelligence:', err);
        toast({
          title: 'Error Creating Deal',
          description: 'Could not save parcel to deals pipeline. Please try again.',
          variant: 'destructive',
        });
      }
    },
    [createDeal, toast]
  );

  return (
    <div className="min-h-screen bg-surface-50 dark:bg-surface-950 text-surface-900 dark:text-surface-100 py-6 px-4 sm:px-6 lg:px-8">
      {/* Breadcrumb Navigation */}
      <nav
        aria-label="Breadcrumb"
        className="max-w-7xl mx-auto mb-4 flex items-center gap-2 text-xs font-mono text-surface-500 uppercase tracking-wider"
      >
        <Link
          to="/app"
          className="hover:text-primary-600 dark:hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          App
        </Link>
        <ChevronRight className="h-3 w-3 text-surface-400" aria-hidden="true" />
        <span className="text-surface-800 dark:text-surface-200 font-bold">
          Acquisition Intelligence
        </span>
      </nav>

      {/* Main Container */}
      <main id="main-content" tabIndex={-1} className="max-w-7xl mx-auto space-y-6">
        {/* Page Header */}
        <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-surface-200 dark:border-surface-800">
          <div>
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-primary-500/10 border border-primary-500/20 text-primary-700 dark:text-primary-300 text-xs font-bold uppercase tracking-wider mb-2">
              <Target className="h-3.5 w-3.5" aria-hidden="true" />
              Land Screening Engine
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-surface-900 dark:text-surface-50">
              Acquisition Intelligence
            </h1>
            <p className="mt-1 text-sm text-surface-600 dark:text-surface-400 max-w-2xl">
              Screen Cape Town land parcels using multi-criteria deterministic filters, explainable
              100-point composite scoring, and 1-click deals pipeline integration.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <Link
              to="/app/deals"
              className="min-h-[44px] px-4 py-2 rounded-lg border border-surface-200 dark:border-surface-700 bg-surface-100 hover:bg-surface-200 dark:bg-surface-800 dark:hover:bg-surface-700 text-surface-800 dark:text-surface-200 text-xs font-bold inline-flex items-center gap-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <Building2
                className="h-4 w-4 text-primary-600 dark:text-primary-400"
                aria-hidden="true"
              />
              <span>Deals Pipeline ({deals.length})</span>
            </Link>

            <Link
              to="/app/map"
              className="min-h-[44px] px-4 py-2 rounded-lg bg-primary-600 hover:bg-primary-500 text-white text-xs font-bold inline-flex items-center gap-2 shadow-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <Map className="h-4 w-4" aria-hidden="true" />
              <span>Open Map</span>
            </Link>
          </div>
        </header>

        {/* Screening Panel */}
        <AcquisitionIntelligencePanel onCreateDeal={handleCreateDeal} className="bg-transparent" />
      </main>
    </div>
  );
};
