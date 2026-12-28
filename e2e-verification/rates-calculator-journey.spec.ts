/**
 * ============================================================
 * FILE: e2e-verification/rates-calculator-journey.spec.ts
 * PURPOSE:
 *   Deterministic, network-stubbed Playwright E2E tests for CapeWise's
 *   public City of Cape Town FY2026/27 municipal rates calculator (/rates):
 *   - URL query parameter prefill (val, cat, meter, erf, suburb)
 *   - Instant FY2026/27 residential and commercial rate math
 *   - Erf lookup success, 409 suburb disambiguation, and suburb median prefill
 *   - Validation alerts on blur and millions shorthand quick-fix
 *   - Debounced URL synchronization (>= 2000ms)
 *
 * RESPONSIBILITIES:
 *   - Verify functional math, lookup, and URL sync at desktop & mobile
 *   - Run deterministically without live cadastre or database calls
 *
 * ARCHITECTURE ROLE:
 *   Blocking CI critical-journey spec under `ci-critical-desktop` and
 *   `ci-critical-mobile` Playwright projects.
 *
 * KEY ELEMENTS:
 *   - CoCT FY2026/27 rate math assertions, 409 disambiguation, URL sync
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
  attachErrorCollectors,
  stubCommercialLookup,
  stubSuburbsSearch,
} from './helpers/criticalJourneyStubs';

test.describe('Municipal Rates Calculator Journey (/rates)', () => {
  test('prefills from URL query params and computes FY2026/27 residential and commercial rates instantly', async ({
    page,
  }) => {
    const collector = attachErrorCollectors(page);

    // Residential: (3,620,000 - 620,000) * 0.007010 = 21,030/yr -> 1,753/mo
    await page.goto('/rates?val=3620000&cat=residential&meter=25&erf=1029&suburb=Claremont', {
      waitUntil: 'domcontentloaded',
    });

    await expect(
      page.getByRole('heading', { name: /Cape Town Municipal Rates Calculator/i }).first(),
    ).toBeVisible();
    await expect(page.locator('#rates-valuation-input')).toHaveValue('3620000');
    await expect(page.locator('#rates-meter-select')).toHaveValue('25');
    await expect(page.locator('#rates-erf-input')).toHaveValue('1029');
    await expect(page.locator('#rates-suburb-input')).toHaveValue('Claremont');

    // Residential math assertions
    await expect(page.getByText(/R\s*1[,\s]753\/mo/)).toBeVisible();
    await expect(page.getByText(/R\s*21[,\s]030\/yr/)).toBeVisible();
    await expect(page.getByText(/R\s*620[,\s]000/).first()).toBeVisible();
    await expect(page.getByText(/R\s*3[,\s]000[,\s]000/)).toBeVisible();

    // Switch to Commercial / Business: 3,620,000 * 0.016910 = 61,214.20 -> 61,214/yr -> 5,101/mo
    const commercialRadio = page.getByRole('radio', { name: /Commercial \/ Business/i });
    await commercialRadio.click();
    await expect(commercialRadio).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByText(/R\s*5[,\s]101\/mo/)).toBeVisible();
    await expect(page.getByText(/R\s*61[,\s]214\/yr/)).toBeVisible();

    // Debounced URL synchronization updates `cat=commercial` after 2000ms
    await expect
      .poll(() => new URL(page.url()).searchParams.get('cat'), { timeout: 6000 })
      .toBe('commercial');
    expect(new URL(page.url()).searchParams.get('val')).toBe('3620000');
    expect(collector.pageErrors).toEqual([]);
  });

  test('resolves 409 erf ambiguity, displays parcel context, applies suburb median prefill, and syncs URL', async ({
    page,
  }) => {
    const collector = attachErrorCollectors(page);

    await stubCommercialLookup(page, (url) => {
      const erf = url.searchParams.get('erfNumber');
      const suburb = (url.searchParams.get('suburb') ?? '').trim();
      if (erf === '1029' && !suburb) {
        return {
          status: 409,
          body: {
            error: 'Ambiguous erf number',
            suburbs: ['Claremont', 'Sea Point'],
          },
        };
      }
      return {
        status: 200,
        body: {
          erfNumber: '1029',
          suburb: suburb || 'Sea Point',
          sg26Code: 'C01600070000102900000',
          zoning: 'GB5',
          extentM2: 785,
          address: '45 Regent Road, Sea Point, Cape Town',
        },
      };
    });

    await stubSuburbsSearch(page, [
      {
        suburb: 'Sea Point',
        medianValueZar: 5000000,
        propertyCount: 412,
      },
    ]);

    await page.goto('/rates', { waitUntil: 'domcontentloaded' });
    await page.locator('#rates-erf-input').fill('1029');
    await page.getByRole('button', { name: /Look up Erf/i }).click();

    // 409 ambiguity prompt appears with selectable suburb buttons
    const disambiguationRegion = page.getByRole('region', {
      name: /Select suburb to disambiguate Erf/i,
    });
    await expect(disambiguationRegion).toBeVisible();
    await disambiguationRegion.getByRole('button', { name: 'Sea Point', exact: true }).click();

    // Resolved parcel context card + commercial category inferred from GB5 zoning
    await expect(page.getByText('Erf 1029 · Sea Point')).toBeVisible();
    await expect(page.getByText('45 Regent Road, Sea Point, Cape Town')).toBeVisible();
    await expect(page.getByText('GB5', { exact: true })).toBeVisible();
    await expect(page.getByRole('radio', { name: /Commercial \/ Business/i })).toHaveAttribute(
      'aria-checked',
      'true',
    );

    // Apply GV2025 suburb median prefill (R 5,000,000 commercial -> 84,550/yr, 7,046/mo)
    const applyMedianBtn = page.getByRole('button', { name: /Use Sea Point median/i });
    await expect(applyMedianBtn).toBeVisible();
    await applyMedianBtn.click();

    await expect(page.locator('#rates-valuation-input')).toHaveValue('5000000');
    await expect(page.getByText(/R\s*7[,\s]046\/mo/)).toBeVisible();
    await expect(page.getByText(/R\s*84[,\s]550\/yr/)).toBeVisible();

    // Debounced URL sync reflects updated valuation, category, erf, and suburb
    await expect
      .poll(() => {
        const sp = new URL(page.url()).searchParams;
        return `${sp.get('val')}|${sp.get('cat')}|${sp.get('erf')}|${sp.get('suburb')}`;
      }, { timeout: 6000 })
      .toBe('5000000|commercial|1029|Sea Point');

    expect(collector.pageErrors).toEqual([]);
  });

  test('shows validation alert on blur and supports millions shorthand quick-fix', async ({
    page,
  }) => {
    const collector = attachErrorCollectors(page);

    await page.goto('/rates', { waitUntil: 'domcontentloaded' });
    const valInput = page.locator('#rates-valuation-input');

    // Clearing valuation and blurring triggers role="alert"
    await valInput.fill('');
    await valInput.blur();
    await expect(valInput).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByRole('alert')).toContainText(
      /Enter a property market valuation in ZAR/i,
    );
    await expect(page.getByText(/No valid valuation entered yet/i)).toBeVisible();

    // Entering millions shorthand (e.g. 2.5) offers quick-fix button
    await valInput.fill('2.5');
    const quickFixBtn = page.getByRole('button', { name: /Did you mean R 2,500,000\?/i });
    await expect(quickFixBtn).toBeVisible();
    await quickFixBtn.click();

    await expect(valInput).toHaveValue('2500000');
    await expect(page.getByText(/R\s*1[,\s]098\/mo/)).toBeVisible();
    expect(collector.pageErrors).toEqual([]);
  });
});
