/**
 * ============================================================
 * FILE: src/components/partners/__tests__/WhiteLabelDossierPreview.unit.test.tsx
 * PURPOSE:
 *   Unit tests for WhiteLabelDossierPreview and buildWhiteLabelPreviewState,
 *   verifying live header updates, contrast-safe ink (>=4.5:1), branded
 *   filenames from pdfBrandingAdapter, CapeWise standard fallback, and
 *   WD-STAT-01 POPIA warranty notice rendering.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import {
  buildWhiteLabelPreviewState,
  WhiteLabelDossierPreview,
} from '@/components/partners/WhiteLabelDossierPreview';
import { THEME_ACCENT_HEX_MAP } from '@/services/branding/pdfBrandingAdapter';
import { getPopiaWarrantyNotice } from '@/components/commercial/DossierTierComparisonTable';

function setInputValue(dom: JSDOM, input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(
    dom.window.HTMLInputElement.prototype,
    'value'
  )?.set;
  setter?.call(input, value);
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

describe('buildWhiteLabelPreviewState', () => {
  it('resolves Enterprise white-label header, accent hex, WCAG AA contrast, and branded filename', () => {
    const state = buildWhiteLabelPreviewState({
      agencyName: 'Sea Point Properties',
      accentPreset: 'emerald',
      whiteLabelMode: true,
      sampleSuffix: 'Erf_1042_Sea_Point_Dossier.pdf',
      defaultFilename: 'CapeWise_Erf_1042_Sea_Point_Dossier.pdf',
    });

    assert.strictEqual(state.resolved.isWhiteLabeled, true);
    assert.strictEqual(state.resolved.displayNameUpper, 'SEA POINT PROPERTIES');
    assert.strictEqual(state.resolved.badgeText, 'SP');
    assert.strictEqual(state.headerBgCss, THEME_ACCENT_HEX_MAP.emerald);
    assert.strictEqual(state.filename, 'Sea_Point_Properties_Erf_1042_Sea_Point_Dossier.pdf');
    assert.ok(
      state.headerContrastRatio >= 4.5,
      `Expected contrast ratio >= 4.5, got ${state.headerContrastRatio}`
    );
  });

  it('falls back to canonical CapeWise branding when white-label mode is disabled', () => {
    const state = buildWhiteLabelPreviewState({
      agencyName: 'Sea Point Properties',
      accentPreset: 'teal',
      whiteLabelMode: false,
      sampleSuffix: 'Erf_1042_Sea_Point_Dossier.pdf',
      defaultFilename: 'CapeWise_Erf_1042_Sea_Point_Dossier.pdf',
    });

    assert.strictEqual(state.resolved.isWhiteLabeled, false);
    assert.strictEqual(state.resolved.badgeText, 'CW');
    assert.strictEqual(state.filename, 'CapeWise_Erf_1042_Sea_Point_Dossier.pdf');
  });
});

describe('WhiteLabelDossierPreview component', () => {
  it('updates header, badge, accent, and filename interactively and renders POPIA notice', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/partners/estate-agencies',
    });

    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

    (globalThis as Record<string, unknown>).window = dom.window;
    (globalThis as Record<string, unknown>).document = dom.window.document;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(WhiteLabelDossierPreview)
          )
        );
      });

      const nameInput = container.querySelector('input[type="text"]') as HTMLInputElement | null;
      assert.ok(nameInput, 'Agency name input must render');

      await act(async () => {
        setInputValue(dom, nameInput, 'Clifton Coastal Realty');
      });

      const buttons = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
      const tealButton = buttons.find((btn) => btn.textContent?.includes('Coastal Teal'));
      assert.ok(tealButton, 'Coastal Teal accent button must render');

      await act(async () => {
        tealButton.click();
      });

      const displayName = container.querySelector('[data-testid="white-label-display-name"]');
      const badge = container.querySelector('[data-testid="white-label-badge"]');
      const filename = container.querySelector('[data-testid="white-label-filename"]');
      const popia = container.querySelector('[data-testid="white-label-popia-notice"]');

      assert.strictEqual(displayName?.textContent, 'CLIFTON COASTAL REALTY');
      assert.strictEqual(badge?.textContent, 'CC');
      assert.strictEqual(
        filename?.textContent,
        'Clifton_Coastal_Realty_Erf_1042_Sea_Point_Dossier.pdf'
      );
      assert.ok(
        popia?.textContent?.includes(getPopiaWarrantyNotice()),
        'WD-STAT-01 POPIA warranty notice must render alongside preview'
      );

      // Toggle back to CapeWise Standard mode
      const standardButton = buttons.find((btn) =>
        btn.textContent?.includes('CapeWise Standard')
      );
      assert.ok(standardButton, 'CapeWise Standard mode button must render');

      await act(async () => {
        standardButton.click();
      });

      assert.strictEqual(badge?.textContent, 'CW');
      assert.strictEqual(filename?.textContent, 'CapeWise_Erf_1042_Sea_Point_Dossier.pdf');
    } finally {
      await act(async () => {
        root.unmount();
      });
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });
});
