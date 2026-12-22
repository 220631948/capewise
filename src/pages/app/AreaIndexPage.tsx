/**
 * ============================================================
 * FILE: src/pages/app/AreaIndexPage.tsx
 * PURPOSE:
 *   Landing page for exploring Cape Town planning areas and precincts.
 *   Provides a search autocomplete entry point and a placeholder state until
 *   verified area datasets are connected.
 *
 * RESPONSIBILITIES:
 *   - Render the Areas & Precincts header with data status banner
 *   - Provide SearchAutocomplete for area lookup
 *   - Show an empty/placeholder state with links into the map workspace
 *
 * ARCHITECTURE ROLE:
 *   Route-level index page under /app/areas; minimal logic, primarily a
 *   navigation shell.
 *
 * KEY ELEMENTS:
 *   - AreaIndexPage component (named export)
 *   - SearchAutocomplete integration
 *
 * DEPENDENCIES:
 *   - @/components/SearchAutocomplete
 *   - @/components/ui (Button, DataStatusBanner)
 *   - lucide-react icons; react-router Link
 *
 * DATA FLOW:
 *   Input:
 *     Search selection events; navigation clicks
 *   Output:
 *     Rendered index page; navigation to map/area detail routes
 *
 * CHANGE NOTES:
 *   - Area datasets intentionally not yet wired (placeholder state)
 *   - TRACK R10: explicit DEMO banner with justification + live map CTA (copy-only)
 *
 * AI AGENT NOTES:
 *   - SearchAutocomplete onSelect currently only logs the selected hit
 * ============================================================
 */
import React from 'react';
import { Link } from 'react-router';
import { Map as MapIcon, Filter } from 'lucide-react';
import { Button } from '@/components/ui';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';
import { useRouteMeta } from '@/hooks/useRouteMeta';


export const AreaIndexPage = () => {
  useRouteMeta({ title: 'Areas & Precincts — CapeWise GIS' });
  return (
    <div className="flex flex-col h-full bg-surface-50 dark:bg-surface-900">
      <header className="bg-surface-50 dark:bg-surface-900 border-b border-surface-200 dark:border-surface-700 shrink-0">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold text-surface-900 dark:text-surface-50 tracking-tight flex items-center gap-2">
                <MapIcon className="w-6 h-6 text-primary-600" />
                Areas & Precincts
                <span className="rounded border border-state-warning-border bg-state-warning-bg px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-state-warning">DEMO</span>
              </h1>
              <p className="text-surface-500 mt-1 text-sm">
                Explore local planning areas, suburbs, and strategic zones.
              </p>
            </div>
          </div>
        </div>
      </header>

      <div role="region" aria-label="Area Index Content" className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
        <div className="max-w-7xl mx-auto space-y-6">
          {/* TRACK R10 copy-only: placeholder shell — no verified area dataset is wired yet; map workspace is the live path. */}
          <DataStatusBanner
            variant="warning"
            title="DEMO — area datasets not yet connected"
            status="Placeholder shell: verified precinct/suburb datasets are pending integration, so this index shows no live areas. Use the map workspace (live parcels, zoning, buffers) until area sources land."
          />

           <div className="bg-surface-50 dark:bg-surface-900 p-4 border border-surface-200 dark:border-surface-700 rounded-lg shadow-sm flex items-center gap-4">
             <div className="relative flex-1">
               <div className="text-sm text-surface-500 py-2">Use Omni-Search (Cmd+K) to find areas</div>
             </div>
             <Button variant="outline" disabled>
               <Filter className="w-4 h-4 mr-2" /> Filters
             </Button>
          </div>

          <div className="border-2 border-dashed border-surface-300 dark:border-surface-600 rounded-xl p-12 flex flex-col items-center justify-center text-center bg-surface-50 dark:bg-surface-900 min-h-[400px]">
            <MapIcon className="w-16 h-16 text-surface-300 mb-6" />
            <h2 className="text-xl font-semibold text-surface-900 dark:text-surface-50 mb-2">No area datasets connected yet.</h2>
            <p className="text-surface-500 max-w-md">
               Area intelligence will appear here once verified sources are connected. Use the map to explore regions currently.
            </p>
            <div className="mt-6 flex items-center gap-4">
              <Button asChild>
                <Link to="/app/map">Go to Map Workspace</Link>
              </Button>
              {/* Dummy link to demonstrate the area detail route */}
              <Button asChild variant="outline">
                <Link to="/app/areas/cbd-precinct">Preview Area Detail Shell</Link>
              </Button>
            </div>
          </div>

        </div>
      </div>
    </div>
  );
};
