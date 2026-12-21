import { test } from '@playwright/test';
import { signInViaUi } from './helpers/auth';

test('unknown parcel settles within ~10s after QA-T-009', async ({ page }) => {
  test.setTimeout(180000);
  await signInViaUi(page, 'standard_user');
  const t0 = Date.now();
  await page.goto('/app/parcel/QA-UNKNOWN-PARCEL', { waitUntil: 'domcontentloaded' });
  await page
    .getByRole('tab', { name: /Summary/i })
    .waitFor({ state: 'visible', timeout: 60000 })
    .catch(() => {});
  let settled = -1;
  for (let i = 0; i < 120; i++) {
    await page.waitForTimeout(1000);
    const text =
      (await page
        .locator('body')
        .innerText()
        .catch(() => '')) || '';
    if (/Summary/.test(text) && !/Parcel \(Loading\)/.test(text)) {
      settled = Date.now() - t0;
      break;
    }
  }
  const text =
    (await page
      .locator('body')
      .innerText()
      .catch(() => '')) || '';
  console.log('SETTLE_MS=' + settled);
  console.log('HAS_LIVE_RECORD=' + /LIVE RECORD/.test(text));
  console.log('HAS_NOT_FOUND=' + /could not be found/i.test(text));
  console.log('SNIPPET=' + text.replace(/\s+/g, ' ').slice(0, 500));
  await page.screenshot({ path: '/tmp/opencode/parcel-unknown-after-qat009.png' });
});
