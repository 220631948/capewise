/**
 * ============================================================
 * FILE: src/services/planning/__tests__/parcelInputValidation.unit.test.ts
 * PURPOSE:
 *   Unit tests for shared fail-closed parcel validation, provenance normalization,
 *   canonical SHA-256 serialization, and offline SuitabilityDossierService
 *   rejection of incomplete payloads without synthetic fallbacks.
 *
 * RESPONSIBILITIES:
 *   - Verify Null Island [0,0] rejection precedes missing-field checks
 *   - Verify missing parcel attributes return MISSING_PARCEL_ATTRIBUTES
 *   - Verify manual overrides on erfNumber and coordinates are rejected
 *   - Verify SuitabilityDossierService.evaluateSuitability throws structured
 *     ParcelValidationError offline instead of substituting Erf 1042 defaults
 *   - Verify canonicalizeForSha256 deterministically serializes nested provenance
 *
 * ARCHITECTURE ROLE:
 *   Fast offline unit test suite discovered by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - validateParcelSuitabilityInput tests
 *   - canonicalizeForSha256 tests
 *   - SuitabilityDossierService offline validation tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../parcelInputValidation.ts
 *   - ../../suitabilityDossierService.ts
 *
 * DATA FLOW:
 *   Input: Synthetic valid and invalid parcel payloads
 *   Output: Deterministic assertions on validation results and provenance
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created to cover parcel-selection enforcement and provenance tracking.
 *
 * AI AGENT NOTES:
 *   - Never reintroduce Erf 1042, GB1, 750, 1250, 3500000, or 4200000 defaults.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  ParcelValidationError,
  canonicalizeForSha256,
  validateParcelSuitabilityInput,
} from '../parcelInputValidation.ts';
import { SuitabilityDossierService } from '../../suitabilityDossierService.ts';

describe('parcelInputValidation & SuitabilityDossierService offline guard', () => {
  it('rejects Null Island [0,0] with NULL_ISLAND before checking other fields', () => {
    const res = validateParcelSuitabilityInput({
      erfNumber: '1042',
      coordinates: [0, 0],
    });
    assert.equal(res.ok, false);
    if (res.ok === false) {
      assert.equal(res.code, 'NULL_ISLAND');
    }
  });

  it('rejects empty or partial payloads with MISSING_PARCEL_ATTRIBUTES', () => {
    const res = validateParcelSuitabilityInput({
      erfNumber: '2201',
      suburb: 'Claremont',
    });
    assert.equal(res.ok, false);
    if (res.ok === false) {
      assert.equal(res.code, 'MISSING_PARCEL_ATTRIBUTES');
      assert.deepEqual(res.missingFields, ['zoningCode', 'extentM2', 'valuationZar', 'coordinates']);
    }
  });

  it('blocks user_override provenance on erfNumber and coordinates', () => {
    const res = validateParcelSuitabilityInput({
      erfNumber: '2201',
      suburb: 'Claremont',
      zoningCode: 'SR1',
      extentM2: 650,
      valuationZar: 4100000,
      coordinates: [18.465, -33.983],
      provenance: { coordinates: 'user_override' },
    });
    assert.equal(res.ok, false);
    if (res.ok === false) {
      assert.equal(res.code, 'INVALID_PROVENANCE');
    }
  });

  it('normalizes cadastral vs user_override provenance and hashes deterministically', () => {
    const resA = validateParcelSuitabilityInput({
      erfNumber: 'Erf 3309',
      suburb: 'Observatory',
      zoningCode: 'gr2',
      extentM2: 500,
      valuationZar: 2900000,
      coordinates: [18.472, -33.938],
      provenance: { valuationZar: 'user_override' },
    });
    assert.equal(resA.ok, true);
    if (resA.ok) {
      assert.equal(resA.value.erfNumber, '3309');
      assert.equal(resA.value.zoningCode, 'GR2');
      assert.equal(resA.value.hasUserOverrides, true);
      assert.deepEqual(resA.value.overriddenFields, ['valuationZar']);
      assert.equal(resA.value.provenance.valuationZar, 'user_override');
      assert.equal(resA.value.provenance.zoningCode, 'cadastral');
      assert.equal(resA.value.provenance.erfNumber, 'cadastral');

      const hash1 = crypto
        .createHash('sha256')
        .update(JSON.stringify(canonicalizeForSha256({ provenance: resA.value.provenance, erfNumber: '3309' })))
        .digest('hex');
      const hash2 = crypto
        .createHash('sha256')
        .update(JSON.stringify(canonicalizeForSha256({ erfNumber: '3309', provenance: { ...resA.value.provenance } })))
        .digest('hex');
      assert.equal(hash1, hash2, 'canonicalizeForSha256 must be key-order invariant');
    }
  });

  it('SuitabilityDossierService.evaluateSuitability throws ParcelValidationError instead of substituting defaults', async () => {
    await assert.rejects(
      () => SuitabilityDossierService.evaluateSuitability({ erfNumber: '9001', suburb: 'Bellville' }),
      (err: unknown) => {
        assert.ok(err instanceof ParcelValidationError);
        assert.equal(err.code, 'MISSING_PARCEL_ATTRIBUTES');
        assert.ok(err.missingFields.includes('zoningCode'));
        assert.ok(err.missingFields.includes('extentM2'));
        assert.ok(err.missingFields.includes('valuationZar'));
        assert.ok(err.missingFields.includes('coordinates'));
        return true;
      }
    );
  });
});
