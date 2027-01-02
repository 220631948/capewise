/**
 * ============================================================
 * FILE: src/pages/__tests__/CadPreviewPage.unit.test.ts
 * PURPOSE:
 *   Unit and SSR tests for CadPreviewPage (/cad-preview) and
 *   src/utils/cadPreviewUrl.ts query-parameter helpers.
 *
 * RESPONSIBILITIES:
 *   - Verify URL query parameter parsing, validation, rejection of invalid inputs,
 *     and canonical path serialization.
 *   - Verify SSR rendering of /cad-preview with parcel search, coordinate mode
 *     selector, free 2D DXF preview, 3D Massing DXF upsell panel (R199 / R450
 *     Site Pack + Pro / Team), and canonical statutory disclaimer.
 *   - Verify compliance flags remain false.
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite run by `npm run test:unit` and `npm run test:discover`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { CadPreviewPage } from '@/pages/CadPreviewPage';
import {
  buildCadPreviewPath,
  buildCadPreviewSearchParams,
  parseCadPreviewCoordinateMode,
  parseCadPreviewErf,
  parseCadPreviewSg26,
  parseCadPreviewSuburb,
  parseCadPreviewZone,
} from '@/utils/cadPreviewUrl';
import {
  COCT_COMMERCIAL_CLEARANCE_APPROVED,
  WD_STAT_01_NO_PI_CLEARED,
} from '@/config/complianceFlags';
import { DOSSIER_TIERS } from '@/components/commercial/DossierTierComparisonTable';
import { PLAN_CATALOG } from '@/services/billing/planCatalog';
import { AuthContext } from '@/contexts/AuthContext';
import { buildAuthRouteUrl } from '@/utils/returnPath';

describe('cadPreviewUrl pure helpers', () => {
  it('parses valid query params and safely rejects invalid values', () => {
    assert.strictEqual(parseCadPreviewCoordinateMode('local_metric'), 'local_metric');
    assert.strictEqual(parseCadPreviewCoordinateMode('GEOREFERENCED_LO19'), 'georeferenced_lo19');
    assert.strictEqual(parseCadPreviewCoordinateMode('utm_34s'), 'utm_34s');
    assert.strictEqual(parseCadPreviewCoordinateMode('invalid_proj'), undefined);
    assert.strictEqual(parseCadPreviewCoordinateMode(''), undefined);

    assert.strictEqual(parseCadPreviewZone('sr1'), 'SR1');
    assert.strictEqual(parseCadPreviewZone('  gr4 '), 'GR4');
    assert.strictEqual(parseCadPreviewZone('DROP TABLE;'), undefined);

    assert.strictEqual(parseCadPreviewErf('1029'), '1029');
    assert.strictEqual(parseCadPreviewErf('2048/RE'), '2048/RE');
    assert.strictEqual(parseCadPreviewErf('<script>'), undefined);

    assert.strictEqual(parseCadPreviewSuburb('Sea Point'), 'Sea Point');
    assert.strictEqual(parseCadPreviewSuburb('<img src=x>'), undefined);

    assert.strictEqual(parseCadPreviewSg26('c01600070000102900000'), 'C01600070000102900000');
    assert.strictEqual(parseCadPreviewSg26('short'), undefined);
  });

  it('builds canonical /cad-preview paths and omits invalid params', () => {
    const path = buildCadPreviewPath({
      erf: '1029',
      suburb: 'Retreat',
      zone: 'gr4',
      mode: 'georeferenced_lo19',
      sg26: 'c01600070000102900000',
    });
    assert.strictEqual(
      path,
      '/cad-preview?erf=1029&suburb=Retreat&zone=GR4&mode=georeferenced_lo19&sg26=C01600070000102900000',
    );

    const empty = buildCadPreviewSearchParams({
      erf: '<bad>',
      zone: 'NOT A ZONE!',
      mode: 'bad_mode',
    });
    assert.strictEqual(empty.toString(), '');
    assert.strictEqual(buildCadPreviewPath({}), '/cad-preview');
  });
});

describe('CadPreviewPage SSR rendering', () => {
  it('renders public /cad-preview with parcel search, projection modes, 3D upsell, and canonical statutory disclaimer', () => {
    assert.strictEqual(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);
    assert.strictEqual(WD_STAT_01_NO_PI_CLEARED, false);

    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/cad-preview?erf=1029&suburb=Retreat&zone=GR4&mode=georeferenced_lo19'] },
        React.createElement(CadPreviewPage),
      ),
    );

    assert.ok(html.includes('Cape Town CAD &amp; DXF Setback Preview'));
    assert.ok(html.includes('EPSG:2048'));
    assert.ok(html.includes('Download Free 2D DXF Preview'));
    assert.ok(html.includes('3D Massing Envelope DXF'));
    assert.ok(html.includes(`R${DOSSIER_TIERS.TIER_1_FACTUAL.priceZar}`));
    assert.ok(html.includes(`R${DOSSIER_TIERS.TIER_2_FEASIBILITY.priceZar}`));
    assert.ok(html.includes(`R${PLAN_CATALOG.pro.monthlyPriceZar}/mo`));
    assert.ok(html.includes(`R${PLAN_CATALOG.team.monthlyPriceZar}/mo`));
    assert.ok(html.includes('Planning Profession Act 36 of 2002 Section 16'));
    assert.ok(html.includes('Consumer Protection Act 68 of 2008 Section 41'));
    assert.ok(!html.includes('Planning Profession Act Section 41'));
    assert.ok(html.includes('/pricing'));
    assert.ok(html.includes('/sign-in?returnTo='));
    assert.ok(!html.includes('href="/sign-in"'), 'Sign In CTA must not use bare /sign-in');
  });

  it('encodes active erf, suburb, zone, mode, and sg26 into the Sign In returnTo URL and hides Sign In when authenticated', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        {
          initialEntries: [
            '/cad-preview?erf=1029&suburb=Retreat&zone=GR4&mode=georeferenced_lo19&sg26=C01600070000102900000',
          ],
        },
        React.createElement(CadPreviewPage),
      ),
    );

    const expectedSignInHref = buildAuthRouteUrl('/sign-in', {
      returnTo:
        '/cad-preview?erf=1029&suburb=Retreat&zone=GR4&mode=georeferenced_lo19&sg26=C01600070000102900000',
    });
    assert.ok(
      html.includes(`href="${expectedSignInHref}"`),
      `Expected Sign In link href to be ${expectedSignInHref}`,
    );

    const signedInAuth = {
      user: { uid: 'arch-1', email: 'architect@studio.co.za' },
      role: 'standard_user',
      hasPermission: () => false,
    } as unknown as React.ContextType<typeof AuthContext>;

    const authedHtml = renderToStaticMarkup(
      React.createElement(
        AuthContext.Provider,
        { value: signedInAuth },
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/cad-preview?erf=1029&suburb=Retreat&zone=GR4&mode=georeferenced_lo19'] },
          React.createElement(CadPreviewPage),
        ),
      ),
    );
    assert.ok(!authedHtml.includes('data-testid="cad-preview-sign-in-cta"'));
  });
});
