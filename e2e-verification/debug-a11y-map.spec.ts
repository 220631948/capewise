import { test, expect } from '@playwright/test';

const BASE = 'https://capewise-fd-dev.web.app';

test('debug map accessibility', async ({ page }) => {
  const axeResults = await page.evaluate(() => {
    const issues: string[] = [];

    const imgs = document.querySelectorAll('img');
    imgs.forEach((img) => {
      if (
        !img.getAttribute('alt') &&
        !img.getAttribute('aria-label') &&
        !img.getAttribute('aria-labelledby')
      ) {
        issues.push(`Image missing alt text: ${img.src || ''}`);
      }
    });

    const buttons = document.querySelectorAll('button');
    buttons.forEach((btn) => {
      const text =
        btn.textContent?.trim() ||
        btn.getAttribute('aria-label') ||
        btn.getAttribute('aria-labelledby');
      if (!text) {
        issues.push(`Button without accessible name`);
      }
    });

    const links = document.querySelectorAll('a');
    links.forEach((link) => {
      const text =
        link.textContent?.trim() ||
        link.getAttribute('aria-label') ||
        link.getAttribute('aria-labelledby');
      if (!text) {
        issues.push(`Link without accessible name: ${link.href}`);
      }
    });

    const inputs = document.querySelectorAll('input');
    inputs.forEach((input) => {
      const id = input.getAttribute('id');
      const label = id ? document.querySelector(`label[for="${id}"]`) : null;
      const ariaLabel = input.getAttribute('aria-label');
      const ariaLabelledBy = input.getAttribute('aria-labelledby');
      const placeholder = input.getAttribute('placeholder');
      if (!label && !ariaLabel && !ariaLabelledBy && !placeholder) {
        issues.push(`Input without label: ${input.type || 'text'}`);
      }
    });

    const h1s = document.querySelectorAll('h1');
    if (h1s.length > 1) {
      issues.push(`Multiple h1 elements found (${h1s.length})`);
    }

    return issues;
  });

  await page.goto(`${BASE}/app/map`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);

  console.log('A11y Issues on Map page:');
  console.log(JSON.stringify(axeResults, null, 2));

  console.log('Total issues:', axeResults.length);
});
