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
  assert.equal(formatZarCompact(NaN), '—');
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
