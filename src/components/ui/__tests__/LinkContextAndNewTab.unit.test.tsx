/**
 * ============================================================
 * FILE: src/components/ui/__tests__/LinkContextAndNewTab.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying WCAG 2.2 SC 2.4.4, SC 2.5.3, SC 1.1.1, and
 *   Technique G201 compliance across the 5 updated repeated-link views:
 *   ProvenanceCard, DataAttributionModal, AmenityCategoryCard,
 *   UnifiedIntelligenceRail, and ImportPage.
 *
 * RESPONSIBILITIES:
 *   - Verify ProvenanceCard exposes item-specific accessible name, new-tab cue,
 *     and aria-hidden="true" on ExternalLink
 *   - Verify AmenityCategoryCard exposes place-specific accessible name,
 *     new-tab cue, and aria-hidden="true" on ExternalLink
 *   - Verify UnifiedIntelligenceRail exposes source/tool-specific accessible name,
 *     new-tab cue, and aria-hidden="true" on ExternalLink
 *   - Verify DataAttributionModal exposes provider-specific accessible name,
 *     new-tab cue, and aria-hidden="true" on ExternalLink
 *   - Verify ImportPage banner and row "View on Map" links include ActionItemContext
 *     and table rows use <th scope="row">
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite protecting link purpose in context and new-tab
 *   screen-reader cues across repeated action views.
 *
 * KEY ELEMENTS:
 *   - renderToStaticMarkup + JSDOM assertions for ProvenanceCard and AmenityCategoryCard
 *   - Source/contract assertions for UnifiedIntelligenceRail, DataAttributionModal, and ImportPage
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - react, react-dom/server, react-router, jsdom
 *   - @/contexts/ConnectionHealthContext
 *   - @/components/ui/ProvenanceCard
 *   - @/components/neighborhood/AmenityCategory
 *
 * DATA FLOW:
 *   Input: Sample source and place fixtures plus component source files
 *   Output: Verified accessible names, sr-only cues, and aria-hidden attributes
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation covering all 5 repeated-link views.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { ConnectionHealthProvider } from '@/contexts/ConnectionHealthContext';
import { ProvenanceCard } from '@/components/ui/ProvenanceCard';
import { AmenityCategoryCard } from '@/components/neighborhood/AmenityCategory';
import type { SourceRecord } from '@/hooks/useSourceCatalog';
import type { CategorySummary } from '@/types/neighborhood';

function parseHtml(html: string): Document {
  return new JSDOM(`<!doctype html><html><body>${html}</body></html>`).window.document;
}

function normalizeWhitespace(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

describe('Repeated generic link accessible names and new-tab cues', () => {
  it('ProvenanceCard exposes source name, new-tab cue, and aria-hidden ExternalLink icon', () => {
    const source: SourceRecord = {
      id: 'coct-odp',
      sourceId: 'coct-odp',
      name: 'City of Cape Town Open Data',
      websiteUrl: 'https://odp-cctegis.opendata.arcgis.com/',
      qualityBadge: 'Authoritative',
      licenseNote: 'Open Gov',
      coverage: 'Cape Town Metro',
      category: 'cadastre',
      verificationStatus: 'verified-integration',
      purposeDesc: 'Official municipal cadastre and zoning dataset.',
      isPublic: true,
    };

    const html = renderToStaticMarkup(
      <ConnectionHealthProvider>
        <MemoryRouter>
          <ProvenanceCard source={source} />
        </MemoryRouter>
      </ConnectionHealthProvider>,
    );
    const doc = parseHtml(html);
    const anchor = doc.querySelector('a[target="_blank"]');
    assert.ok(anchor, 'expected external anchor in ProvenanceCard');
    assert.equal(
      normalizeWhitespace(anchor.textContent),
      'Visit Source Website: City of Cape Town Open Data (opens in new tab)',
    );
    const svg = anchor.querySelector('svg');
    assert.ok(svg, 'expected ExternalLink svg inside anchor');
    assert.equal(svg.getAttribute('aria-hidden'), 'true');
  });

  it('AmenityCategoryCard exposes place name, new-tab cue, and aria-hidden ExternalLink icon', () => {
    const place = {
      id: 'place-1',
      name: 'Sea Point Primary',
      category: 'education' as const,
      location: [18.388, -33.918] as [number, number],
      straightLineDistanceMeters: 240,
      routeDistanceMeters: null,
      routeDurationMinutes: null,
      formattedAddress: '12 Main Road, Sea Point',
      websiteUri: 'https://seapointprimary.example.za',
      source: 'osm' as const,
      tier: 1 as const,
      fetchedAt: '2026-12-29T00:00:00Z',
    };
    const summary: CategorySummary = {
      category: 'education',
      label: 'Education',
      count: 1,
      nearestStraightLineDistanceMeters: 240,
      routeDistanceMeters: null,
      nearestPlace: place,
      places: [place],
    };

    const html = renderToStaticMarkup(
      <AmenityCategoryCard summary={summary} defaultExpanded />,
    );
    const doc = parseHtml(html);
    const anchor = doc.querySelector('a[target="_blank"]');
    assert.ok(anchor, 'expected external anchor in AmenityCategoryCard');
    assert.equal(
      normalizeWhitespace(anchor.textContent),
      'Official Website: Sea Point Primary (opens in new tab)',
    );
    const svg = anchor.querySelector('svg');
    assert.ok(svg, 'expected ExternalLink svg inside anchor');
    assert.equal(svg.getAttribute('aria-hidden'), 'true');
  });

  it('UnifiedIntelligenceRail includes ActionItemContext, NewTabCue, and aria-hidden ExternalLink on citation Link anchors', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/agent/UnifiedIntelligenceRail.tsx'),
      'utf8',
    );
    assert.ok(src.includes('<ActionItemContext itemName={item.source || item.toolName} />'));
    assert.ok(src.includes('<NewTabCue />'));
    assert.ok(src.includes('<ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />'));
  });

  it('DataAttributionModal includes ActionItemContext, NewTabCue, and aria-hidden ExternalLink on Terms links', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/gis/DataAttributionModal.tsx'),
      'utf8',
    );
    assert.ok(src.includes('<ActionItemContext itemName={item.provider} />'));
    assert.ok(src.includes('<NewTabCue />'));
    assert.ok(src.includes('<ExternalLink className="h-3 w-3" aria-hidden="true" />'));
    assert.ok(!src.includes('title={`View terms for ${item.provider}`}'));
  });

  it('ImportPage attaches ActionItemContext to banner and row View on Map links and uses th scope="row"', () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/app/ImportPage.tsx'),
      'utf8',
    );
    assert.ok(src.includes('<ActionItemContext itemName={jobResult.resultLayerId} />'));
    assert.ok(src.includes('<ActionItemContext itemName={item.erfNumber} />'));
    assert.ok(src.includes('<th scope="row" className="px-2.5 py-2 font-mono font-normal text-surface-600">'));
  });
});
