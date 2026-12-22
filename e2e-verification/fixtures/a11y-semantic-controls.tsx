/**
 * ============================================================
 * FILE: e2e-verification/fixtures/a11y-semantic-controls.tsx
 * PURPOSE:
 *   Development-only harness mounting real refactored semantic controls
 *   (SuburbTable, SortableTableHead, PlacesAutocompleteInput,
 *   OmniSearchPalette, ProvenanceCard) for keyboard-only and axe-core
 *   Playwright regression tests.
 *
 * RESPONSIBILITIES:
 *   - Render interactive instances of refactored components without
 *     requiring live Firebase authentication or backend writes.
 *   - Expose deterministic state feedback for keyboard activation assertions.
 * ============================================================
 */

import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Link } from 'react-router';
import '@/index.css';
import { AuthProvider } from '@/contexts/AuthContext';
import { ConnectionHealthProvider } from '@/contexts/ConnectionHealthContext';
import { SuburbTable } from '@/components/suburb/SuburbTable';
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableCell,
  SortableTableHead,
} from '@/components/ui/Table';
import { PlacesAutocompleteInput } from '@/components/places/PlacesAutocompleteInput';
import { OmniSearchPalette } from '@/components/search/OmniSearchPalette';
import { ProvenanceCard } from '@/components/ui/ProvenanceCard';
import type { SuburbStat } from '@/services/SuburbValuationService';
import type { DataSourceMeta } from '@/data/sourcesRegistry';

const MOCK_SUBURBS: SuburbStat[] = [
  {
    suburb: 'Camps Bay',
    medianValueZar: 15000000,
    zarPerSqm: 30000,
    propertyCount: 50,
    valueChangePct: 12.5,
    provenanceBadge: 'CCT Open Data Portal — GV2025',
  },
  {
    suburb: 'Green Point',
    medianValueZar: 8000000,
    zarPerSqm: 25000,
    propertyCount: 30,
    valueChangePct: 8.2,
    provenanceBadge: 'CCT Open Data Portal — GV2025',
  },
  {
    suburb: 'Sea Point',
    medianValueZar: 12000000,
    zarPerSqm: 28000,
    propertyCount: 40,
    valueChangePct: 10.1,
    provenanceBadge: 'CCT Open Data Portal — GV2025',
  },
];

const MOCK_SOURCE: DataSourceMeta = {
  id: 'cct-valuation-roll',
  name: 'City of Cape Town Valuation Roll',
  category: 'cadastral',
  organization: 'City of Cape Town',
  updateFrequency: 'General Valuation (GV2025)',
  coverage: 'Cape Town Metro',
  license: 'Open Data License',
  status: 'live',
  description: 'Official municipal property valuation roll records.',
  url: 'https://odp-cctegis.opendata.arcgis.com/',
  lastUpdated: '2026-01-01',
};

function A11yFixtureApp() {
  const [sortBy, setSortBy] = useState<
    'suburb' | 'medianValueZar' | 'zarPerSqm' | 'propertyCount' | 'valueChangePct'
  >('medianValueZar');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDeal, setSelectedDeal] = useState<string>('none');
  const [selectedPlace, setSelectedPlace] = useState<string>('none');
  const [activeLayers, setActiveLayers] = useState<string[]>([]);

  const handleSort = (col: typeof sortBy) => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir('desc');
    }
  };

  return (
    <ConnectionHealthProvider>
      <AuthProvider>
        <MemoryRouter>
          <main className="min-h-screen bg-surface-50 text-surface-900 p-8 space-y-10 max-w-5xl mx-auto">
            <header>
              <h1 className="text-2xl font-bold text-surface-900">
                Semantic HTML Controls — Keyboard &amp; Accessibility Verification
              </h1>
            </header>

            <section aria-labelledby="suburb-section-heading" className="space-y-3">
              <h2 id="suburb-section-heading" className="text-lg font-semibold">
                1. SuburbTable (SortableTableHead)
              </h2>
              <SuburbTable
                suburbs={MOCK_SUBURBS}
                isLoading={false}
                error={null}
                sortBy={sortBy}
                sortDir={sortDir}
                onSort={handleSort}
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
              />
              <output data-testid="suburb-sort-state" className="block text-xs text-surface-600">
                {sortBy}:{sortDir}
              </output>
            </section>

            <section aria-labelledby="deals-section-heading" className="space-y-3">
              <h2 id="deals-section-heading" className="text-lg font-semibold">
                2. Deals-style Table (SortableTableHead + Row Action Button)
              </h2>
              <Table>
                <TableHeader>
                  <TableRow>
                    <SortableTableHead
                      sortDirection={
                        sortBy === 'suburb'
                          ? sortDir === 'asc'
                            ? 'ascending'
                            : 'descending'
                          : 'none'
                      }
                      onSort={() => handleSort('suburb')}
                    >
                      Deal Project
                    </SortableTableHead>
                    <SortableTableHead
                      sortDirection={
                        sortBy === 'medianValueZar'
                          ? sortDir === 'asc'
                            ? 'ascending'
                            : 'descending'
                          : 'none'
                      }
                      onSort={() => handleSort('medianValueZar')}
                    >
                      Offer Value
                    </SortableTableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <TableRow>
                    <TableCell>
                      <button
                        type="button"
                        onClick={() => setSelectedDeal('Erf 1042 Constantia')}
                        className="text-left font-semibold text-surface-900 hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded"
                      >
                        Erf 1042 Constantia
                      </button>
                    </TableCell>
                    <TableCell>R 14,500,000</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
              <output data-testid="deal-selected-state" className="block text-xs text-surface-600">
                {selectedDeal}
              </output>
            </section>

            <section aria-labelledby="places-section-heading" className="space-y-3">
              <h2 id="places-section-heading" className="text-lg font-semibold">
                3. PlacesAutocompleteInput
              </h2>
              <PlacesAutocompleteInput
                placeholder="Search Cape Town address..."
                onSelect={(place) => setSelectedPlace(place.formattedAddress || place.displayName)}
              />
              <output data-testid="place-selected-state" className="block text-xs text-surface-600">
                {selectedPlace}
              </output>
            </section>

            <section aria-labelledby="palette-section-heading" className="space-y-3">
              <h2 id="palette-section-heading" className="text-lg font-semibold">
                4. OmniSearchPalette
              </h2>
              <OmniSearchPalette
                activeLayers={activeLayers}
                onToggleLayer={(id) =>
                  setActiveLayers((prev) =>
                    prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
                  )
                }
              />
              <output data-testid="palette-layers-state" className="block text-xs text-surface-600">
                {activeLayers.join(',') || 'none'}
              </output>
            </section>

            <section aria-labelledby="provenance-section-heading" className="space-y-3">
              <h2 id="provenance-section-heading" className="text-lg font-semibold">
                5. ProvenanceCard &amp; Compare Add-Item Link
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <ProvenanceCard source={MOCK_SOURCE} detailTo="/sources/cct-valuation-roll" />
                <Link
                  to="/app/map"
                  className="flex items-center justify-center rounded-xl border border-dashed border-surface-300 bg-surface-50 p-6 text-sm font-medium text-surface-700 hover:border-primary-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                >
                  Add Item to Compare
                </Link>
              </div>
            </section>
          </main>
        </MemoryRouter>
      </AuthProvider>
    </ConnectionHealthProvider>
  );
}

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(<A11yFixtureApp />);
}
