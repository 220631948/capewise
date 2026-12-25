/**
 * ============================================================
 * FILE: src/server/tenantAuthorization.test.ts
 * PURPOSE:
 *   Unit tests for src/server/tenantAuthorization.ts covering
 *   isValidTenantSegment and every resolution branch and option flag
 *   of resolveTenantAccess.
 *
 * RESPONSIBILITIES:
 *   - Verify isValidTenantSegment boundary lengths and slash rejection
 *   - Verify missing identity handling
 *   - Verify super-admin resolution, fallback ordering, and validation
 *   - Verify standard caller claim scoping, cross-tenant rejection, and
 *     missing/invalid tenant handling
 *   - Verify trimClaimTenant, trimRequestedTenant, and
 *     validateRequestedBeforeCrossTenant option flags
 *
 * ARCHITECTURE ROLE:
 *   Pure unit test suite executed via node:test with zero Express or
 *   Firebase Admin runtime dependencies.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./tenantAuthorization.ts
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidTenantSegment,
  resolveTenantAccess,
} from './tenantAuthorization.ts';

describe('isValidTenantSegment', () => {
  it('accepts non-empty segments up to 128 characters without slashes', () => {
    assert.equal(isValidTenantSegment('a'), true);
    assert.equal(isValidTenantSegment('tenant_capewise_demo'), true);
    assert.equal(isValidTenantSegment('t'.repeat(128)), true);
  });

  it('rejects empty strings, strings over 128 characters, and strings containing slashes', () => {
    assert.equal(isValidTenantSegment(''), false);
    assert.equal(isValidTenantSegment('t'.repeat(129)), false);
    assert.equal(isValidTenantSegment('tenant/other'), false);
    assert.equal(isValidTenantSegment('/leading'), false);
    assert.equal(isValidTenantSegment('trailing/'), false);
  });
});

describe('resolveTenantAccess', () => {
  it('returns missing_identity when identity is null or undefined', () => {
    assert.deepEqual(resolveTenantAccess(null, 'tenant_a'), {
      ok: false,
      reason: 'missing_identity',
    });
    assert.deepEqual(resolveTenantAccess(undefined, 'tenant_a'), {
      ok: false,
      reason: 'missing_identity',
    });
  });

  describe('super-admin callers', () => {
    it('prefers requestedTenantId over claim tenant and fallback', () => {
      const result = resolveTenantAccess(
        { isSuperAdmin: true, tenantId: 'tenant_claim' },
        'tenant_target',
        { superAdminFallbackTenantId: 'tenant_fallback' },
      );
      assert.deepEqual(result, { ok: true, tenantId: 'tenant_target' });
    });

    it('falls back to claim tenant when requestedTenantId is absent or non-string', () => {
      assert.deepEqual(
        resolveTenantAccess({ isSuperAdmin: true, tenantId: 'tenant_claim' }, undefined),
        { ok: true, tenantId: 'tenant_claim' },
      );
      assert.deepEqual(
        resolveTenantAccess({ isSuperAdmin: true, tenantId: 'tenant_claim' }, 12345),
        { ok: true, tenantId: 'tenant_claim' },
      );
      assert.deepEqual(
        resolveTenantAccess({ isSuperAdmin: true, tenantId: 'tenant_claim' }, '   '),
        { ok: true, tenantId: 'tenant_claim' },
      );
    });

    it('uses superAdminFallbackTenantId when both requested and claim tenants are absent', () => {
      const result = resolveTenantAccess(
        { isSuperAdmin: true, tenantId: null },
        undefined,
        { superAdminFallbackTenantId: 'tenant_capewise_demo' },
      );
      assert.deepEqual(result, { ok: true, tenantId: 'tenant_capewise_demo' });
    });

    it('returns missing_tenant when super-admin has no requested, claim, or fallback tenant', () => {
      const result = resolveTenantAccess(
        { isSuperAdmin: true, tenantId: null },
        '',
      );
      assert.deepEqual(result, { ok: false, reason: 'missing_tenant' });
    });

    it('returns invalid_requested_tenant when requested tenant fails validator', () => {
      const result = resolveTenantAccess(
        { isSuperAdmin: true, tenantId: 'tenant_valid' },
        'bad/tenant',
        { validator: isValidTenantSegment },
      );
      assert.deepEqual(result, { ok: false, reason: 'invalid_requested_tenant' });
    });

    it('returns invalid_tenant when claim or fallback tenant fails validator', () => {
      assert.deepEqual(
        resolveTenantAccess(
          { isSuperAdmin: true, tenantId: 'bad/claim' },
          undefined,
          { validator: isValidTenantSegment },
        ),
        { ok: false, reason: 'invalid_tenant' },
      );
      assert.deepEqual(
        resolveTenantAccess(
          { isSuperAdmin: true, tenantId: null },
          undefined,
          { validator: isValidTenantSegment, superAdminFallbackTenantId: 'bad/fallback' },
        ),
        { ok: false, reason: 'invalid_tenant' },
      );
    });
  });

  describe('standard callers', () => {
    it('resolves verified claim tenant when requestedTenantId is omitted or matches', () => {
      assert.deepEqual(
        resolveTenantAccess({ isSuperAdmin: false, tenantId: 'tenant_a' }, undefined),
        { ok: true, tenantId: 'tenant_a' },
      );
      assert.deepEqual(
        resolveTenantAccess({ isSuperAdmin: false, tenantId: 'tenant_a' }, 'tenant_a'),
        { ok: true, tenantId: 'tenant_a' },
      );
    });

    it('returns missing_tenant when claim tenant is missing and ignores superAdminFallbackTenantId', () => {
      const result = resolveTenantAccess(
        { isSuperAdmin: false, tenantId: null },
        undefined,
        { superAdminFallbackTenantId: 'tenant_capewise_demo' },
      );
      assert.deepEqual(result, { ok: false, reason: 'missing_tenant' });
    });

    it('returns cross_tenant when requestedTenantId differs from claim tenant', () => {
      const result = resolveTenantAccess(
        { isSuperAdmin: false, tenantId: 'tenant_a' },
        'tenant_b',
      );
      assert.deepEqual(result, { ok: false, reason: 'cross_tenant' });
    });

    it('returns invalid_tenant when claim tenant fails validator', () => {
      const result = resolveTenantAccess(
        { isSuperAdmin: false, tenantId: 'bad/tenant' },
        undefined,
        { validator: isValidTenantSegment },
      );
      assert.deepEqual(result, { ok: false, reason: 'invalid_tenant' });
    });

    it('checks cross_tenant before claim validator when validateRequestedBeforeCrossTenant is false', () => {
      const result = resolveTenantAccess(
        { isSuperAdmin: false, tenantId: 'bad/claim' },
        'tenant_other',
        { validator: isValidTenantSegment, validateRequestedBeforeCrossTenant: false },
      );
      assert.deepEqual(result, { ok: false, reason: 'cross_tenant' });
    });
  });

  describe('trimming options', () => {
    it('trims both claim and requested tenants by default', () => {
      const result = resolveTenantAccess(
        { isSuperAdmin: false, tenantId: '  tenant_a  ' },
        '  tenant_a  ',
      );
      assert.deepEqual(result, { ok: true, tenantId: 'tenant_a' });
    });

    it('preserves whitespace in claim tenant when trimClaimTenant is false', () => {
      const strictPattern = /^[a-zA-Z0-9_-]+$/;
      assert.deepEqual(
        resolveTenantAccess(
          { isSuperAdmin: false, tenantId: ' tenant_a ' },
          undefined,
          { trimClaimTenant: false, validator: (id) => strictPattern.test(id) },
        ),
        { ok: false, reason: 'invalid_tenant' },
      );
      assert.deepEqual(
        resolveTenantAccess(
          { isSuperAdmin: false, tenantId: ' tenant_a ' },
          'tenant_a',
          { trimClaimTenant: false, trimRequestedTenant: true },
        ),
        { ok: false, reason: 'cross_tenant' },
      );
    });

    it('preserves whitespace in requested tenant when trimRequestedTenant is false', () => {
      const strictPattern = /^[a-zA-Z0-9_-]+$/;
      assert.deepEqual(
        resolveTenantAccess(
          { isSuperAdmin: true, tenantId: 'tenant_a' },
          ' tenant_b ',
          { trimRequestedTenant: false, validator: (id) => strictPattern.test(id) },
        ),
        { ok: false, reason: 'invalid_requested_tenant' },
      );
      assert.deepEqual(
        resolveTenantAccess(
          { isSuperAdmin: false, tenantId: 'tenant_a' },
          ' tenant_a ',
          { trimClaimTenant: false, trimRequestedTenant: false },
        ),
        { ok: false, reason: 'cross_tenant' },
      );
    });
  });

  describe('validateRequestedBeforeCrossTenant option', () => {
    const strictOverlayValidator = (value: string) =>
      /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value) && !value.includes('..');

    it('returns invalid_requested_tenant before cross_tenant when requested tenant is invalid', () => {
      const result = resolveTenantAccess(
        { isSuperAdmin: false, tenantId: 'tenant_a' },
        '../escape',
        {
          validator: strictOverlayValidator,
          trimClaimTenant: false,
          trimRequestedTenant: true,
          validateRequestedBeforeCrossTenant: true,
        },
      );
      assert.deepEqual(result, { ok: false, reason: 'invalid_requested_tenant' });
    });

    it('returns cross_tenant for non-super-admin with valid requested tenant even when claim tenant is missing', () => {
      const result = resolveTenantAccess(
        { isSuperAdmin: false, tenantId: null },
        'tenant_b',
        {
          validator: strictOverlayValidator,
          trimClaimTenant: false,
          trimRequestedTenant: true,
          validateRequestedBeforeCrossTenant: true,
        },
      );
      assert.deepEqual(result, { ok: false, reason: 'cross_tenant' });
    });

    it('allows super-admin with valid requested tenant and rejects invalid requested tenant', () => {
      assert.deepEqual(
        resolveTenantAccess(
          { isSuperAdmin: true, tenantId: null },
          '  tenant_b  ',
          {
            validator: strictOverlayValidator,
            trimClaimTenant: false,
            trimRequestedTenant: true,
            validateRequestedBeforeCrossTenant: true,
          },
        ),
        { ok: true, tenantId: 'tenant_b' },
      );
      assert.deepEqual(
        resolveTenantAccess(
          { isSuperAdmin: true, tenantId: 'tenant_a' },
          '../escape',
          {
            validator: strictOverlayValidator,
            trimClaimTenant: false,
            trimRequestedTenant: true,
            validateRequestedBeforeCrossTenant: true,
          },
        ),
        { ok: false, reason: 'invalid_requested_tenant' },
      );
    });

    it('falls back to validating claim tenant when requested tenant is omitted', () => {
      assert.deepEqual(
        resolveTenantAccess(
          { isSuperAdmin: false, tenantId: 'tenant_a' },
          undefined,
          {
            validator: strictOverlayValidator,
            trimClaimTenant: false,
            trimRequestedTenant: true,
            validateRequestedBeforeCrossTenant: true,
          },
        ),
        { ok: true, tenantId: 'tenant_a' },
      );
      assert.deepEqual(
        resolveTenantAccess(
          { isSuperAdmin: true, tenantId: null },
          '   ',
          {
            validator: strictOverlayValidator,
            trimClaimTenant: false,
            trimRequestedTenant: true,
            validateRequestedBeforeCrossTenant: true,
          },
        ),
        { ok: false, reason: 'missing_tenant' },
      );
    });
  });
});
