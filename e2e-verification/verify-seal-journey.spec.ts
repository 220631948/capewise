/**
 * ============================================================
 * FILE: e2e-verification/verify-seal-journey.spec.ts
 * PURPOSE:
 *   Deterministic, network-stubbed Playwright E2E tests for CapeWise's
 *   public cryptographic seal verification portal (/verify and /verify/:sealId):
 *   - Short-code search on /verify -> navigation and Trust Certificate render
 *   - 404 unknown seal alert rendering
 *   - Client-side WebCrypto SHA-256 PDF upload verification returning both
 *     `match` (byte-verified) and `tampered` (byte mismatch) outcomes via
 *     POST /api/reports/verify/:sealId/artifact
 *
 * RESPONSIBILITIES:
 *   - Verify cryptographic trust certificate states at desktop & mobile
 *   - Exercise real browser WebCrypto SHA-256 hashing on uploaded PDFs
 *
 * ARCHITECTURE ROLE:
 *   Blocking CI critical-journey spec under `ci-critical-desktop` and
 *   `ci-critical-mobile` Playwright projects.
 *
 * KEY ELEMENTS:
 *   - Short-code search, verified certificate, 404 unknown seal, PDF hash match/tampered
 *
 * DEPENDENCIES:
 *   - @playwright/test
 *   - ./helpers/criticalJourneyStubs
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created as part of deterministic stubbed CI E2E suite.
 * ============================================================
 */
import { test, expect } from '@playwright/test';
import {
  SYNTHETIC_SEAL_ID,
  SYNTHETIC_SHORT_CODE,
  attachErrorCollectors,
  buildVerifiedSealFixture,
  createMinimalPdfBuffer,
  sha256Hex,
  stubVerifyArtifact,
  stubVerifySeal,
} from './helpers/criticalJourneyStubs';

test.describe('Public Cryptographic Seal Verification (/verify)', () => {
  test('searches by short code on /verify and renders verified trust certificate metadata', async ({
    page,
  }) => {
    const collector = attachErrorCollectors(page);

    await stubVerifySeal(page, (sealId) => {
      if (sealId === SYNTHETIC_SHORT_CODE || sealId === SYNTHETIC_SEAL_ID) {
        return {
          status: 200,
          body: buildVerifiedSealFixture(),
        };
      }
      return {
        status: 404,
        body: {
          attestationText: 'Digest or shortcode not registered in CapeWise cryptographic registry.',
        },
      };
    });

    await page.goto('/verify', { waitUntil: 'domcontentloaded' });
    await expect(
      page.getByRole('heading', { name: /Cryptographic Dossier Verification/i }),
    ).toBeVisible();

    await page.locator('#seal-identifier').fill(SYNTHETIC_SHORT_CODE);
    await page.getByRole('button', { name: /Verify Certificate/i }).click();

    await expect(page).toHaveURL(new RegExp(`/verify/${SYNTHETIC_SHORT_CODE}$`));
    await expect(
      page.getByRole('heading', { name: /Registered — Artifact Bytes Not Checked/i }),
    ).toBeVisible();
    await expect(page.getByText('Tier 2 · Feasibility Dossier')).toBeVisible();
    await expect(page.getByText('1029')).toBeVisible();
    await expect(page.getByText('Claremont')).toBeVisible();
    await expect(page.getByText('SR1')).toBeVisible();
    await expect(page.getByText('1. Mathematical Byte Integrity')).toBeVisible();
    await expect(page.getByText('4. Professional Statutory Scope')).toBeVisible();
    await expect(page.getByText(`Shortcode: ${SYNTHETIC_SHORT_CODE}`)).toBeVisible();
    expect(collector.pageErrors).toEqual([]);
  });

  test('renders actionable 404 alert for unknown seal codes', async ({ page }) => {
    const collector = attachErrorCollectors(page);

    await stubVerifySeal(page, () => ({
      status: 404,
      body: {
        attestationText: 'No seal matching CW-99999999 exists in the CapeWise trust registry.',
      },
    }));

    await page.goto('/verify/CW-99999999', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /Seal Not Registered/i })).toBeVisible();
    await expect(
      page.getByText(/No seal matching CW-99999999 exists in the CapeWise trust registry/i),
    ).toBeVisible();
    expect(collector.pageErrors).toEqual([]);
  });

  test('computes PDF SHA-256 via WebCrypto and renders both match and tampered outcomes', async ({
    page,
  }) => {
    const collector = attachErrorCollectors(page);
    const authenticPdf = createMinimalPdfBuffer('Authentic CapeWise Dossier Erf 1029');
    const tamperedPdf = createMinimalPdfBuffer('Modified CapeWise Dossier Erf 1029');
    const authenticSha = sha256Hex(authenticPdf);
    const tamperedSha = sha256Hex(tamperedPdf);

    await stubVerifySeal(page, () => ({
      status: 200,
      body: buildVerifiedSealFixture({ artifactVerified: false }),
    }));

    const artifactPosts = await stubVerifyArtifact(page, (_sealId, payload) => {
      if (payload.artifactSha256 === authenticSha) {
        return {
          status: 200,
          body: buildVerifiedSealFixture({
            status: 'verified',
            artifactVerified: true,
          }),
        };
      }
      return {
        status: 200,
        body: buildVerifiedSealFixture({
          status: 'tampered',
          artifactVerified: false,
          attestationText: 'Uploaded PDF digest does not match the sealed dossier record.',
        }),
      };
    });

    await page.goto(`/verify/${SYNTHETIC_SHORT_CODE}`, { waitUntil: 'domcontentloaded' });
    await expect(
      page.getByRole('heading', { name: /Registered — Artifact Bytes Not Checked/i }),
    ).toBeVisible();

    const fileInput = page.locator('#file-upload-input');

    // 1. Upload authentic PDF -> WebCrypto digest matches -> byte-verified
    await fileInput.setInputFiles({
      name: 'capewise-authentic.pdf',
      mimeType: 'application/pdf',
      buffer: authenticPdf,
    });

    await expect(page.getByText('PDF Verified Intact')).toBeVisible();
    await expect(page.getByRole('heading', { name: /Cryptographically Verified/i })).toBeVisible();
    await expect(page.getByText('byte-verified')).toBeVisible();
    await expect(page.getByText(authenticSha)).toBeVisible();

    // 2. Upload tampered PDF -> WebCrypto digest mismatches -> tampered alert
    await fileInput.setInputFiles({
      name: 'capewise-tampered.pdf',
      mimeType: 'application/pdf',
      buffer: tamperedPdf,
    });

    await expect(page.getByText('Byte Mismatch')).toBeVisible();
    await expect(
      page.getByRole('heading', { name: /Integrity Mismatch Detected/i }),
    ).toBeVisible();
    await expect(page.getByText(tamperedSha)).toBeVisible();

    expect(artifactPosts).toHaveLength(2);
    expect(artifactPosts[0]).toEqual({
      sealId: SYNTHETIC_SHORT_CODE,
      artifactSha256: authenticSha,
    });
    expect(artifactPosts[1]).toEqual({
      sealId: SYNTHETIC_SHORT_CODE,
      artifactSha256: tamperedSha,
    });
    expect(collector.pageErrors).toEqual([]);
  });
});
