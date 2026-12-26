/**
 * ============================================================================
 * FILE: src/components/suburb/__tests__/SuburbTable.unit.test.tsx
 * PURPOSE:
 *   Smoke tests for SuburbTable component using React's server renderer.
 *   Verifies the component renders without crashing and displays suburb data.
 *
 * RESPONSIBILITIES:
 *   - Test SuburbTable renders without crashing
 *   - Test suburb rows display correct data
 *
 * DEPENDENCIES:
 *   - react
 *   - react-dom/server
 *   - @/components/suburb/SuburbTable
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial creation per design doc docs/designs/suburb-comparison-dashboard.md
 * ============================================================================
 */

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SuburbTable } from '../SuburbTable';

const mockSuburbs = [
  {
    suburb: 'Camps Bay',
    medianValueZar: 15000000,
    zarPerSqm: 30000,
    propertyCount: 50,
    valueChangePct: 12.5,
    provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
  },
  {
    suburb: 'Green Point',
    medianValueZar: 8000000,
    zarPerSqm: 25000,
    propertyCount: 30,
    valueChangePct: 8.2,
    provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
  },
  {
    suburb: 'Sea Point',
    medianValueZar: 12000000,
    zarPerSqm: 28000,
    propertyCount: 40,
    valueChangePct: 10.1,
    provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
  },
];

const defaultProps = {
  suburbs: mockSuburbs,
  isLoading: false,
  error: null,
  sortBy: 'medianValueZar' as const,
  sortDir: 'desc' as const,
  onSort: () => {},
  searchQuery: '',
  onSearchChange: () => {},
};

// Verify SuburbTable renders without crashing and displays suburb data
const html = renderToStaticMarkup(<SuburbTable {...defaultProps} />);
if (!html.includes('Camps Bay')) throw new Error('Camps Bay not rendered');
if (!html.includes('Green Point')) throw new Error('Green Point not rendered');
if (!html.includes('Sea Point')) throw new Error('Sea Point not rendered');
if (!html.includes('50')) throw new Error('Property count 50 not rendered');
if (!html.includes('30')) throw new Error('Property count 30 not rendered');
if (!html.includes('40')) throw new Error('Property count 40 not rendered');

// Verify semantic sortable headers (WCAG 2.2 SC 2.1.1 & 4.1.2)
if (!html.includes('aria-sort="descending"')) {
  throw new Error('Active sorted header must expose aria-sort="descending"');
}
if (!html.includes('aria-sort="none"')) {
  throw new Error('Inactive sortable headers must expose aria-sort="none"');
}
if (!html.includes('<th scope="col"')) {
  throw new Error('Sortable headers must render <th scope="col">');
}
if (!html.includes('<button type="button"')) {
  throw new Error('Sortable headers must contain native <button type="button"> triggers');
}

// Verify accessible table caption and scoped headers (WCAG 2.2 SC 1.3.1)
if (!html.includes('<caption class="sr-only">Cape Town suburb valuation benchmarks</caption>')) {
  throw new Error('Main suburb table must render an accessible sr-only caption');
}
const mainThTags = html.match(/<th\b[^>]*>/g) ?? [];
if (mainThTags.length === 0 || mainThTags.some((tag) => !tag.includes('scope="col"'))) {
  throw new Error('Every <th> in the main suburb table must include scope="col"');
}

// Verify loading skeleton table renders accessible caption and scoped headers
const loadingHtml = renderToStaticMarkup(<SuburbTable {...defaultProps} isLoading={true} />);
if (!loadingHtml.includes('<caption class="sr-only">Loading Cape Town suburb valuation benchmarks</caption>')) {
  throw new Error('Loading skeleton table must render an accessible sr-only caption');
}
const loadingThTags = loadingHtml.match(/<th\b[^>]*>/g) ?? [];
if (loadingThTags.length !== 5 || loadingThTags.some((tag) => !tag.includes('scope="col"'))) {
  throw new Error(`Expected 5 loading skeleton <th> headers with scope="col", found ${loadingThTags.length}`);
}

// Verify profile links and per-row map actions
if (!html.includes('/app/areas/camps-bay')) {
  throw new Error('Camps Bay row must link to /app/areas/camps-bay');
}
if (!html.includes('/app/areas/green-point')) {
  throw new Error('Green Point row must link to /app/areas/green-point');
}
if (!html.includes('/app/areas/sea-point')) {
  throw new Error('Sea Point row must link to /app/areas/sea-point');
}
if (!html.includes('/app/map?allotmentArea=Camps%20Bay')) {
  throw new Error('Camps Bay row must include /app/map?allotmentArea=Camps%20Bay map action');
}
if (!html.includes('View on map')) {
  throw new Error('SuburbRow must render visible View on map action label');
}

export { defaultProps };
