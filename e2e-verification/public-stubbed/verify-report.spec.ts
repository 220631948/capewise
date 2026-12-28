/**
 * ============================================================
 * FILE: e2e-verification/public-stubbed/verify-report.spec.ts
 * PURPOSE:
 *   Fast stubbed Playwright E2E suite for the public Cryptographic Dossier
 *   Verification Portal (/verify and /verify/:sealId).
 *
 * RESPONSIBILITIES:
 *   - Verify shortcode search submission and direct /verify/:sealId routing
 *   - Verify registered (verified), tampered, and unknown (404) seal states
 *   - Verify client-side WebCrypto SHA-256 PDF hashing via #file-upload-input
 *     for both intact match and byte-mismatch tampered outcomes
 *
 * ARCHITECTURE ROLE:
 *   Runs under the `public-stubbed-e2e` Playwright project in CI without Firebase emulators.
 *
 * KEY ELEMENTS:
 *   - test.describe('Public Seal Verification (/verify & /verify/:sealId)')
 *
 * DEPENDENCIES:
 *   - @playwright/test, node:crypto
 *
 * DATA FLOW:
 *   Input: /verify, /verify/:sealId + stubbed /api/reports/verify/* responses
 *   Output: Verified Trust Certificate UI and WebCrypto SHA-256 digest submission
 * ============================================================
 */

import { createHash } from 'node:crypto';
import { test, expect } from '@playwright/test';

const SAMPLE_PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'utf-8');
const SAMPLE_PDF_SHA256 = createHash('sha256').update(SAMPLE_PDF_BYTES).digest('hex');
const TAMPERED_PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Modified true >>\nendobj\n%%EOF\n', 'utf-8');
const TAMPERED_PDF_SHA256 = createHash('sha256').update(TAMPERED_PDF_BYTES).digest('hex');

function buildSealPayload(overrides: Record<string, unknown> = {}) {
  return {
    status: 'verified',
    artifactVerified: false,
    sealId: SAMPLE_PDF_SHA256,
    shortCode: 'CW-1554ABCD',
    profileType: 'TIER_2_FEASIBILITY',
    erfNumber: '1554',
    allotmentArea: 'Green Point',
    zoningCode: 'MU2',
    valuationZar: 4850000,
    verifiedAt: '2026-12-28T08:00:00.000Z',
    statutoryCurrency: {
      schemeCurrent: true,
      advisoryNotice: '',
    },
    claims: {
      integrityClaim: 'SHA-256 cryptographic digest matches the registered CapeWise ledger entry.',
      issuerAuthenticityClaim: 'Issued by CapeWise GIS spatial intelligence platform.',
      sourceTruthClaim: 'Derived from City of Cape Town municipal valuation and zoning rolls.',
      professionalApprovalClaim: 'Advisory pre-feasibility only; does not replace SACPLAN professional sign-off.',
    },
    ...overrides,
  };
}

test.describe('Public Seal Verification (/verify & /verify/:sealId)', () => {
  test('verifies shortcode lookup, WebCrypto PDF match, and tampered PDF mismatch', async ({ page }) => {
    const receivedHashes: string[] = [];

    await page.route('**/api/reports/verify/CW-1554ABCD', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(buildSealPayload()),
      });
    });

    await page.route('**/api/reports/verify/CW-1554ABCD/artifact', async (route) => {
      const body = route.request().postDataJSON() as { artifactSha256?: string };
      if (body?.artifactSha256) {
        receivedHashes.push(body.artifactSha256);
      }

      if (body?.artifactSha256 === SAMPLE_PDF_SHA256) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(buildSealPayload({ status: 'verified', artifactVerified: true })),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(buildSealPayload({ status: 'tampered', artifactVerified: false })),
      });
    });

    await page.goto('/verify', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /Cryptographic Dossier Verification/i })).toBeVisible();

    // Submit shortcode search
    await page.locator('#seal-identifier').fill('CW-1554ABCD');
    await page.getByRole('button', { name: /Verify Certificate/i }).click();

    await expect(page).toHaveURL(/\/verify\/CW-1554ABCD$/);
    await expect(page.getByText(/Registered — Artifact Bytes Not Checked/i)).toBeVisible();
    await expect(page.getByText(/Green Point/i).first()).toBeVisible();
    await expect(page.getByText(/MU2/i).first()).toBeVisible();

    // Upload intact PDF — client computes WebCrypto SHA-256 and posts to /artifact
    const fileInput = page.locator('#file-upload-input');
    await fileInput.setInputFiles({
      name: 'capewise-dossier-CW-1554ABCD.pdf',
      mimeType: 'application/pdf',
      buffer: SAMPLE_PDF_BYTES,
    });

    await expect(page.getByText(/PDF Verified Intact/i)).toBeVisible();
    await expect(page.getByText(/Cryptographically Verified/i)).toBeVisible();
    await expect(page.getByText(SAMPLE_PDF_SHA256).first()).toBeVisible();
    expect(receivedHashes).toContain(SAMPLE_PDF_SHA256);

    // Upload tampered PDF — client computes mismatched SHA-256 and displays tamper alert
    await fileInput.setInputFiles({
      name: 'tampered-dossier.pdf',
      mimeType: 'application/pdf',
      buffer: TAMPERED_PDF_BYTES,
    });

    await expect(page.getByText(/Byte Mismatch/i)).toBeVisible();
    await expect(page.getByText(/Integrity Mismatch Detected/i)).toBeVisible();
    expect(receivedHashes).toContain(TAMPERED_PDF_SHA256);
  });

  test('renders unknown (404) seal alert on /verify/:sealId', async ({ page }) => {
    await page.route('**/api/reports/verify/CW-UNKNOWN99', async (route) => {
      await route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'unregistered',
          attestationText: 'Digest or shortcode CW-UNKNOWN99 was not found in the CapeWise trust ledger.',
        }),
      });
    });

    await page.goto('/verify/CW-UNKNOWN99', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /Seal Not Registered/i })).toBeVisible();
    await expect(page.getByText(/CW-UNKNOWN99 was not found/i)).toBeVisible();
  });
});
