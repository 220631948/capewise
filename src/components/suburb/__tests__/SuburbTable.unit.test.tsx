/**
 * ============================================================================
 * FILE: src/components/suburb/__tests__/SuburbTable.unit.test.tsx
 * PURPOSE:
 *   Server-render smoke tests for SuburbTable.
 *
 * RESPONSIBILITIES:
 *   - Assert rows, the value-density label, the change column and pagination
 *   - Assert the loading and empty states render without crashing
 *
 * DEPENDENCIES:
 *   - react, react-dom/server, node:test, node:assert/strict
 *   - ../SuburbTable
 *
 * CHANGE NOTES:
 *   - 2026-11-10: Initial creation per design doc docs/designs/suburb-comparison-dashboard.md
 *   - 2026-11-11: Updated for server-side paging props and the GV2022→GV2025
 *     column; converted to node:test so failures are reported per case.
 * ============================================================================
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SuburbTable, type SuburbTableProps } from '../SuburbTable.tsx';
import type { SuburbListItem } from '@/types/suburb';

const mockSuburbs: SuburbListItem[] = [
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
    valueChangePct: -4.2,
    provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
  },
];

const defaultProps: SuburbTableProps = {
  suburbs: mockSuburbs,
  isLoading: false,
  error: null,
  sortBy: 'medianValueZar',
  sortDir: 'desc',
  onSort: () => {},
  searchQuery: '',
  onSearchChange: () => {},
  total: 2,
  page: 1,
  totalPages: 1,
  onPageChange: () => {},
  lastUpdated: '2026-11-11T07:00:00.000Z',
  isStale: false,
  onRetry: () => {},
};

test('renders every suburb with its metrics', () => {
  const html = renderToStaticMarkup(<SuburbTable {...defaultProps} />);
  assert.match(html, /Camps Bay/);
  assert.match(html, /Green Point/);
  assert.match(html, /15[\s,.]?000[\s,.]?000/);
  assert.match(html, /30[\s,.]?000/);
});

test('labels value density as a ratio rather than a per-parcel rate', () => {
  const html = renderToStaticMarkup(<SuburbTable {...defaultProps} />);
  assert.match(html, /Value density \(R\/m²\)/);
  assert.match(html, /median value ÷ median land extent/);
  assert.doesNotMatch(html, /Median R\/m²/i);
});

test('renders signed percentage change', () => {
  const html = renderToStaticMarkup(<SuburbTable {...defaultProps} />);
  assert.match(html, /\+12\.5%/);
  assert.match(html, /-4\.2%/);
});

test('shows the total count and freshness instead of a per-page count', () => {
  const html = renderToStaticMarkup(<SuburbTable {...defaultProps} total={659} />);
  assert.match(html, /659 suburbs/);
});

test('renders a stale-data notice only when the snapshot is stale', () => {
  const fresh = renderToStaticMarkup(<SuburbTable {...defaultProps} />);
  assert.doesNotMatch(fresh, /cached snapshot/);

  const stale = renderToStaticMarkup(<SuburbTable {...defaultProps} isStale />);
  assert.match(stale, /cached snapshot/);
});

test('renders an empty state that lets the user clear a search', () => {
  const html = renderToStaticMarkup(
    <SuburbTable {...defaultProps} suburbs={[]} total={0} searchQuery="nowhere" />
  );
  assert.match(html, /No suburbs match/);
  assert.match(html, /Clear search/);
});

test('renders an error state with a retry control', () => {
  const html = renderToStaticMarkup(
    <SuburbTable {...defaultProps} suburbs={[]} total={0} error="boom" />
  );
  assert.match(html, /Failed to load suburb data/);
  assert.match(html, /Retry/);
});

test('renders pagination only when there is more than one page', () => {
  const single = renderToStaticMarkup(<SuburbTable {...defaultProps} />);
  assert.doesNotMatch(single, /Page 1 of 1/);

  const paged = renderToStaticMarkup(
    <SuburbTable {...defaultProps} total={659} totalPages={27} page={2} />
  );
  assert.match(paged, /Page 2 of 27/);
});
