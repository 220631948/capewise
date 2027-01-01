/**
 * ============================================================
 * FILE: src/components/map/corridor/__tests__/CorridorWayleavePanel.unit.test.tsx
 * PURPOSE:
 *   Unit test verifying CorridorWayleavePanel renders the secondary B2B upsell
 *   panel displaying PLAN_CATALOG.team and PLAN_CATALOG.enterprise routing to
 *   /pilot with prefilled query parameters alongside fail-closed wayleave badges.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { CorridorWayleavePanel } from '@/components/map/corridor/CorridorWayleavePanel';
import { PLAN_CATALOG } from '@/services/billing/planCatalog';
import { CORRIDOR_WAYLEAVE_DISCLAIMER } from '@/services/corridor/corridorWayleaveService';

describe('CorridorWayleavePanel B2B upsell & fail-closed disclaimer', () => {
  it('renders PLAN_CATALOG.team and PLAN_CATALOG.enterprise links to /pilot with prefilled query params', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(CorridorWayleavePanel, {
          coordinates: null,
          halfWidthMeters: 15,
          onHalfWidthChange: () => {},
          isDrawingLine: false,
          onStartDrawLine: () => {},
          isScreening: false,
          screeningError: null,
          result: null,
          onRescreen: () => {},
          onClear: () => {},
          onClose: () => {},
        }),
      ),
    );

    assert.ok(html.includes('corridor-b2b-upsell-panel'));
    assert.ok(html.includes(PLAN_CATALOG.team.name));
    assert.ok(html.includes(PLAN_CATALOG.enterprise.name));
    assert.ok(
      html.includes('/pilot?intent=team_workspace&amp;plan=team&amp;source=map_corridor_panel'),
    );
    assert.ok(
      html.includes('/pilot?intent=team_workspace&amp;plan=enterprise&amp;source=map_corridor_panel'),
    );
    assert.ok(html.includes(CORRIDOR_WAYLEAVE_DISCLAIMER));
  });
});
