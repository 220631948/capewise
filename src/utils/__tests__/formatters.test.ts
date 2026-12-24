/**
 * ============================================================
 * FILE: src/utils/__tests__/formatters.test.ts
 * PURPOSE:
 *   Unit tests and static source-scan discipline guard for
 *   centralized cached Intl formatters in src/utils/formatters.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify formatZar, formatCurrency, formatZarCompact, formatNumberZa, and formatExtent outputs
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
  assert.equal(formatZar(null, { fallback: 'N/A' }), 'N/A');
}

{
  assert.equal(formatCurrency, formatZar);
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
  assert.equal(formatNumberZa(null, '0'), '0');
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
    // Pre-built default ZAR formatter (0/0), decimal formatter, and extent formatter
    for (let i = 0; i < 20; i++) {
      formatZar(1_000_000 + i);
      formatNumberZa(500 + i);
      formatExtent(12_000 + i);
    }
    assert.equal(constructCount, 0, 'default formatZar/formatNumberZa/formatExtent should not construct new Intl.NumberFormat');

    // First call for a fresh valid fraction-digit pair constructs once, subsequent calls reuse cache
    formatZar(1234.5678, { minimumFractionDigits: 2, maximumFractionDigits: 4 });
    assert.equal(constructCount, 1, 'first call for new valid fraction-digit pair should construct once');
    for (let i = 0; i < 10; i++) {
      formatZar(1234.5678 + i, { minimumFractionDigits: 2, maximumFractionDigits: 4 });
    }
    assert.equal(constructCount, 1, 'subsequent calls for cached fraction-digit pair should reuse cached instance');

    // Values outside the 0..20 cache bound bypass the cache so arbitrary inputs cannot leak memory
    formatZar(1234.5, { minimumFractionDigits: 0, maximumFractionDigits: 21 });
    formatZar(1234.5, { minimumFractionDigits: 0, maximumFractionDigits: 21 });
    assert.equal(constructCount, 3, 'fraction-digit pairs above 20 should not be cached');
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
