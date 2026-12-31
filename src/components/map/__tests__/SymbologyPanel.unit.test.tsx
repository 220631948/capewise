/**
 * ============================================================
 * FILE: src/components/map/__tests__/SymbologyPanel.unit.test.tsx
 * PURPOSE:
 *   Unit tests for SymbologyPanel handlers verifying that visual-only
 *   styling edits never invoke classificationService.calculateBreaks,
 *   and that JSX controls remain wired to the appropriate visual vs
 *   classification handlers.
 *
 * RESPONSIBILITIES:
 *   - Verify fillOpacity, outlineWidth, outlineColour, colourScheme,
 *     reverseColours, outlineOpacity, and unitLabel invoke calculateBreaks 0 times
 *   - Guard JSX control wiring in SymbologyPanel.tsx so visual controls remain
 *     bound to handleGraduatedVisualChange and classification controls remain
 *     bound to handleClassificationChange / handleGraduatedSymbolsClassificationChange
 *
 * ARCHITECTURE ROLE:
 *   Handler and wiring regression suite guarding interactive slider smoothness
 *   in src/components/map/SymbologyPanel.tsx.
 *
 * KEY ELEMENTS:
 *   - applyGraduatedVisualUpdate
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *
 * DATA FLOW:
 *   Input: LayerSymbologyConfig fixtures and simulated control updates
 *   Output: Verified calculateBreaks call counts and updated configs
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for visual-vs-classification handler split and stale closure fix.
 *   - 2026-12-31: Removed tests for deleted dead synchronous classification helpers.
 * ============================================================
 */

import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import classificationService, { ClassificationMethod } from '@/services/classificationService';
import {
  applyGraduatedVisualUpdate,
  type LayerSymbologyConfig,
} from '@/components/map/SymbologyPanel';

const BASE_GRADUATED_CONFIG: LayerSymbologyConfig = {
  rendererType: 'graduated_colours',
  valueField: 'extent',
  graduatedColoursConfig: {
    field: 'extent',
    method: ClassificationMethod.NATURAL_BREAKS,
    classCount: 5,
    colourScheme: 'CapeWiseBlues',
    reverseColours: false,
    fillOpacity: 0.4,
    outlineOpacity: 1,
    outlineWidth: 1,
    outlineColour: '#ffffff',
    unitLabel: 'm²',
    breaks: [22, 90, 220, 500, 1000],
  },
};

describe('SymbologyPanel — visual controls vs classification controls', () => {
  it('invokes calculateBreaks zero times for fillOpacity, outlineWidth, outlineColour, colourScheme, reverseColours, outlineOpacity, and unitLabel', () => {
    const spy = mock.method(classificationService, 'calculateBreaks');
    try {
      let cfg = BASE_GRADUATED_CONFIG;

      cfg = applyGraduatedVisualUpdate(cfg, { fillOpacity: 0.75 });
      assert.strictEqual(cfg.graduatedColoursConfig?.fillOpacity, 0.75);

      cfg = applyGraduatedVisualUpdate(cfg, { outlineWidth: 2.5 });
      assert.strictEqual(cfg.graduatedColoursConfig?.outlineWidth, 2.5);

      cfg = applyGraduatedVisualUpdate(cfg, { outlineColour: '#123456' });
      assert.strictEqual(cfg.graduatedColoursConfig?.outlineColour, '#123456');

      cfg = applyGraduatedVisualUpdate(cfg, { colourScheme: 'CapeWiseReds' });
      assert.strictEqual(cfg.graduatedColoursConfig?.colourScheme, 'CapeWiseReds');

      cfg = applyGraduatedVisualUpdate(cfg, { reverseColours: true });
      assert.strictEqual(cfg.graduatedColoursConfig?.reverseColours, true);

      cfg = applyGraduatedVisualUpdate(cfg, { outlineOpacity: 0.6, unitLabel: 'ha' });
      assert.strictEqual(cfg.graduatedColoursConfig?.outlineOpacity, 0.6);
      assert.strictEqual(cfg.graduatedColoursConfig?.unitLabel, 'ha');

      assert.strictEqual(spy.mock.callCount(), 0, 'Visual-only updates must never call calculateBreaks');
      assert.deepStrictEqual(
        cfg.graduatedColoursConfig?.breaks,
        BASE_GRADUATED_CONFIG.graduatedColoursConfig?.breaks,
        'Visual-only updates must preserve existing breaks'
      );
    } finally {
      spy.mock.restore();
    }
  });

  it('wires visual-only controls in SymbologyPanel.tsx to handleGraduatedVisualChange rather than handleClassificationChange', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/components/map/SymbologyPanel.tsx'),
      'utf8'
    );

    for (const prop of ['colourScheme', 'reverseColours', 'fillOpacity', 'outlineWidth', 'outlineColour']) {
      assert.ok(
        source.includes(`handleGraduatedVisualChange({ ${prop}:`),
        `Expected ${prop} control to call handleGraduatedVisualChange`
      );
      assert.ok(
        !source.includes(`handleClassificationChange({ ${prop}:`),
        `Expected ${prop} control NOT to call handleClassificationChange`
      );
    }

    assert.ok(
      source.includes('handleClassificationChange({ method:'),
      'Expected graduated colours method control to call handleClassificationChange'
    );
    assert.ok(
      source.includes('handleClassificationChange({ classCount:'),
      'Expected graduated colours classCount control to call handleClassificationChange'
    );
    assert.ok(
      source.includes('handleGraduatedSymbolsClassificationChange({ method:'),
      'Expected graduated symbols method control to call handleGraduatedSymbolsClassificationChange'
    );
    assert.ok(
      source.includes('handleGraduatedSymbolsClassificationChange({ classCount:'),
      'Expected graduated symbols classCount control to call handleGraduatedSymbolsClassificationChange'
    );
  });
});
