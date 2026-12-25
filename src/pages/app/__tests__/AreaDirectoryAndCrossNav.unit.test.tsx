/**
 * ============================================================
 * FILE: src/pages/app/__tests__/AreaDirectoryAndCrossNav.unit.test.tsx
 * PURPOSE:
 *   Unit and contract tests verifying the live Area Directory (/app/areas),
 *   shared suburb slug helpers, SuburbRow area profile links, OmniSearchPalette
 *   area routing, AreaDetailPage linked Firestore projects, and routeManifest
 *   sidebar labels.
 *
 * RESPONSIBILITIES:
 *   - Verify toAreaSlug, normalizeAreaSlug, matchSuburbForAreaId, buildAreaDetailPath, buildAreaMapPath
 *   - Verify getLinkedAreaProjects filters and joins area bookmarks with saved projects
 *   - Verify SuburbRow renders links to /app/areas/:slug inside and outside Router context
 *   - Verify routeManifest clarifies /app/areas (Area Directory) vs /app/suburbs (Suburb Valuation Table)
 *   - Verify zero DEMO shell artifacts remain in AreaIndexPage
 *
 * ARCHITECTURE ROLE:
 *   Regression suite protecting the live neighborhood directory and cross-navigation workflow.
 *
 * KEY ELEMENTS:
 *   - areaSlug unit tests
 *   - getLinkedAreaProjects unit tests
 *   - SuburbRow SSR rendering test with MemoryRouter
 *   - Static contract assertions across AreaIndexPage, SuburbIndexPage, AreaDetailPage, OmniSearchPalette
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - react, react-dom/server, react-router (MemoryRouter)
 *   - @/utils/areaSlug, @/pages/app/AreaDetailPage, @/components/suburb/SuburbTable, @/config/routeManifest
 *
 * DATA FLOW:
 *   Input: synthetic suburb records, bookmark/project fixtures, component props, source files
 *   Output: TAP test assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Initial creation alongside live Area Directory and cross-navigation work.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import {
  toAreaSlug,
  normalizeAreaSlug,
  matchSuburbForAreaId,
  buildAreaDetailPath,
  buildAreaMapPath,
} from '@/utils/areaSlug';
import { getLinkedAreaProjects } from '@/pages/app/AreaDetailPage';
import { SuburbTable } from '@/components/suburb/SuburbTable';
import { APP_ROUTE_MANIFEST_BY_PATH } from '@/config/routeManifest';
import type { SuburbListItem } from '@/types/suburb';
import type { Bookmark } from '@/hooks/useBookmarks';
import type { SavedProject } from '@/hooks/useProjects';

const ROOT = process.cwd();

test('areaSlug: generates clean slugs and matches hyphenated and multi-word suburbs', () => {
  assert.equal(toAreaSlug('SEA POINT'), 'sea-point');
  assert.equal(toAreaSlug('Camps Bay'), 'camps-bay');
  assert.equal(toAreaSlug('BO-KAAP'), 'bo-kaap');
  assert.equal(toAreaSlug(''), '');

  assert.equal(normalizeAreaSlug('sea-point'), 'sea point');
  assert.equal(normalizeAreaSlug('Sea%20Point'), 'Sea Point');
  assert.equal(normalizeAreaSlug('bo-kaap'), 'bo kaap');

  assert.equal(buildAreaDetailPath('SEA POINT'), '/app/areas/sea-point');
  assert.equal(buildAreaDetailPath(''), '/app/areas');
  assert.equal(buildAreaMapPath('SEA POINT'), '/app/map?allotmentArea=SEA%20POINT');
  assert.equal(buildAreaMapPath(''), '/app/map');

  const suburbs: SuburbListItem[] = [
    {
      suburb: 'SEA POINT',
      medianValueZar: 6200000,
      zarPerSqm: 42000,
      propertyCount: 3420,
      valueChangePct: 14.2,
      provenanceBadge: 'GV2025',
    },
    {
      suburb: 'BO-KAAP',
      medianValueZar: 4100000,
      zarPerSqm: 35000,
      propertyCount: 680,
      valueChangePct: 9.8,
      provenanceBadge: 'GV2025',
    },
  ];

  assert.equal(matchSuburbForAreaId('sea-point', suburbs)?.suburb, 'SEA POINT');
  assert.equal(matchSuburbForAreaId('bo-kaap', suburbs)?.suburb, 'BO-KAAP');
  assert.equal(matchSuburbForAreaId('nonexistent', suburbs), null);
});

test('getLinkedAreaProjects: matches type==="area" bookmarks by featureRef.id and joins SavedProject metadata', () => {
  const bookmarks: Bookmark[] = [
    {
      id: 'bm-1',
      ownerUid: 'u1',
      label: 'SEA POINT',
      type: 'area',
      projectId: 'proj-1',
      featureRef: { id: 'sea-point', label: 'SEA POINT' },
      sourceRefs: [],
      notes: 'High-density coastal infill study',
      createdAt: null,
      updatedAt: null,
    },
    {
      id: 'bm-2',
      ownerUid: 'u1',
      label: 'Sea Point (encoded)',
      type: 'area',
      projectId: 'proj-2',
      featureRef: { id: 'Sea%20Point', label: 'Sea Point' },
      sourceRefs: [],
      notes: 'Secondary feasibility check',
      createdAt: null,
      updatedAt: null,
    },
    {
      id: 'bm-other-type',
      ownerUid: 'u1',
      label: 'Erf 101',
      type: 'feature',
      projectId: 'proj-1',
      featureRef: { id: 'sea-point' },
      sourceRefs: [],
      createdAt: null,
      updatedAt: null,
    },
    {
      id: 'bm-other-area',
      ownerUid: 'u1',
      label: 'Camps Bay',
      type: 'area',
      projectId: 'proj-1',
      featureRef: { id: 'camps-bay' },
      sourceRefs: [],
      createdAt: null,
      updatedAt: null,
    },
    {
      id: 'bm-no-project',
      ownerUid: 'u1',
      label: 'SEA POINT',
      type: 'area',
      projectId: null,
      featureRef: { id: 'sea-point' },
      sourceRefs: [],
      createdAt: null,
      updatedAt: null,
    },
  ];

  const projects: SavedProject[] = [
    {
      id: 'proj-1',
      ownerUid: 'u1',
      title: 'Atlantic Seaboard Portfolio',
      description: 'Multi-site acquisition pipeline',
      privacy: 'private',
      status: 'active',
      tags: [],
      linkedSavedMapIds: [],
      bookmarkIds: [],
      sourceRefs: [],
      createdAt: null,
      updatedAt: null,
    },
  ];

  const linked = getLinkedAreaProjects('sea-point', bookmarks, projects);
  assert.equal(linked.length, 2);
  assert.equal(linked[0].projectId, 'proj-1');
  assert.equal(linked[0].project?.title, 'Atlantic Seaboard Portfolio');
  assert.equal(linked[0].bookmark.notes, 'High-density coastal infill study');

  // Second linked project not yet in projects array still renders gracefully
  assert.equal(linked[1].projectId, 'proj-2');
  assert.equal(linked[1].project, null);
  assert.equal(linked[1].bookmark.notes, 'Secondary feasibility check');

  assert.equal(getLinkedAreaProjects(undefined, bookmarks, projects).length, 0);
});

test('SuburbTable/SuburbRow renders semantic links to /app/areas/:slug', () => {
  const sampleSuburbs: SuburbListItem[] = [
    {
      suburb: 'Camps Bay',
      medianValueZar: 15000000,
      zarPerSqm: 30000,
      propertyCount: 50,
      valueChangePct: 12.5,
      provenanceBadge: 'GV2025',
    },
  ];

  const html = renderToStaticMarkup(
    <MemoryRouter>
      <SuburbTable
        suburbs={sampleSuburbs}
        isLoading={false}
        error={null}
        sortBy="medianValueZar"
        sortDir="desc"
        onSort={() => {}}
        searchQuery=""
        onSearchChange={() => {}}
      />
    </MemoryRouter>,
  );

  assert.ok(
    html.includes('href="/app/areas/camps-bay"'),
    'Expected SuburbRow to link suburb name to /app/areas/camps-bay',
  );
  assert.ok(html.includes('min-h-[44px]'), 'Expected WCAG 2.2 AA 44px touch target on suburb link');
});

test('routeManifest clarifies Area Directory vs Suburb Valuation Table', () => {
  const areasEntry = APP_ROUTE_MANIFEST_BY_PATH['areas'];
  const suburbsEntry = APP_ROUTE_MANIFEST_BY_PATH['suburbs'];

  assert.ok(areasEntry, 'Expected /app/areas entry in manifest');
  assert.ok(suburbsEntry, 'Expected /app/suburbs entry in manifest');
  assert.equal(areasEntry.label, 'Area Directory');
  assert.equal(suburbsEntry.label, 'Suburb Valuation Table');
  assert.notEqual(areasEntry.description, suburbsEntry.description);
});

test('AreaIndexPage, SuburbIndexPage, AreaDetailPage, and OmniSearchPalette live contracts', () => {
  const areaIndexSrc = fs.readFileSync(path.join(ROOT, 'src/pages/app/AreaIndexPage.tsx'), 'utf8');
  const suburbIndexSrc = fs.readFileSync(path.join(ROOT, 'src/pages/app/SuburbIndexPage.tsx'), 'utf8');
  const areaDetailSrc = fs.readFileSync(path.join(ROOT, 'src/pages/app/AreaDetailPage.tsx'), 'utf8');
  const omniSrc = fs.readFileSync(path.join(ROOT, 'src/components/search/OmniSearchPalette.tsx'), 'utf8');

  // Zero DEMO placeholders or disabled Filters button in AreaIndexPage
  const areaIndexBody = areaIndexSrc.slice(areaIndexSrc.indexOf('export const AreaIndexPage'));
  assert.equal(areaIndexBody.includes('DEMO'), false, 'AreaIndexPage must not contain DEMO copy');
  assert.equal(areaIndexBody.includes('cbd-precinct'), false, 'AreaIndexPage must not link to dummy cbd-precinct');
  assert.equal(areaIndexBody.includes('No area datasets connected yet'), false);
  assert.ok(areaIndexBody.includes('useSuburbDirectory'), 'AreaIndexPage must use shared useSuburbDirectory hook');
  assert.ok(areaIndexBody.includes('buildAreaDetailPath'), 'AreaIndexPage must link to /app/areas/:slug');
  assert.ok(areaIndexBody.includes('buildAreaMapPath'), 'AreaIndexPage must link to /app/map?allotmentArea=...');

  // Shared hook in SuburbIndexPage
  assert.ok(suburbIndexSrc.includes('useSuburbDirectory'), 'SuburbIndexPage must share useSuburbDirectory hook');

  // AreaDetailPage wired to Firestore bookmarks & projects
  assert.ok(areaDetailSrc.includes('useBookmarks()'), 'AreaDetailPage must call useBookmarks()');
  assert.ok(areaDetailSrc.includes('useProjects()'), 'AreaDetailPage must call useProjects()');
  assert.ok(areaDetailSrc.includes('/app/projects/'), 'AreaDetailPage must link to /app/projects/:projectId');
  assert.ok(areaDetailSrc.includes('buildAreaMapPath'), 'AreaDetailPage must link to /app/map?allotmentArea=...');

  // OmniSearchPalette routes suburb/area hits to /app/areas/:slug
  assert.ok(omniSrc.includes('/api/suburbs?'), 'OmniSearchPalette must query live suburbs');
  assert.ok(omniSrc.includes('buildAreaDetailPath'), 'OmniSearchPalette must navigate to /app/areas/:slug');
});
