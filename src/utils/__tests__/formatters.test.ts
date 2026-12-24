import assert from 'node:assert/strict';
import { formatZar, formatCurrency, formatZarCompact, formatExtent } from '../formatters';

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

console.log('All formatters tests passed successfully!');
