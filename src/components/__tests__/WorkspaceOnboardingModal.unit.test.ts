/**
 * ============================================================
 * FILE: src/components/__tests__/WorkspaceOnboardingModal.unit.test.ts
 * PURPOSE:
 *   Unit and contract tests for the guided inline workspace onboarding
 *   modal, public CTA routing, auth page cleanup, and RegisterTenantPage
 *   return-to-route support.
 *
 * RESPONSIBILITIES:
 *   - Verify derivePersonalWorkspaceName handles displayName, email, and fallbacks
 *   - Verify validateWorkspaceName enforces non-empty and length constraints
 *   - Verify resolveInternalReturnTarget rejects unsafe external paths
 *   - Verify zero public CTAs in PublicLayout and landing sections route to /register-tenant
 *   - Verify SignUpPage and SignInPage do not render logged-out /register-tenant links
 *   - Verify RegisterTenantPage preserves state={{ from: location }}
 *   - Verify TenantAuthGuard renders WorkspaceOnboardingModal without mounting children
 *
 * ARCHITECTURE ROLE:
 *   Automated regression suite for the inline workspace onboarding flow.
 *
 * KEY ELEMENTS:
 *   - Node test runner (node:test + node:assert/strict)
 *   - Helper tests + static source contract assertions
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - ../workspaceOnboardingHelpers.ts
 *
 * DATA FLOW:
 *   Input: Synthetic user identities, workspace names, and source files
 *   Output: Pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created for guided inline workspace onboarding modal.
 *
 * AI AGENT NOTES:
 *   - Runs via `tsx --test src/components/__tests__/WorkspaceOnboardingModal.unit.test.ts`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  derivePersonalWorkspaceName,
  validateWorkspaceName,
  resolveInternalReturnTarget,
} from '../workspaceOnboardingHelpers.ts';

const ROOT = path.resolve(import.meta.dirname, '../../..');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

describe('derivePersonalWorkspaceName', () => {
  it('uses displayName when available', () => {
    assert.equal(
      derivePersonalWorkspaceName({ displayName: 'Nadia Patel', email: 'nadia@example.com' }),
      "Nadia Patel's Workspace"
    );
  });

  it('uses trailing apostrophe for display names ending in s', () => {
    assert.equal(
      derivePersonalWorkspaceName({ displayName: 'James' }),
      "James' Workspace"
    );
  });

  it('derives formatted name from email local part when displayName is absent', () => {
    assert.equal(
      derivePersonalWorkspaceName({ displayName: null, email: 'thabo.mokoena@capetown.gov.za' }),
      "Thabo Mokoena's Workspace"
    );
  });

  it('falls back to Personal Workspace when user has no displayName or email', () => {
    assert.equal(derivePersonalWorkspaceName({}), 'Personal Workspace');
    assert.equal(derivePersonalWorkspaceName(null), 'Personal Workspace');
  });
});

describe('validateWorkspaceName', () => {
  it('rejects empty or whitespace-only names', () => {
    assert.ok(validateWorkspaceName(''));
    assert.ok(validateWorkspaceName('   '));
  });

  it('rejects 1-character names', () => {
    assert.ok(validateWorkspaceName('A'));
  });

  it('rejects overly long names', () => {
    assert.ok(validateWorkspaceName('X'.repeat(81)));
  });

  it('accepts valid organization names', () => {
    assert.equal(validateWorkspaceName('Cape Town Planning Studio'), null);
    assert.equal(validateWorkspaceName('  CT  '), null);
  });
});

describe('resolveInternalReturnTarget', () => {
  it('preserves valid internal pathname, search, and hash', () => {
    assert.deepEqual(
      resolveInternalReturnTarget({ pathname: '/app/planning', search: '?erf=123', hash: '#zoning' }),
      { pathname: '/app/planning', search: '?erf=123', hash: '#zoning' }
    );
  });

  it('rejects protocol-relative or external URLs', () => {
    assert.equal(resolveInternalReturnTarget({ pathname: '//evil.example/phish' }), '/app/map');
    assert.equal(resolveInternalReturnTarget({ pathname: 'https://evil.example' }), '/app/map');
    assert.equal(resolveInternalReturnTarget({ pathname: '/app\\evil' }), '/app/map');
  });

  it('respects excluded paths such as /register-tenant', () => {
    assert.equal(
      resolveInternalReturnTarget({ pathname: '/register-tenant' }, '/app/map', ['/register-tenant']),
      '/app/map'
    );
  });
});

describe('Public CTA & Auth onboarding routing contracts', () => {
  const publicCtaFiles = [
    'src/layouts/PublicLayout.tsx',
    'src/components/landing/CTASection.tsx',
    'src/components/landing/PricingSection.tsx',
    'src/components/landing/LiveMvpGisCard.tsx',
    'src/components/landing/CustomerSolutionsSection.tsx',
  ];

  for (const relPath of publicCtaFiles) {
    it(`${relPath} routes logged-out CTAs to /sign-up instead of /register-tenant`, () => {
      const src = readRepoFile(relPath);
      assert.doesNotMatch(src, /to=["']\/register-tenant["']/);
      assert.doesNotMatch(src, /ctaLink:\s*["']\/register-tenant["']/);
      assert.match(src, /\/sign-up/);
    });
  }

  it('SignUpPage and SignInPage do not link logged-out users to /register-tenant', () => {
    const signUpSrc = readRepoFile('src/pages/SignUpPage.tsx');
    const signInSrc = readRepoFile('src/pages/SignInPage.tsx');
    assert.doesNotMatch(signUpSrc, /to=["']\/register-tenant["']/);
    assert.doesNotMatch(signInSrc, /to=["']\/register-tenant["']/);
  });

  it('RegisterTenantPage preserves state={{ from: location }} and stays mounted in App.tsx', () => {
    const regSrc = readRepoFile('src/pages/RegisterTenantPage.tsx');
    const appSrc = readRepoFile('src/App.tsx');
    assert.match(regSrc, /to="\/sign-up"\s+state=\{\{\s*from:\s*location\s*\}\}/);
    assert.match(regSrc, /to="\/sign-in"\s+state=\{\{\s*from:\s*location\s*\}\}/);
    assert.match(appSrc, /path="\/register-tenant"/);
  });

  it('TenantAuthGuard renders WorkspaceOnboardingModal inline without redirecting to /register-tenant', () => {
    const guardSrc = readRepoFile('src/components/TenantAuthGuard.tsx');
    assert.match(guardSrc, /<WorkspaceOnboardingModal\s*\/>/);
    assert.doesNotMatch(guardSrc, /<Navigate\s+to="\/register-tenant"/);
  });

  it('WorkspaceOnboardingModal meets WCAG modal & token guardrails and routes personal mode to /api/provision-personal-workspace', () => {
    const modalSrc = readRepoFile('src/components/WorkspaceOnboardingModal.tsx');
    assert.match(modalSrc, /aria-modal="true"/);
    assert.match(modalSrc, /role="alert"/);
    assert.match(modalSrc, /aria-live="assertive"/);
    assert.match(modalSrc, /min-h-\[44px\]/);
    assert.match(modalSrc, /Back to Live Map/);
    assert.match(modalSrc, /\/api\/provision-personal-workspace/);
    assert.match(modalSrc, /\/api\/register-tenant/);
    assert.match(modalSrc, /mode === 'personal'\s*\?\s*'\/api\/provision-personal-workspace'\s*:\s*'\/api\/register-tenant'/);
    assert.match(modalSrc, new RegExp('signInWith' + 'CustomToken'));
    assert.doesNotMatch(modalSrc, /\b(?:bg|text|border)-surface-950\b/);
  });
});
