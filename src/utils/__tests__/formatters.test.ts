/**
 * ============================================================
 * FILE: src/utils/__tests__/formatters.test.ts
 * PURPOSE:
 *   Unit tests and static source-scan discipline guard for
 *   centralized cached Intl formatters in src/utils/formatters.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify formatZar, formatCurrency, formatSignedZar, formatZarCompact, formatNumberZa, and formatExtent outputs
 *   - Verify cached Intl.NumberFormat parity across fraction-digit options and bounded cache reuse
 *   - Enforce that no shipped file in src/ constructs new Intl.NumberFormat outside src/utils/formatters.ts
 * ============================================================
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  formatZar,
  formatCurrency,
  formatSignedZar,
  formatZarCompact,
  formatNumberZa,
  formatExtent,
} from '../formatters';

console.log('Running src/utils/formatters tests...');

// formatZar / formatCurrency
{
  const formatted = formatZar(1234567);
  assert.match(formatted, /^R\s*1[\s,.]?234[\s,.]?567$/);
}

{
  const formatted = formatZar(0);
  assert.match(formatted, /^R\s*0$/);
}

{
  const formatted = formatZar(1234.56, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  assert.match(formatted, /^R\s*1[\s,.]?234[,.]56$/);
}

{
  assert.equal(formatZar(null), '—');
  assert.equal(formatZar(undefined), '—');
  assert.equal(formatZar(NaN), '—');
  assert.equal(formatZar(Infinity), '—');
  assert.equal(formatZar(-Infinity), '—');
  assert.equal(formatZar(Infinity, { fallback: 'Not available from source' }), 'Not available from source');
  assert.equal(formatZar(-Infinity, { fallback: 'Unavailable' }), 'Unavailable');
  assert.equal(formatZar(null, { fallback: 'N/A' }), 'N/A');
  assert.equal(formatZar(null, { fallback: 'R 0' }), 'R 0');
  assert.equal(formatZar(undefined, { fallback: 'Pending PDF' }), 'Pending PDF');
  assert.equal(formatZar(NaN, { fallback: 'R --' }), 'R --');
  assert.equal(formatZar(null, { fallback: 'Not recorded' }), 'Not recorded');
}

{
  // spaceAfterSymbol: true (RatesCalculatorPanel whole-Rand presentation)
  const expectedWhole = `R ${(1235).toLocaleString('en-ZA')}`;
  assert.equal(formatZar(1234.6, { spaceAfterSymbol: true }), expectedWhole);
  assert.equal(formatZar(0, { spaceAfterSymbol: true }), 'R 0');
  assert.equal(formatZar(-500, { spaceAfterSymbol: true }), '-R 500');
  assert.equal(formatZar(-0.1, { spaceAfterSymbol: true }), 'R 0');
}

{
  // spaceAfterSymbol: false + omitWholeDecimals (BillingPlansTab presentation)
  const opts = { spaceAfterSymbol: false, maximumFractionDigits: 2, omitWholeDecimals: true };
  assert.equal(formatZar(0, opts), 'R0');
  assert.equal(formatZar(999, opts), 'R999');
  assert.equal(
    formatZar(1999, opts),
    `R${(1999).toLocaleString('en-ZA', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
  );
  assert.equal(
    formatZar(1999.5, opts),
    `R${(1999.5).toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  );
  assert.equal(
    formatZar(1999.99, opts),
    `R${(1999.99).toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  );
}

{
  assert.equal(formatCurrency, formatZar);
}

// formatSignedZar
{
  const expected1250 = (1250).toLocaleString('en-ZA');
  assert.equal(formatSignedZar(1250), `+R ${expected1250}`);
  assert.equal(formatSignedZar(-1250), `-R ${expected1250}`);
  assert.equal(formatSignedZar(1249.6), `+R ${expected1250}`);
  assert.equal(formatSignedZar(-1249.6), `-R ${expected1250}`);
  assert.equal(formatSignedZar(0), 'R 0');
  assert.equal(formatSignedZar(-0), 'R 0');
  assert.equal(formatSignedZar(0.4), 'R 0');
  assert.equal(formatSignedZar(-0.4), 'R 0');
  assert.equal(formatSignedZar(null), '—');
  assert.equal(formatSignedZar(undefined), '—');
  assert.equal(formatSignedZar(NaN), '—');
  assert.equal(formatSignedZar(Infinity), '—');
  assert.equal(formatSignedZar(-Infinity), '—');
  assert.equal(formatSignedZar(NaN, 'N/A'), 'N/A');
  assert.equal(formatSignedZar(Infinity, { fallback: 'Unavailable' }), 'Unavailable');
}

// formatZar cached parity across fraction-digit options
{
  const samples = [0, 42, 1234.5, 1234.567, 1_450_000, -85_432.125, 28_500_000];
  const optionSets: Array<{ minimumFractionDigits?: number; maximumFractionDigits?: number }> = [
    {},
    { minimumFractionDigits: 0, maximumFractionDigits: 0 },
    { minimumFractionDigits: 2, maximumFractionDigits: 2 },
    { minimumFractionDigits: 0, maximumFractionDigits: 2 },
    { minimumFractionDigits: 1, maximumFractionDigits: 3 },
  ];

  for (const opts of optionSets) {
    const min = opts.minimumFractionDigits ?? 0;
    const max = opts.maximumFractionDigits ?? 0;
    const oracle = new Intl.NumberFormat('en-ZA', {
      style: 'currency',
      currency: 'ZAR',
      minimumFractionDigits: min,
      maximumFractionDigits: max,
    });
    for (const value of samples) {
      assert.equal(
        formatZar(value, opts),
        oracle.format(value),
        `formatZar(${value}, ${JSON.stringify(opts)}) diverged from fresh Intl.NumberFormat`,
      );
    }
  }
}

// formatZar out-of-range / invalid fraction-digit options preserve RangeError without caching
{
  assert.throws(() => formatZar(100, { minimumFractionDigits: -1, maximumFractionDigits: 0 }), RangeError);
  assert.throws(() => formatZar(100, { minimumFractionDigits: 0, maximumFractionDigits: 101 }), RangeError);
  assert.throws(() => formatZar(100, { minimumFractionDigits: 3, maximumFractionDigits: 1 }), RangeError);
}

// formatNumberZa
{
  const oracle = new Intl.NumberFormat('en-ZA');
  for (const value of [0, 492, 1234.56, 15000, 1_234_567, -9876.5]) {
    assert.equal(
      formatNumberZa(value),
      oracle.format(value),
      `formatNumberZa(${value}) diverged from fresh Intl.NumberFormat('en-ZA')`,
    );
  }
  assert.equal(formatNumberZa(null), '—');
  assert.equal(formatNumberZa(undefined), '—');
  assert.equal(formatNumberZa(NaN), '—');
  assert.equal(formatNumberZa(Infinity), '—');
  assert.equal(formatNumberZa(-Infinity), '—');
  assert.equal(formatNumberZa(null, '0'), '0');
  assert.equal(formatNumberZa(Infinity, '0'), '0');
}

// Cache reuse verification: repeated calls must not allocate new Intl.NumberFormat instances
{
  const OriginalNumberFormat = Intl.NumberFormat;
  let constructCount = 0;

  Intl.NumberFormat = new Proxy(OriginalNumberFormat, {
    construct(target, args, newTarget) {
      constructCount += 1;
      return Reflect.construct(target, args, newTarget);
    },
  });
  try {
    // Pre-built default ZAR formatter (0/0), decimal formatter, signed formatter, compact formatter, and extent formatter
    for (let i = 0; i < 20; i++) {
      formatZar(1_000_000 + i);
      formatZar(1_000_000 + i, { spaceAfterSymbol: true });
      formatSignedZar(1_250 + i);
      formatSignedZar(-1_250 - i);
      formatSignedZar(0);
      formatZarCompact(450 + i);
      formatZarCompact(850_000 + i, { compactThousands: false, spaceAfterSymbol: true });
      formatNumberZa(500 + i);
      formatExtent(12_000 + i);
    }
    assert.equal(constructCount, 0, 'default formatZar/formatSignedZar/formatZarCompact/formatNumberZa/formatExtent should not construct new Intl.NumberFormat');

    // First call for a fresh valid fraction-digit pair constructs once, subsequent calls reuse cache
    formatZar(1234.5678, { minimumFractionDigits: 2, maximumFractionDigits: 4 });
    assert.equal(constructCount, 1, 'first call for new valid fraction-digit pair should construct once');
    for (let i = 0; i < 10; i++) {
      formatZar(1234.5678 + i, { minimumFractionDigits: 2, maximumFractionDigits: 4 });
    }
    assert.equal(constructCount, 1, 'subsequent calls for cached fraction-digit pair should reuse cached instance');

    // First call for a fresh spaceAfterSymbol decimal pair constructs once, subsequent calls reuse cache
    formatZar(1999.5, { spaceAfterSymbol: false, minimumFractionDigits: 1, maximumFractionDigits: 3 });
    assert.equal(constructCount, 2, 'first call for new spaceAfterSymbol fraction-digit pair should construct once');
    for (let i = 0; i < 10; i++) {
      formatZar(1999.5 + i, { spaceAfterSymbol: false, minimumFractionDigits: 1, maximumFractionDigits: 3 });
    }
    assert.equal(constructCount, 2, 'subsequent calls for cached spaceAfterSymbol pair should reuse cached instance');

    // Values outside the 0..20 cache bound bypass the cache so arbitrary inputs cannot leak memory
    formatZar(1234.5, { minimumFractionDigits: 0, maximumFractionDigits: 21 });
    formatZar(1234.5, { minimumFractionDigits: 0, maximumFractionDigits: 21 });
    assert.equal(constructCount, 4, 'fraction-digit pairs above 20 should not be cached');
  } finally {
    Intl.NumberFormat = OriginalNumberFormat;
  }
}

// formatZarCompact
{
  assert.equal(formatZarCompact(1_200_000), 'R 1.2M');
  assert.equal(formatZarCompact(15_000_000), 'R 15M');
  assert.equal(formatZarCompact(850_000), 'R 850k');
  assert.equal(formatZarCompact(5_000), 'R 5k');
  assert.match(formatZarCompact(450), /^R\s*450$/);
  assert.equal(formatZarCompact(-2_500_000), '-R 2.5M');
  assert.equal(formatZarCompact(-10_000), '-R 10k');
  assert.equal(formatZarCompact(null), '—');
  assert.equal(formatZarCompact(undefined, 'N/A'), 'N/A');
  assert.equal(formatZarCompact(undefined, { fallback: 'N/A' }), 'N/A');
  assert.equal(formatZarCompact(NaN), '—');
  assert.equal(formatZarCompact(Infinity), '—');
  assert.equal(formatZarCompact(-Infinity, 'N/A'), 'N/A');
  assert.equal(formatZarCompact(Infinity, { fallback: 'N/A' }), 'N/A');
  assert.equal(
    formatZarCompact(850_000, { compactThousands: false, spaceAfterSymbol: true }),
    `R ${(850_000).toLocaleString('en-ZA')}`
  );
  assert.equal(
    formatZarCompact(850_000, { compactThousands: false, spaceAfterSymbol: false }),
    `R${(850_000).toLocaleString('en-ZA')}`
  );
}

// formatZarCompact variants matching FeaturePopup, FutureValuationMLPanel, ValuationTrendChart, forecast/PriceForecastChart
{
  // FeaturePopup variant: 2 decimals, no trailing-zero trim, uppercase M, plain small values
  const featureOpts = { millionDecimals: 2, trimTrailingZeros: false, smallValueFormat: 'plain' as const };
  assert.equal(formatZarCompact(1_200_000, featureOpts), 'R 1.20M');
  assert.equal(formatZarCompact(1_250_000, featureOpts), 'R 1.25M');
  assert.equal(formatZarCompact(850_000, featureOpts), 'R 850k');
  assert.equal(formatZarCompact(500, featureOpts), 'R 500');

  // FutureValuationMLPanel variant: 2 decimals, no thousands compaction, locale sub-1M
  const mlOpts = {
    millionDecimals: 2,
    trimTrailingZeros: false,
    compactThousands: false,
    smallValueFormat: 'locale' as const,
  };
  assert.equal(formatZarCompact(3_850_000, mlOpts), 'R 3.85M');
  assert.equal(formatZarCompact(1_000_000, mlOpts), 'R 1.00M');
  assert.equal(formatZarCompact(850_000, mlOpts), `R ${(850_000).toLocaleString()}`);
  assert.equal(formatZarCompact(500, mlOpts), 'R 500');

  // ValuationTrendChart variant: 1 decimal, no trailing-zero trim, lowercase m, space after R
  const trendOpts = {
    millionDecimals: 1,
    trimTrailingZeros: false,
    millionSuffix: 'm' as const,
    smallValueFormat: 'plain' as const,
  };
  assert.equal(formatZarCompact(1_000_000, trendOpts), 'R 1.0m');
  assert.equal(formatZarCompact(1_200_000, trendOpts), 'R 1.2m');
  assert.equal(formatZarCompact(850_000, trendOpts), 'R 850k');
  assert.equal(formatZarCompact(500, trendOpts), 'R 500');

  // forecast/PriceForecastChart variant: 1 decimal, no trailing-zero trim, lowercase m, no space after R
  const forecastOpts = {
    millionDecimals: 1,
    trimTrailingZeros: false,
    millionSuffix: 'm' as const,
    spaceAfterSymbol: false,
    smallValueFormat: 'plain' as const,
  };
  assert.equal(formatZarCompact(1_000_000, forecastOpts), 'R1.0m');
  assert.equal(formatZarCompact(1_200_000, forecastOpts), 'R1.2m');
  assert.equal(formatZarCompact(850_000, forecastOpts), 'R850k');
  assert.equal(formatZarCompact(500, forecastOpts), 'R500');
}

// formatExtent
{
  assert.equal(formatExtent(500), '500 m²');
  const formattedExtent = formatExtent(15000);
  assert.match(formattedExtent, /^1\.50 ha \(/);
  assert.match(formattedExtent, /15[\s,.]?000 m²\)$/);
  assert.equal(formatExtent(null), '—');
  assert.equal(formatExtent(undefined, 'N/A'), 'N/A');
  assert.equal(formatExtent(NaN), '—');
}

// Static source-scan discipline guard: no shipped src/ file may construct new Intl.NumberFormat
// outside src/utils/formatters.ts (following src/utils/__tests__/turfImportDiscipline.test.ts).
{
  const INTL_NUMBER_FORMAT_ALLOWED: ReadonlyMap<string, string> = new Map([
    [
      path.join('src', 'utils', 'formatters.ts').split(path.sep).join('/'),
      'centralized cached Intl.NumberFormat registry',
    ],
    [
      path.join('src', 'utils', '__tests__', 'formatters.test.ts').split(path.sep).join('/'),
      'this file: constructs fresh Intl.NumberFormat as the parity oracle',
    ],
  ]);

  const stripComments = (source: string): string =>
    source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '');

  const root = path.resolve(process.cwd(), 'src');
  const offenders: string[] = [];

  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!/\.(ts|tsx)$/.test(entry.name)) continue;
      const rel = full.slice(path.resolve(process.cwd()).length + 1).split(path.sep).join('/');
      if (INTL_NUMBER_FORMAT_ALLOWED.has(rel)) continue;
      const codeOnly = stripComments(fs.readFileSync(full, 'utf8'));
      if (/\bnew\s+Intl\.NumberFormat\b/.test(codeOnly)) {
        offenders.push(rel);
      }
    }
  };

  walk(root);
  assert.deepStrictEqual(
    offenders,
    [],
    `files constructing uncached new Intl.NumberFormat outside src/utils/formatters.ts: ${offenders.join(', ')}`,
  );

  assert.equal(INTL_NUMBER_FORMAT_ALLOWED.size, 2);
  for (const [file, reason] of INTL_NUMBER_FORMAT_ALLOWED) {
    const text = fs.readFileSync(path.resolve(process.cwd(), file), 'utf8');
    assert.match(
      text,
      /\bnew\s+Intl\.NumberFormat\b/,
      `${file} is allowlisted but no longer constructs Intl.NumberFormat (${reason})`,
    );
    assert.ok(reason.length > 0, `${file} needs a recorded reason`);
  }
}

console.log('All formatters tests passed successfully!');
