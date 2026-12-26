/**
 * ============================================================
 * FILE: src/components/map/__tests__/SymbologyPanel.unit.test.tsx
 * PURPOSE:
 *   Unit tests for SymbologyPanel handlers verifying that visual-only
 *   styling edits never invoke classificationService.calculateBreaks,
 *   while classification edits (method, classCount, field) compute breaks
 *   from the newly merged configuration rather than a stale closure.
 *
 * RESPONSIBILITIES:
 *   - Verify fillOpacity, outlineWidth, outlineColour, colourScheme,
 *     reverseColours, outlineOpacity, and unitLabel invoke calculateBreaks 0 times
 *   - Verify method, classCount, and field edits on graduated colours call
 *     calculateBreaks with the newly selected value and persist breaks
 *   - Verify method, classCount, and field edits on graduated symbols call
 *     calculateBreaks with the newly selected value and persist breaks
 *   - Guard JSX control wiring in SymbologyPanel.tsx so visual controls remain
 *     bound to handleGraduatedVisualChange
 *
 * ARCHITECTURE ROLE:
 *   Handler and wiring regression suite guarding interactive slider smoothness
 *   and classification persistence in src/components/map/SymbologyPanel.tsx.
 *
 * KEY ELEMENTS:
 *   - applyGraduatedVisualUpdate, applyGraduatedClassificationUpdate,
 *     applyGraduatedSymbolsClassificationUpdate, applyFieldChangeUpdate
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *
 * DATA FLOW:
 *   Input: LayerSymbologyConfig fixtures and simulated control updates
 *   Output: Verified calculateBreaks call counts/arguments and updated configs
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for visual-vs-classification handler split and stale closure fix.
 * ============================================================
 */

import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import classificationService, { ClassificationMethod } from '@/services/classificationService';
import {
  applyFieldChangeUpdate,
  applyGraduatedClassificationUpdate,
  applyGraduatedSymbolsClassificationUpdate,
  applyGraduatedVisualUpdate,
  type LayerSymbologyConfig,
} from '@/components/map/SymbologyPanel';

const SAMPLE_VALUES = [10, 15, 22, 35, 48, 60, 75, 90, 110, 150, 220, 340, 500, 750, 1000];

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

const BASE_SYMBOLS_CONFIG: LayerSymbologyConfig = {
  rendererType: 'graduated_symbols',
  valueField: 'extent',
  graduatedSymbolsConfig: {
    field: 'extent',
    method: ClassificationMethod.NATURAL_BREAKS,
    classCount: 5,
    baseSize: 4,
    maxSize: 24,
    symbol: 'circle',
    colourScheme: 'CapeWiseBlues',
    reverseColours: false,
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

  it('computes graduated-colours breaks from the newly merged method, classCount, and field (no stale closure)', () => {
    const spy = mock.method(classificationService, 'calculateBreaks');
    try {
      // 1. Change classCount 5 -> 7
      const afterClassCount = applyGraduatedClassificationUpdate(
        BASE_GRADUATED_CONFIG,
        { classCount: 7 },
        SAMPLE_VALUES
      );
      assert.strictEqual(spy.mock.callCount(), 1);
      assert.strictEqual(
        spy.mock.calls[0].arguments[1],
        ClassificationMethod.NATURAL_BREAKS
      );
      assert.strictEqual(
        spy.mock.calls[0].arguments[2],
        7,
        'calculateBreaks must receive new classCount=7, not stale 5'
      );
      assert.strictEqual(afterClassCount.config.graduatedColoursConfig?.classCount, 7);
      assert.strictEqual(afterClassCount.config.graduatedColoursConfig?.breaks?.length, 7);
      assert.strictEqual(afterClassCount.preview?.classCount, 7);

      // 2. Change method natural_breaks -> quantile
      const afterMethod = applyGraduatedClassificationUpdate(
        afterClassCount.config,
        { method: ClassificationMethod.QUANTILE },
        SAMPLE_VALUES
      );
      assert.strictEqual(spy.mock.callCount(), 2);
      assert.strictEqual(
        spy.mock.calls[1].arguments[1],
        ClassificationMethod.QUANTILE,
        'calculateBreaks must receive new method=quantile, not stale natural_breaks'
      );
      assert.strictEqual(spy.mock.calls[1].arguments[2], 7);
      assert.strictEqual(afterMethod.config.graduatedColoursConfig?.method, ClassificationMethod.QUANTILE);
      assert.deepStrictEqual(
        afterMethod.config.graduatedColoursConfig?.breaks,
        classificationService.calculateBreaks(SAMPLE_VALUES, ClassificationMethod.QUANTILE, 7).breaks
      );

      // 3. Change field extent -> valuation
      const afterField = applyFieldChangeUpdate(
        afterMethod.config,
        'graduated_colours',
        'valuation',
        SAMPLE_VALUES
      );
      assert.strictEqual(afterField.config.valueField, 'valuation');
      assert.strictEqual(afterField.config.graduatedColoursConfig?.field, 'valuation');
      assert.strictEqual(afterField.config.graduatedColoursConfig?.method, ClassificationMethod.QUANTILE);
      assert.strictEqual(afterField.config.graduatedColoursConfig?.classCount, 7);
      assert.ok((afterField.config.graduatedColoursConfig?.breaks?.length ?? 0) === 7);
    } finally {
      spy.mock.restore();
    }
  });

  it('computes graduated-symbols breaks from the newly merged method, classCount, and field', () => {
    const spy = mock.method(classificationService, 'calculateBreaks');
    try {
      const afterClassCount = applyGraduatedSymbolsClassificationUpdate(
        BASE_SYMBOLS_CONFIG,
        { classCount: 6 },
        SAMPLE_VALUES
      );
      assert.strictEqual(spy.mock.callCount(), 1);
      assert.strictEqual(
        spy.mock.calls[0].arguments[2],
        6,
        'graduated symbols must classify with new classCount=6, not stale 5'
      );
      assert.strictEqual(afterClassCount.graduatedSymbolsConfig?.classCount, 6);
      assert.strictEqual(afterClassCount.graduatedSymbolsConfig?.breaks?.length, 6);

      const afterMethod = applyGraduatedSymbolsClassificationUpdate(
        afterClassCount,
        { method: ClassificationMethod.EQUAL_INTERVAL },
        SAMPLE_VALUES
      );
      assert.strictEqual(spy.mock.callCount(), 2);
      assert.strictEqual(
        spy.mock.calls[1].arguments[1],
        ClassificationMethod.EQUAL_INTERVAL,
        'graduated symbols must classify with new method=equal_interval'
      );
      assert.strictEqual(afterMethod.graduatedSymbolsConfig?.method, ClassificationMethod.EQUAL_INTERVAL);
      assert.deepStrictEqual(
        afterMethod.graduatedSymbolsConfig?.breaks,
        classificationService.calculateBreaks(SAMPLE_VALUES, ClassificationMethod.EQUAL_INTERVAL, 6).breaks
      );

      const afterField = applyFieldChangeUpdate(
        afterMethod,
        'graduated_symbols',
        'valuation',
        SAMPLE_VALUES
      );
      assert.strictEqual(afterField.config.valueField, 'valuation');
      assert.strictEqual(afterField.config.graduatedSymbolsConfig?.field, 'valuation');
      assert.strictEqual(afterField.config.graduatedSymbolsConfig?.breaks?.length, 6);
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
