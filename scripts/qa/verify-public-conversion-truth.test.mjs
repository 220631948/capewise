/**
 * ============================================================
 * FILE: scripts/qa/verify-public-conversion-truth.test.mjs
 * PURPOSE:
 *   Unit tests for scripts/qa/verify-public-conversion-truth.mjs confirming
 *   that the live repository passes and that tariff drift or stale FY2025
 *   HTML leaks fail closed.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyPublicConversionTruth } from './verify-public-conversion-truth.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

describe('verify-public-conversion-truth', () => {
  it('passes against the live repository', () => {
    const result = verifyPublicConversionTruth(REPO_ROOT);
    assert.strictEqual(
      result.ok,
      true,
      `Expected live repo to pass conversion truth check, got:\n${result.violations.join('\n')}`
    );
  });

  it('fails closed when tariff constants drift or static HTML leaks FY2025 / AGENTS.md', () => {
    const dir = mkdtempSync(join(tmpdir(), 'capewise-truth-'));
    try {
      const write = (rel, body) => {
        const abs = join(dir, rel);
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, body, 'utf8');
      };

      write(
        'src/config/publicConversionTruth.ts',
        `export const ONLINE_CHECKOUT_LIVE = false;
         export const PUBLIC_CHECKOUT_MODE = 'pilot_request';
         export const ACTIVE_MUNICIPAL_TARIFF = {
           residentialRateFactor: 0.006344,
           commercialRateFactor: 0.01691,
           residentialExemptionZar: 620000,
           residentialExemptionCapZar: 8000000,
         };`
      );
      write(
        'src/services/municipalRatesService.ts',
        `export const COCT_POST_SAPOA_2026_27_FACTORS = {
           residential: 0.00701,
           commercial: 0.01691,
           residentialExemptionZar: 620000,
           residentialExemptionCapZar: 8000000,
         };`
      );
      write('src/components/landing/PricingSection.tsx', `import { PUBLIC_CHECKOUT_MODE } from '@/config/publicConversionTruth';`);
      write('src/pages/SupportPage.tsx', `import { PUBLIC_CHECKOUT_MODE } from '@/config/publicConversionTruth';`);
      write('src/pages/PilotInterestPage.tsx', `import { PUBLIC_CHECKOUT_MODE } from '@/config/publicConversionTruth';`);
      write('src/App.tsx', `<Route path="/pricing" element={<PricingPage />} />`);
      write('src/pages/PricingPage.tsx', `const c = 'https://capewise.co.za/pricing';`);
      write('public/sitemap.xml', `<loc>https://capewise.co.za/pricing</loc>`);
      write('public/municipal-rates-modelling-cape-town.html', `<p>See AGENTS.md §5 and coctFY2025() for FY2025.</p>`);

      const result = verifyPublicConversionTruth(dir);
      assert.strictEqual(result.ok, false);
      assert.ok(result.violations.some((v) => v.includes('residentialRateFactor')));
      assert.ok(result.violations.some((v) => v.includes('AGENTS.md')));
      assert.ok(result.violations.some((v) => v.includes('FY2025')));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
