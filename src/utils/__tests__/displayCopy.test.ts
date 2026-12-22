/**
 * ============================================================
 * FILE: src/utils/__tests__/displayCopy.test.ts
 * PURPOSE:
 *   Unit tests for centralized user-facing display formatters and shared copy
 *   helpers in src/utils/displayCopy.ts (and re-exports from formatters.ts).
 *
 * RESPONSIBILITIES:
 *   - Verify role enum formatting (super_admin, tenant_admin, standard_user, fallbacks)
 *   - Verify workspace display label resolution and raw ID suppression
 *   - Verify plain-language export toast summary generation
 *   - Verify shared auth and export copy constants remain free of internal jargon
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite wired into `npm run test:unit`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../displayCopy, ../formatters
 * ============================================================
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatRoleLabel,
  formatWorkspaceLabel,
  formatExportToastSummary,
  AUTH_COPY,
  EXPORT_FORMAT_COPY,
} from '../displayCopy';
import {
  formatRoleLabel as formatRoleLabelFromFormatters,
  formatWorkspaceLabel as formatWorkspaceLabelFromFormatters,
} from '../formatters';

describe('displayCopy helpers', () => {
  it('formats known internal role enums into plain-language titles', () => {
    assert.equal(formatRoleLabel('super_admin'), 'Platform Administrator');
    assert.equal(formatRoleLabel('tenant_admin'), 'Workspace Administrator');
    assert.equal(formatRoleLabel('standard_user'), 'Property Analyst');
    assert.equal(formatRoleLabel('SUPER_ADMIN'), 'Platform Administrator');
    assert.equal(formatRoleLabel('tenant-admin'), 'Workspace Administrator');
  });

  it('handles unknown roles and nullish fallbacks without leaking raw snake_case', () => {
    assert.equal(formatRoleLabel(null), 'Property Analyst');
    assert.equal(formatRoleLabel(undefined, 'Member'), 'Member');
    assert.equal(formatRoleLabel(''), 'Property Analyst');
    assert.equal(formatRoleLabel('gis_reviewer'), 'Gis Reviewer');
  });

  it('prefers human-readable workspace names and suppresses raw technical IDs', () => {
    assert.equal(
      formatWorkspaceLabel({ tenantName: 'Atlantic Seaboard Group', tenantId: 'tenant_abc123' }),
      'Atlantic Seaboard Group',
    );
    assert.equal(
      formatWorkspaceLabel({ tenantId: 'tenant_companya' }),
      'Organization Workspace',
    );
    assert.equal(
      formatWorkspaceLabel({ tenantId: '550e8400-e29b-41d4-a716-446655440000', fallback: 'Personal workspace' }),
      'Personal workspace',
    );
    assert.equal(
      formatWorkspaceLabel({ tenantId: 'Cape Town Valuers' }),
      'Cape Town Valuers',
    );
    assert.equal(
      formatWorkspaceLabel({ tenantName: null, tenantId: null, fallback: 'No workspace' }),
      'No workspace',
    );
  });

  it('generates plain-language export toast summaries', () => {
    assert.equal(
      formatExportToastSummary('csv', 1, 'parcels.csv'),
      'parcels.csv — 1 record exported for spreadsheets.',
    );
    assert.equal(
      formatExportToastSummary('geojson', 42, 'parcels.geojson'),
      'parcels.geojson — 42 map features exported for GIS mapping.',
    );
    assert.equal(
      formatExportToastSummary('geojson', 12),
      '12 map features exported for GIS mapping.',
    );
    assert.equal(
      formatExportToastSummary('pdf', 5, 'dossier.pdf'),
      'dossier.pdf — 5 records compiled into a printable PDF dossier.',
    );
  });

  it('re-exports display helpers from src/utils/formatters.ts', () => {
    assert.equal(formatRoleLabelFromFormatters, formatRoleLabel);
    assert.equal(formatWorkspaceLabelFromFormatters, formatWorkspaceLabel);
  });

  it('keeps shared auth and export copy free of banned jargon', () => {
    const allCopy = [...Object.values(AUTH_COPY), ...Object.values(EXPORT_FORMAT_COPY)].join(' ');
    assert.doesNotMatch(allCopy, /Firebase|Firestore|tenantId|standard_user|tenant_admin|super_admin/i);
    assert.doesNotMatch(allCopy, /Security Key|Email Designation|Encrypted Relay|Identity Sync/i);
    assert.doesNotMatch(allCopy, /BOM UTF-8|RFC4180|Null-Island/i);
  });
});
