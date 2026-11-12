/**
 * ============================================================
 * FILE: src/pages/app/__tests__/AnnotationsPage.unit.test.ts
 * PURPOSE:
 *   Fail-first (Red -> Green) unit tests for the pure
 *   `filterAnnotations` seam exported from AnnotationsPage, plus an SSR
 *   no-throw render of the page itself.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { filterAnnotations } from '@/pages/app/AnnotationsPage';
import { AnnotationsPage } from '@/pages/app/AnnotationsPage';
import { AuthProvider } from '@/contexts/AuthContext';
import type { SavedProject } from '@/hooks/useProjects';

const projectA: SavedProject = {
  id: 'proj-a',
  ownerUid: 'u1',
  tenantId: 't1',
  title: 'CBD Precinct Plan',
  description: '',
  privacy: 'private',
  status: 'active',
  tags: [],
  linkedSavedMapIds: [],
  bookmarkIds: [],
  sourceRefs: [],
  createdAt: null,
  updatedAt: null,
};
const projectB: SavedProject = {
  ...projectA,
  id: 'proj-b',
  title: 'Sea Point Rezoning',
};

const annotation = (overrides: Partial<{ id: string; title: string; body: string; targetType: string; projectId: string | null }> = {}): any => ({
  id: overrides.id ?? 'ann-1',
  ownerUid: 'uid-1',
  tenantId: 'tenant-1',
  projectId: overrides.projectId ?? 'proj-a',
  title: overrides.title ?? 'Boundary note',
  body: overrides.body ?? 'Check the erf boundary against the SG diagram.',
  targetType: overrides.targetType ?? 'drawing',
  ...overrides,
});

describe('filterAnnotations (pure seam)', () => {
  it('matches title case-insensitively', () => {
    const out = filterAnnotations([annotation({ title: 'Zoning variance' })], [projectA, projectB], 'zoning', 'all');
    assert.strictEqual(out.length, 1);
    assert.strictEqual(out[0].id, 'ann-1');
  });

  it('matches body content', () => {
    const out = filterAnnotations([annotation({ body: 'SG diagram erf check' })], [projectA, projectB], 'erf', 'all');
    assert.strictEqual(out.length, 1);
  });

  it('matches attributed project name', () => {
    const out = filterAnnotations(
      [annotation({ title: 'unrelated', projectId: 'proj-b' })],
      [projectA, projectB],
      'sea point',
      'all',
    );
    assert.strictEqual(out.length, 1);
    assert.strictEqual(out[0].projectId, 'proj-b');
  });

  it('filters by target type', () => {
    const out = filterAnnotations(
      [annotation({ targetType: 'drawing' }), annotation({ targetType: 'map' })],
      [projectA, projectB],
      '',
      'map',
    );
    assert.strictEqual(out.length, 1);
    assert.strictEqual(out[0].targetType, 'map');
  });

  it('returns all when search is empty and type is all', () => {
    const out = filterAnnotations([annotation(), annotation()], [projectA, projectB], '', 'all');
    assert.strictEqual(out.length, 2);
  });

  it('returns none when nothing matches', () => {
    const out = filterAnnotations([annotation({ title: 'Alpha' })], [projectA, projectB], 'zzz', 'all');
    assert.strictEqual(out.length, 0);
  });

  it('treats missing project id as no project name', () => {
    const out = filterAnnotations([annotation({ projectId: null, title: 'Orphan note' })], [projectA, projectB], 'orphan', 'all');
    assert.strictEqual(out.length, 1);
  });
});

describe('AnnotationsPage SSR render', () => {
  it('renders to static markup without throwing', () => {
    let html = '';
    assert.doesNotThrow(() => {
      html = renderToStaticMarkup(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(AuthProvider, null,
            React.createElement(AnnotationsPage),
          ),
        ),
      );
    });
    assert.ok(typeof html === 'string' && html.length > 0);
    assert.ok(html.includes('My Annotations'));
  });
});
