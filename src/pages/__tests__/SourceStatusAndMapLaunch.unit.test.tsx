/**
 * ============================================================
 * FILE: src/pages/__tests__/SourceStatusAndMapLaunch.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying status banner copy, ProvenanceCard status labels,
 *   SourceDetailPage limitation bullets, and /app/map?layers=... deep-linking
 *   across verified-integration, pending-integration, metadata-only, and
 *   missing-status source catalog records.
 *
 * RESPONSIBILITIES:
 *   - Verify DataStatusBanner warning/error fallbacks never claim verified sources are live
 *   - Verify ProvenanceCard renders status-appropriate banners and labels
 *   - Verify SourceDetailPage omits "0 live records" and renders Open on Map for verified sources
 *   - Verify SourceDetailPage omits Open on Map and shows accurate warning copy for non-verified sources
 *   - Verify VERIFIED_SOURCES mapLayerIds are accepted by parseMapUrlState
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting catalog-to-map launch and status truthfulness.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-dom/server, react-router
 *   - @/contexts/ConnectionHealthContext (ConnectionHealthProvider)
 *   - @/components/ui/DataStatusBanner
 *   - @/components/ui/ProvenanceCard
 *   - @/pages/SourceDetailPage
 *   - @/hooks/useSourceCatalog (VERIFIED_SOURCES, SourceRecord)
 *   - @/pages/app/map/useMapSessionBinding (parseMapUrlState)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial unit test suite for aligned source status banners and map launch.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ConnectionHealthProvider } from '@/contexts/ConnectionHealthContext';
import { DataStatusBanner } from '@/components/ui/DataStatusBanner';
import { ProvenanceCard } from '@/components/ui/ProvenanceCard';
import { SourceDetailPage } from '@/pages/SourceDetailPage';
import { VERIFIED_SOURCES, type SourceRecord } from '@/hooks/useSourceCatalog';
import { parseMapUrlState } from '@/pages/app/map/useMapSessionBinding';

function renderWithProviders(element: React.ReactElement): string {
  return renderToStaticMarkup(
    React.createElement(ConnectionHealthProvider, null, element)
  );
}

function renderSourceDetail(sourceId: string): string {
  return renderWithProviders(
    React.createElement(
      MemoryRouter,
      { initialEntries: [`/sources/${sourceId}`] },
      React.createElement(
        Routes,
        null,
        React.createElement(Route, {
          path: '/sources/:sourceId',
          element: React.createElement(SourceDetailPage),
        })
      )
    )
  );
}

describe('DataStatusBanner status fallbacks', () => {
  it('never claims verified sources are live when warning variant omits description and status', () => {
    const html = renderWithProviders(
      React.createElement(DataStatusBanner, { variant: 'warning' })
    );
    assert.ok(!html.includes('Verified sources are live'), 'warning fallback must not claim verified sources are live');
    assert.ok(html.includes('not yet live'), 'warning fallback must explain non-live status');
    assert.match(html, /role="status"/);
  });

  it('never claims verified sources are live when error variant omits description and status', () => {
    const html = renderWithProviders(
      React.createElement(DataStatusBanner, { variant: 'error' })
    );
    assert.ok(!html.includes('Verified sources are live'), 'error fallback must not claim verified sources are live');
    assert.ok(html.includes('currently unavailable'), 'error fallback must explain unavailability');
    assert.match(html, /role="alert"/);
  });

  it('preserves explicit description and validationResult behavior', () => {
    const explicitHtml = renderWithProviders(
      React.createElement(DataStatusBanner, {
        variant: 'info',
        title: 'Custom Notice',
        description: 'Explicit caller description.',
      })
    );
    assert.ok(explicitHtml.includes('Custom Notice'));
    assert.ok(explicitHtml.includes('Explicit caller description.'));

    const validationHtml = renderWithProviders(
      React.createElement(DataStatusBanner, {
        validationResult: { isValid: true, missingFields: [] },
      })
    );
    assert.ok(validationHtml.includes('Schema Valid'));
  });
});

describe('ProvenanceCard status alignment', () => {
  const baseSource: Omit<SourceRecord, 'verificationStatus'> = {
    id: 'test_source',
    sourceId: 'test_source',
    name: 'Test Spatial Source',
    category: 'cadastre',
    websiteUrl: 'https://example.com',
    licenseNote: 'Open License',
    coverage: 'Cape Town Metro',
    qualityBadge: 'Authoritative',
    isPublic: true,
    purposeDesc: 'Test description.',
  };

  it('renders live success banner for verified-integration with isLive=true', () => {
    const html = renderWithProviders(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(ProvenanceCard, {
          source: { ...baseSource, verificationStatus: 'verified-integration' },
          isLive: true,
          detailTo: '/sources/test_source',
        })
      )
    );
    assert.ok(html.includes('Live Integration'));
    assert.ok(html.includes('Currently Active'));
    assert.ok(html.includes('bg-state-success-bg'));
  });

  it('renders explicit pending warning banner for pending-integration sources', () => {
    const html = renderWithProviders(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(ProvenanceCard, {
          source: { ...baseSource, verificationStatus: 'pending-integration' },
          isLive: false,
        })
      )
    );
    assert.ok(html.includes('Pending Integration'));
    assert.ok(html.includes('Pending System Integration'));
    assert.ok(!html.includes('Verified sources are live'));
  });

  it('renders explicit metadata-only warning banner for metadata-only and missing-status sources', () => {
    for (const verificationStatus of ['metadata-only', undefined] as const) {
      const html = renderWithProviders(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(ProvenanceCard, {
            source: { ...baseSource, verificationStatus },
            isLive: false,
          })
        )
      );
      assert.ok(html.includes('Metadata Only'), 'must show Metadata Only banner title');
      assert.ok(html.includes('Metadata Only / Registry'), 'must show Metadata Only / Registry label');
      assert.ok(!html.includes('Verified sources are live'), 'must not claim verified sources are live');
    }
  });
});

describe('SourceDetailPage status banners, limitations, and Open on Map launch', () => {
  it('omits 0 live records and links to /app/map?layers=... for verified sources with mapLayerIds', () => {
    const parcelsHtml = renderSourceDetail('cct_land_parcels');
    assert.ok(parcelsHtml.includes('Verified sources are live'));
    assert.ok(!parcelsHtml.includes('0 live records'), 'verified source must never show 0 live records');
    assert.ok(parcelsHtml.includes('Open on Map'));
    assert.ok(
      parcelsHtml.includes('href="/app/map?layers=erf_boundaries"'),
      'cct_land_parcels must link to /app/map?layers=erf_boundaries'
    );

    const odpHtml = renderSourceDetail('cct_open_data_portal');
    assert.ok(!odpHtml.includes('0 live records'));
    assert.ok(
      odpHtml.includes('href="/app/map?layers=erf_boundaries,zoning_dms"'),
      'cct_open_data_portal must link to /app/map?layers=erf_boundaries,zoning_dms'
    );
  });

  it('links to /app/map without ?layers= for verified sources without mapLayerIds', () => {
    const html = renderSourceDetail('google_maps_platform');
    assert.ok(!html.includes('0 live records'));
    assert.ok(html.includes('Open on Map'));
    assert.ok(html.includes('href="/app/map"'), 'verified source without mapLayerIds must link to /app/map');
    assert.ok(!html.includes('href="/app/map?layers='), 'must not emit empty or broken ?layers= query');
  });

  it('shows Pending Integration warning and omits Open on Map for pending-integration sources', () => {
    const html = renderSourceDetail('property24_development_api');
    assert.ok(html.includes('Pending Integration'));
    assert.ok(!html.includes('Verified sources are live'));
    assert.ok(!html.includes('Open on Map'), 'pending-integration source must omit Open on Map CTA');
    assert.ok(html.includes('Pending integration — live records are not yet ingested'));
  });

  it('shows Metadata Only warning and omits Open on Map for metadata-only sources', () => {
    for (const sourceId of ['deeds_registration', 'property24_property_data']) {
      const html = renderSourceDetail(sourceId);
      assert.ok(html.includes('Metadata Only'), `${sourceId} must show Metadata Only warning`);
      assert.ok(!html.includes('Verified sources are live'), `${sourceId} must not claim verified sources are live`);
      assert.ok(!html.includes('Open on Map'), `${sourceId} must omit Open on Map CTA`);
      assert.ok(html.includes('Metadata-only catalog entry — live records are not ingested'));
    }
  });

  it('preserves the min-h-screen shell for unknown sources (OPT-056 zero-CLS)', () => {
    const html = renderSourceDetail('nonexistent_source_id');
    assert.ok(html.includes('min-h-screen'));
    assert.ok(html.includes('Source not found'));
  });
});

describe('VERIFIED_SOURCES mapLayerIds compatibility with parseMapUrlState', () => {
  it('populates valid canonical layer IDs accepted by parseMapUrlState on verified sources', () => {
    const withLayers = VERIFIED_SOURCES.filter(
      (s) => Array.isArray(s.mapLayerIds) && s.mapLayerIds.length > 0
    );
    assert.ok(withLayers.length >= 5, 'expected verified sources to define mapLayerIds');

    for (const source of withLayers) {
      assert.equal(
        source.verificationStatus,
        'verified-integration',
        `only verified-integration sources should define mapLayerIds (${source.id})`
      );
      const params = new URLSearchParams({ layers: source.mapLayerIds!.join(',') });
      const parsed = parseMapUrlState(params);
      assert.deepEqual(
        parsed.activeLayers,
        source.mapLayerIds,
        `parseMapUrlState must hydrate canonical layers for ${source.id}`
      );
    }
  });
});
