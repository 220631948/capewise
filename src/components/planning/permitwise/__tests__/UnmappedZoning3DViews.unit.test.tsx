/**
 * ============================================================
 * FILE: src/components/planning/permitwise/__tests__/UnmappedZoning3DViews.unit.test.tsx
 * PURPOSE:
 *   UI rendering tests verifying that Planning3DMassingView,
 *   Parcel3DMassingCard, and MassingSimulator fail closed with an
 *   explicit unmapped-zone notice instead of crashing or fabricating
 *   SR1 geometry when parcel zoning is missing or unmapped (e.g. AG, TR1).
 *
 * RUN VIA:
 *   npx tsx --test src/components/planning/permitwise/__tests__/UnmappedZoning3DViews.unit.test.tsx
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Planning3DMassingView } from '../Planning3DMassingView.tsx';
import { Parcel3DMassingCard } from '../../../map/Parcel3DMassingCard.tsx';
import { MassingSimulator } from '../../../3d/MassingSimulator.tsx';
import type { ErfRecord } from '../../../../types/spatial.ts';

function makeUnmappedErf(zoning: string | undefined): ErfRecord {
  return {
    id: `erf-unmapped-${zoning || 'missing'}`,
    erfNumber: '9042',
    suburb: 'Philippi',
    areaSqm: 2500,
    zoning,
  };
}

describe('3D Massing Views — Fail-Closed Unmapped Zoning Rendering', () => {
  for (const unmappedCode of ['AG', 'TR1', '', undefined]) {
    const label = unmappedCode === undefined ? '(undefined)' : unmappedCode === '' ? '(empty)' : unmappedCode;

    it(`Planning3DMassingView renders unmapped-zone notice for ${label} without crashing or fabricating SR1`, () => {
      const html = renderToStaticMarkup(
        React.createElement(Planning3DMassingView, {
          feature: makeUnmappedErf(unmappedCode),
        }),
      );

      assert.ok(
        html.includes('data-testid="unmapped-zoning-3d-notice"'),
        `Expected unmapped-zoning-3d-notice for ${label}`,
      );
      assert.ok(
        !html.includes('Single Residential 1'),
        `Must not fabricate SR1 parameters for ${label}`,
      );
      assert.ok(
        html.includes('Unmapped Zoning'),
        `Must clearly state unmapped zoning for ${label}`,
      );
    });

    it(`Parcel3DMassingCard renders unmapped-zone notice for ${label} without crashing or fabricating SR1`, () => {
      const html = renderToStaticMarkup(
        React.createElement(Parcel3DMassingCard, {
          feature: makeUnmappedErf(unmappedCode),
        }),
      );

      assert.ok(
        html.includes('data-testid="unmapped-zoning-massing-card"'),
        `Expected unmapped-zoning-massing-card for ${label}`,
      );
      assert.ok(
        !html.includes('Single Residential 1'),
        `Must not fabricate SR1 parameters for ${label}`,
      );
      assert.ok(
        html.includes('Unmapped Zoning'),
        `Must clearly state unmapped zoning for ${label}`,
      );
    });

    it(`MassingSimulator renders unmapped-zone notice for ${label} without crashing or fabricating SR1`, () => {
      const html = renderToStaticMarkup(
        React.createElement(MassingSimulator, {
          parcelAreaM2: 2500,
          zoningCode: unmappedCode,
          erfNumber: '9042',
        }),
      );

      assert.ok(
        html.includes('data-testid="unmapped-zoning-simulator-notice"'),
        `Expected unmapped-zoning-simulator-notice for ${label}`,
      );
      assert.ok(
        !html.includes('Single Residential 1'),
        `Must not fabricate SR1 parameters for ${label}`,
      );
      assert.ok(
        html.includes('Unmapped Zoning'),
        `Must clearly state unmapped zoning for ${label}`,
      );
    });
  }
});
