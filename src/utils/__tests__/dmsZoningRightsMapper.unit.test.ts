/**
 * ============================================================
 * FILE: src/utils/__tests__/dmsZoningRightsMapper.unit.test.ts
 * PURPOSE:
 *   Unit tests for dmsZoningRightsMapper.ts covering resolved DMS 2015
 *   zoning codes, unresolved empty/unknown zoning codes (fail-closed),
 *   and browser-safe module boundary checks.
 *
 * RESPONSIBILITIES:
 *   - Verify resolved zoning codes map rules and baseParams into dossier zoning rights
 *   - Verify empty and unrecognized zoning codes fail closed to UNAVAILABLE
 *   - Verify zero runtime imports of server-only or PDF modules
 *
 * ARCHITECTURE ROLE:
 *   Regression gate for shared DMS 2015 zoning rights resolution and mapping.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mapDmsZoningRights } from '@/utils/dmsZoningRightsMapper';

describe('dmsZoningRightsMapper', () => {
  it('resolves known DMS 2015 zoning codes into dossier zoning rights and baseParams', () => {
    const { zoningResolved, zoning, baseParams } = mapDmsZoningRights('  sr1 ');

    assert.strictEqual(zoningResolved, true);
    assert.strictEqual(zoning.code, 'SR1');
    assert.ok(zoning.schemeName.length > 0);
    assert.strictEqual(zoning.category, 'RESIDENTIAL');
    assert.ok(zoning.primaryRights.length > 0, 'SR1 must include primary rights');
    assert.ok(Array.isArray(zoning.consentUses));
    assert.ok(zoning.prohibitedUses.length > 0);
    assert.strictEqual(typeof baseParams.setbacks.streetMeters, 'number');
    assert.strictEqual(typeof baseParams.setbacks.commonBoundaryMeters, 'number');
  });

  it('resolves commercial zoning codes such as GB1 accurately', () => {
    const { zoningResolved, zoning } = mapDmsZoningRights('GB1');

    assert.strictEqual(zoningResolved, true);
    assert.strictEqual(zoning.code, 'GB1');
    assert.strictEqual(zoning.category, 'COMMERCIAL');
    assert.ok(zoning.primaryRights.length > 0);
  });

  it('resolves post-2025 R1 and R2 aliases to SR1 and SR2', () => {
    const r1 = mapDmsZoningRights('R1');
    assert.strictEqual(r1.zoningResolved, true);
    assert.strictEqual(r1.zoning.code, 'SR1');
    assert.ok(r1.baseParams !== null);
    assert.strictEqual(r1.baseParams?.code, 'SR1');

    const r2 = mapDmsZoningRights('R2');
    assert.strictEqual(r2.zoningResolved, true);
    assert.strictEqual(r2.zoning.code, 'SR2');
    assert.ok(r2.baseParams !== null);
    assert.strictEqual(r2.baseParams?.code, 'SR2');
  });

  it('fails closed when zoning code is empty or whitespace', () => {
    for (const emptyCode of ['', '   ']) {
      const { zoningResolved, zoning, baseParams } = mapDmsZoningRights(emptyCode);

      assert.strictEqual(zoningResolved, false);
      assert.strictEqual(baseParams, null);
      assert.strictEqual(zoning.code, 'UNAVAILABLE');
      assert.strictEqual(zoning.schemeName, 'Not confirmed against the CoCT DMS 2015 scheme map');
      assert.strictEqual(zoning.category, 'UNAVAILABLE');
      assert.deepStrictEqual(zoning.primaryRights, []);
      assert.deepStrictEqual(zoning.consentUses, []);
      assert.deepStrictEqual(zoning.prohibitedUses, ['Not determined — zoning unavailable']);
    }
  });

  it('fails closed when zoning code is unrecognized by DMS 2015 matrix (category === OTHER)', () => {
    const { zoningResolved, zoning, baseParams } = mapDmsZoningRights('UNRECOGNIZED_ZONE_XYZ');

    assert.strictEqual(zoningResolved, false);
    assert.strictEqual(baseParams, null);
    assert.strictEqual(zoning.code, 'UNAVAILABLE');
    assert.strictEqual(zoning.schemeName, 'Not confirmed against the CoCT DMS 2015 scheme map');
    assert.strictEqual(zoning.category, 'UNAVAILABLE');
    assert.deepStrictEqual(zoning.primaryRights, []);
    assert.deepStrictEqual(zoning.consentUses, []);
    assert.deepStrictEqual(zoning.prohibitedUses, ['Not determined — zoning unavailable']);
  });

  it('remains browser-safe with no forbidden server or PDF runtime imports', () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const src = fs
      .readFileSync(path.resolve(here, '../dmsZoningRightsMapper.ts'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1');

    assert.doesNotMatch(
      src,
      /^\s*import\s+(?!type\b)[\s\S]*?from\s+['"][^'"]*(?:FeasibilityDossierService|ReportSealEngine|node:crypto|pdf-lib)['"]/m,
      'dmsZoningRightsMapper.ts must not runtime-import FeasibilityDossierService, ReportSealEngine, node:crypto, or pdf-lib'
    );
  });
});
