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
import { Table, TableHeader, TableBody, TableRow, TableCell, SortableTableHead } from '@/components/ui/Table';
import { OmniSearchPalette } from '@/components/search/OmniSearchPalette';
import { ProvenanceCard } from '@/components/ui/ProvenanceCard';
import type { SuburbListItem } from '@/types/suburb';
import type { SourceRecord } from '@/hooks/useSourceCatalog';

interface PlaceSuggestion {
  placeId: string;
  mainText: string;
  secondaryText: string;
}

interface SelectedPlace {
  displayName: string;
  formattedAddress: string;
}

/**
 * Local semantic autocomplete harness replacing the removed
 * `@/components/places/PlacesAutocompleteInput` module while preserving the
 * keyboard and native `<button>` inside `<li>` contract exercised by
 * `e2e-verification/a11y-keyboard-controls.spec.ts`.
 */
function PlacesAutocompleteFixture({
  placeholder,
  onSelect,
}: {
  placeholder: string;
  onSelect: (place: SelectedPlace) => void;
}) {
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);

  const handleChange = async (value: string) => {
    setQuery(value);
    if (!value.trim()) {
      setSuggestions([]);
      return;
    }
    try {
      const res = await fetch('/api/maps/autocomplete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: value }),
      });
      if (!res.ok) return;
      const data = await res.json();
      const items: PlaceSuggestion[] = (data.suggestions ?? [])
        .map((s: any) => ({
          placeId: s.placePrediction?.placeId ?? '',
          mainText: s.placePrediction?.structuredFormat?.mainText?.text ?? s.placePrediction?.text?.text ?? '',
          secondaryText: s.placePrediction?.structuredFormat?.secondaryText?.text ?? '',
        }))
        .filter((s: PlaceSuggestion) => Boolean(s.placeId));
      setSuggestions(items);
    } catch {
      setSuggestions([]);
    }
  };

  const handleSelect = async (suggestion: PlaceSuggestion) => {
    try {
      const res = await fetch(`/api/maps/places/${encodeURIComponent(suggestion.placeId)}`);
      if (!res.ok) return;
      const data = await res.json();
      onSelect({
        displayName: data.displayName?.text ?? suggestion.mainText,
        formattedAddress: data.formattedAddress ?? suggestion.mainText,
      });
      setSuggestions([]);
    } catch {
      // Ignore network errors in fixture harness
    }
  };

  return (
    <div className="space-y-2">
      <input
        type="text"
        aria-label={placeholder}
        placeholder={placeholder}
        value={query}
        onChange={(e) => {
          void handleChange(e.target.value);
        }}
        className="w-full rounded-lg border border-surface-300 bg-surface-50 px-3 py-2 text-sm text-surface-900"
      />
      {suggestions.length > 0 && (
        <ul className="divide-y divide-surface-200 rounded-lg border border-surface-200 bg-surface-50">
          {suggestions.map((item) => (
            <li key={item.placeId}>
              <button
                type="button"
                onClick={() => {
                  void handleSelect(item);
                }}
                className="w-full px-3 py-2 text-left text-sm text-surface-900 hover:bg-surface-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <span className="font-medium">{item.mainText}</span>
                {item.secondaryText && (
                  <span className="ml-2 text-xs text-surface-600">{item.secondaryText}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const MOCK_SUBURBS: SuburbListItem[] = [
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

const MOCK_SOURCE: SourceRecord = {
  id: 'cct-valuation-roll',
  sourceId: 'cct-valuation-roll',
  name: 'City of Cape Town Valuation Roll',
  category: 'cadastre',
  websiteUrl: 'https://odp-cctegis.opendata.arcgis.com/',
  licenseNote: 'Open Data License',
  coverage: 'Cape Town Metro',
  qualityBadge: 'General Valuation (GV2025)',
  isPublic: true,
  purposeDesc: 'Official municipal property valuation roll records.',
  verificationStatus: 'verified-integration',
};

function A11yFixtureApp() {
  const [sortBy, setSortBy] = useState<'medianValueZar' | 'zarPerSqm' | 'propertyCount'>('medianValueZar');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [dealSortBy, setDealSortBy] = useState<'suburb' | 'medianValueZar'>('medianValueZar');
  const [dealSortDir, setDealSortDir] = useState<'asc' | 'desc'>('desc');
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

  const handleDealSort = (col: typeof dealSortBy) => {
    if (dealSortBy === col) {
      setDealSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setDealSortBy(col);
      setDealSortDir('desc');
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
                  sortDirection={dealSortBy === 'suburb' ? (dealSortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                  onSort={() => handleDealSort('suburb')}
                >
                  Deal Project
                </SortableTableHead>
                <SortableTableHead
                  sortDirection={dealSortBy === 'medianValueZar' ? (dealSortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                  onSort={() => handleDealSort('medianValueZar')}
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
          <PlacesAutocompleteFixture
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
              setActiveLayers((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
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
