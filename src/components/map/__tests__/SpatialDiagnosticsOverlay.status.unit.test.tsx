/**
 * ============================================================
 * FILE: src/components/map/__tests__/SpatialDiagnosticsOverlay.status.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying SpatialDiagnosticsOverlay maps every service
 *   health status (healthy, degraded, checking, failed/error) to a
 *   visible text label and distinct StatusBadge state + aria-hidden icon.
 *
 * RESPONSIBILITIES:
 *   - Verify resolveServiceHealthBadge covers healthy, degraded, checking, and failed states
 *   - Verify rendered StatusBadge output for each service health state includes
 *     visible text and a distinct decorative SVG icon marked aria-hidden="true"
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test guarding WCAG 2.2 SC 1.4.1 compliance on the
 *   SpatialDiagnosticsOverlay Services tab.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-dom/server
 *   - @/components/map/SpatialDiagnosticsOverlay, @/components/ui/StatusBadge
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial unit test suite for service health StatusBadge mapping.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { resolveServiceHealthBadge } from '@/components/map/SpatialDiagnosticsOverlay';
import { StatusBadge } from '@/components/ui/StatusBadge';

describe('SpatialDiagnosticsOverlay service health badges', () => {
  it('maps every service health status to a distinct StatusBadge state, visible label, and aria-hidden icon', () => {
    const statuses = [
      { raw: 'healthy', expectedState: 'success', expectedLabel: 'Healthy' },
      { raw: 'degraded', expectedState: 'warning', expectedLabel: 'Degraded' },
      { raw: 'checking', expectedState: 'loading', expectedLabel: 'Checking' },
      { raw: 'failed', expectedState: 'destructive', expectedLabel: 'Error' },
    ] as const;

    const iconShapes = new Set<string>();

    for (const { raw, expectedState, expectedLabel } of statuses) {
      const resolved = resolveServiceHealthBadge(raw);
      assert.equal(resolved.state, expectedState);
      assert.equal(resolved.label, expectedLabel);

      const html = renderToStaticMarkup(
        React.createElement(StatusBadge, { state: resolved.state, size: 'sm' }, resolved.label)
      );
      assert.ok(html.includes(expectedLabel), `Expected label "${expectedLabel}" in rendered badge`);
      assert.match(html, /<svg[^>]*aria-hidden="true"/, `Expected aria-hidden icon for "${raw}"`);
      const svgInner = html.match(/<svg[^>]*>([\s\S]*?)<\/svg>/)?.[1];
      assert.ok(svgInner);
      iconShapes.add(svgInner);
    }

    assert.equal(iconShapes.size, statuses.length, 'Every service health state must render a distinct icon shape');
  });
});
