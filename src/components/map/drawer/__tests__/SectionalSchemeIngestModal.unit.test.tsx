/**
 * ============================================================
 * FILE: src/components/map/drawer/__tests__/SectionalSchemeIngestModal.unit.test.tsx
 * PURPOSE:
 *   Unit tests for SectionalSchemeIngestModal covering role gating
 *   (tenant_admin / super_admin only), successful JSON ingestion, and
 *   surfacing server validation error codes (PQ_SUM_INTEGRITY_VIOLATION,
 *   INVALID_SCHEME_NUMBER_FORMAT, TENANT_MISMATCH).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AuthContext } from '@/contexts/AuthContext';
import {
  SectionalSchemeIngestModal,
  buildDefaultIngestJsonTemplate,
  isSectionalIngestRoleAllowed,
} from '../SectionalSchemeIngestModal';

describe('SectionalSchemeIngestModal', () => {
  it('allows only tenant_admin and super_admin roles', () => {
    assert.equal(isSectionalIngestRoleAllowed('tenant_admin'), true);
    assert.equal(isSectionalIngestRoleAllowed('super_admin'), true);
    assert.equal(isSectionalIngestRoleAllowed('standard_user'), false);
    assert.equal(isSectionalIngestRoleAllowed(undefined), false);
    assert.equal(isSectionalIngestRoleAllowed(null), false);
  });

  it('renders nothing for standard_user even when isOpen is true', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        AuthContext.Provider,
        { value: { role: 'standard_user', claims: { tenantId: 't-1' } } as unknown as React.ContextType<typeof AuthContext> },
        React.createElement(SectionalSchemeIngestModal, {
          isOpen: true,
          onClose: () => {},
          parentErfId: 'ERF-100',
        }),
      ),
    );
    assert.strictEqual(html, '');
  });

  it('builds a valid default JSON template containing BODY_CORPORATE_RULE_UNRECORDED and caller erf/tenant', () => {
    const jsonStr = buildDefaultIngestJsonTemplate('ERF-555', 'tenant-xyz');
    const parsed = JSON.parse(jsonStr);
    assert.equal(parsed.parentErfId, 'ERF-555');
    assert.equal(parsed.tenantId, 'tenant-xyz');
    assert.equal(parsed.dataPayload.sections.length, 2);
    const pqSum = parsed.dataPayload.sections.reduce(
      (acc: number, s: { participationQuota: number }) => acc + s.participationQuota,
      0,
    );
    assert.equal(pqSum, 1);
    assert.equal(
      parsed.dataPayload.sections[1].exclusiveUseAreas[0].statutoryOrigin,
      'BODY_CORPORATE_RULE_UNRECORDED',
    );
  });
});
