/**
 * ============================================================
 * FILE: src/components/map/__tests__/UnmappedZoningFailClosed.unit.test.tsx
 * PURPOSE:
 *   Verifies that 3D massing and zoning drawer UI components fail closed with
 *   clear unmapped-zone notices instead of crashing or fabricating SR1
 *   geometry when parcel zoning is missing or unmapped (e.g. AG, TR1, '').
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { Planning3DMassingView } from '../../planning/permitwise/Planning3DMassingView.tsx';
import { MassingSimulator } from '../../3d/MassingSimulator.tsx';
import { Parcel3DMassingCard } from '../Parcel3DMassingCard.tsx';
import { ZoningSection } from '../drawer/sections/ZoningSection.tsx';
import type { DrawerTabComponentProps } from '../drawer/types.ts';

describe('UI fail-closed rendering for unmapped and missing zoning codes', () => {
  const unmappedInputs = ['', 'AG', 'TR1'];

  it('Planning3DMassingView renders unmapped-zone notice and never fabricates SR1', () => {
    for (const code of unmappedInputs) {
      const html = renderToStaticMarkup(
        React.createElement(Planning3DMassingView, {
          feature: {
            id: `erf-${code || 'empty'}`,
            erfNumber: '9001',
            areaSqm: 600,
            zoning: code,
          } as any,
        })
      );
      assert.ok(
        html.includes('3D Massing Unavailable'),
        `Planning3DMassingView must render unavailable notice for ${JSON.stringify(code)}`
      );
      assert.ok(
        html.includes('Section 13 Zoning Certificate'),
        `Planning3DMassingView must advise Section 13 verification for ${JSON.stringify(code)}`
      );
      assert.ok(
        !html.includes('Permissible Floor Area'),
        `Planning3DMassingView must not render fabricated SR1 bulk grid for ${JSON.stringify(code)}`
      );
    }
  });

  it('MassingSimulator renders unmapped-zone notice without crashing', () => {
    for (const code of unmappedInputs) {
      const html = renderToStaticMarkup(
        React.createElement(MassingSimulator, {
          parcelAreaM2: 600,
          zoningCode: code,
          erfNumber: '9002',
        })
      );
      assert.ok(
        html.includes('Massing Simulator Unavailable'),
        `MassingSimulator must render unavailable notice for ${JSON.stringify(code)}`
      );
      assert.ok(
        !html.includes('DMS 2015 As-of-Right Envelope'),
        `MassingSimulator must not render fabricated envelope for ${JSON.stringify(code)}`
      );
    }
  });

  it('Parcel3DMassingCard renders unmapped-zone notice and never fabricates SR1', () => {
    for (const code of unmappedInputs) {
      const html = renderToStaticMarkup(
        React.createElement(Parcel3DMassingCard, {
          feature: {
            id: `card-${code || 'empty'}`,
            erfNumber: '9003',
            areaSqm: 600,
            zoning: code,
          } as any,
        })
      );
      assert.ok(
        html.includes('3D Massing Unavailable'),
        `Parcel3DMassingCard must render unavailable notice for ${JSON.stringify(code)}`
      );
      assert.ok(
        !html.includes('Single Residential 1'),
        `Parcel3DMassingCard must not substitute SR1 label for ${JSON.stringify(code)}`
      );
    }
  });

  it('ZoningSection renders unmapped-zone notice when zoningEnvelope is null', () => {
    for (const code of unmappedInputs) {
      const tabContext = {
        feature: {
          id: `zsec-${code || 'empty'}`,
          erfNumber: '9004',
          areaSqm: 600,
          zoning: code || undefined,
        },
        zoningEnvelope: null,
      } as unknown as DrawerTabComponentProps;

      const html = renderToStaticMarkup(
        React.createElement(ZoningSection, { tabContext })
      );
      assert.ok(
        html.includes('Zoning Parameters Unavailable'),
        `ZoningSection must render unavailable notice for ${JSON.stringify(code)}`
      );
      assert.ok(
        html.includes('Section 13 Zoning Certificate'),
        `ZoningSection must advise Section 13 verification for ${JSON.stringify(code)}`
      );
      assert.ok(
        !html.includes('Floor Factor'),
        `ZoningSection must not render fabricated Floor Factor tile for ${JSON.stringify(code)}`
      );
    }
  });
});
