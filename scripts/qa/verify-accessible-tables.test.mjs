/**
 * ============================================================
 * FILE: scripts/qa/verify-accessible-tables.test.mjs
 * PURPOSE:
 *   Accessibility regression tests for the custom ESLint rule
 *   `require-accessible-table` and the `Table` / `TableHead` primitives
 *   in `src/components/ui/Table.tsx`.
 *
 * RESPONSIBILITIES:
 *   - Verify `require-accessible-table` flags unnamed `<table>` and `<Table>`
 *     elements as well as unscoped or invalidly scoped raw `<th>` headers.
 *   - Verify `require-accessible-table` allows compliant tables (`<caption>`,
 *     `<TableCaption>`, `caption` prop, `aria-label`, `aria-labelledby`),
 *     layout tables (`role="presentation"` / `role="none"`), valid `<th scope>`,
 *     `<TableHead>`, and `<SortableTableHead>`.
 *   - Verify `TableHead` defaults `scope="col"` and preserves explicit overrides
 *     (`row`, `colgroup`, `rowgroup`), and `Table` renders `sr-only` / visible
 *     captions and optional wrapper suppression (`disableWrapper`).
 *
 * ARCHITECTURE ROLE:
 *   Executed by `npm run test:quality` and `npm run test:discover` to prevent
 *   regressions against WCAG 2.2 SC 1.3.1 (Info and Relationships) and F91.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Linter } from 'eslint';
import tsParser from '@typescript-eslint/parser';
import { Table, TableHead } from '../../src/components/ui/Table.tsx';

const require = createRequire(import.meta.url);
const rule = require('../../eslint-rules/require-accessible-table.cjs');

function lintTsx(code) {
  const linter = new Linter({ configType: 'flat' });
  return linter.verify(
    code,
    [
      {
        files: ['**/*.tsx'],
        languageOptions: {
          parser: tsParser,
          parserOptions: {
            ecmaFeatures: { jsx: true },
          },
        },
        plugins: {
          'custom-rules': {
            rules: {
              'require-accessible-table': rule,
            },
          },
        },
        rules: {
          'custom-rules/require-accessible-table': 'error',
        },
      },
    ],
    'TestTable.tsx'
  );
}

test('require-accessible-table rejects unnamed <table> and <Table> elements', () => {
  const invalidCases = [
    'const A = () => <table><tbody><tr><td>Cell</td></tr></tbody></table>;',
    'const B = () => <Table><tbody><tr><td>Cell</td></tr></tbody></Table>;',
    'const C = () => <table aria-label=""><tbody><tr><td>Cell</td></tr></tbody></table>;',
    'const D = () => <Table caption="   "><tbody><tr><td>Cell</td></tr></tbody></Table>;',
    'const E = () => <Table aria-labelledby={undefined}><tbody><tr><td>Cell</td></tr></tbody></Table>;',
  ];

  for (const code of invalidCases) {
    const messages = lintTsx(code);
    assert.equal(
      messages.length,
      1,
      `Expected 1 lint error for: ${code}, got ${JSON.stringify(messages)}`
    );
    assert.equal(messages[0].ruleId, 'custom-rules/require-accessible-table');
    assert.equal(messages[0].messageId, 'missingTableName');
  }
});

test('require-accessible-table rejects unscoped or invalidly scoped raw <th> elements', () => {
  const missingScopeCases = [
    'const A = () => <table aria-label="Sales"><thead><tr><th>Price</th></tr></thead></table>;',
    'const B = () => <table aria-label="Sales"><thead><tr><th scope={undefined}>Price</th></tr></thead></table>;',
  ];

  for (const code of missingScopeCases) {
    const messages = lintTsx(code);
    assert.equal(
      messages.length,
      1,
      `Expected 1 lint error for: ${code}, got ${JSON.stringify(messages)}`
    );
    assert.equal(messages[0].messageId, 'missingThScope');
  }

  const invalidScopeCases = [
    'const C = () => <table aria-label="Sales"><thead><tr><th scope="column">Price</th></tr></thead></table>;',
    'const D = () => <table aria-label="Sales"><thead><tr><th scope="">Price</th></tr></thead></table>;',
  ];

  for (const code of invalidScopeCases) {
    const messages = lintTsx(code);
    assert.equal(
      messages.length,
      1,
      `Expected 1 lint error for: ${code}, got ${JSON.stringify(messages)}`
    );
    assert.equal(messages[0].messageId, 'invalidThScope');
  }
});

test('require-accessible-table allows compliant tables, TableHead, SortableTableHead, and layout tables', () => {
  const validCases = [
    'const A = () => <table><caption>Monthly rates</caption><thead><tr><th scope="col">Item</th></tr></thead></table>;',
    'const B = () => <table aria-label="Sales"><thead><tr><th scope="col">Price</th></tr></thead><tbody><tr><th scope="row">Total</th></tr></tbody></table>;',
    'const C = () => <table aria-labelledby="heading-id"><thead><tr><th scope="colgroup">Group</th><th scope="rowgroup">RowGroup</th></tr></thead></table>;',
    'const D = () => <Table caption="Invoices"><thead><tr><TableHead>Invoice</TableHead><SortableTableHead>Date</SortableTableHead></tr></thead></Table>;',
    'const E = () => <Table><TableCaption className="sr-only">Users</TableCaption><thead><tr><TableHead>Name</TableHead></tr></thead></Table>;',
    'const F = () => <table role="presentation"><tbody><tr><td>Layout</td></tr></tbody></table>;',
    'const G = () => <Table role="none"><tbody><tr><td>Layout</td></tr></tbody></Table>;',
  ];

  for (const code of validCases) {
    const messages = lintTsx(code);
    assert.equal(
      messages.length,
      0,
      `Expected 0 lint errors for: ${code}, got ${JSON.stringify(messages)}`
    );
  }
});

test('TableHead defaults scope to "col" and preserves explicit caller overrides', () => {
  const defaultHtml = renderToStaticMarkup(
    React.createElement(
      Table,
      { caption: 'Valuation summary' },
      React.createElement(
        'thead',
        null,
        React.createElement(
          'tr',
          null,
          React.createElement(TableHead, null, 'Suburb'),
          React.createElement(TableHead, { scope: 'row' }, 'Row Header'),
          React.createElement(TableHead, { scope: 'colgroup' }, 'Col Group'),
          React.createElement(TableHead, { scope: 'rowgroup' }, 'Row Group')
        )
      )
    )
  );

  assert.match(defaultHtml, /<caption[^>]*class="[^"]*\bsr-only\b[^"]*"[^>]*>Valuation summary<\/caption>/);
  assert.match(defaultHtml, /<th scope="col"[^>]*>Suburb<\/th>/);
  assert.match(defaultHtml, /<th scope="row"[^>]*>Row Header<\/th>/);
  assert.match(defaultHtml, /<th scope="colgroup"[^>]*>Col Group<\/th>/);
  assert.match(defaultHtml, /<th scope="rowgroup"[^>]*>Row Group<\/th>/);
});

test('Table supports visible captions, wrapperClassName, and disableWrapper', () => {
  const wrappedHtml = renderToStaticMarkup(
    React.createElement(
      Table,
      { caption: 'Visible schedule', captionVisible: true, wrapperClassName: 'custom-wrap' },
      React.createElement('tbody', null)
    )
  );
  assert.match(wrappedHtml, /^<div class="[^"]*\bcustom-wrap\b[^"]*"><table/);
  assert.doesNotMatch(wrappedHtml, /<caption[^>]*\bsr-only\b/);
  assert.match(wrappedHtml, /<caption[^>]*>Visible schedule<\/caption>/);

  const unwrappedHtml = renderToStaticMarkup(
    React.createElement(
      Table,
      { disableWrapper: true, 'aria-label': 'Print table' },
      React.createElement('tbody', null)
    )
  );
  assert.match(unwrappedHtml, /^<table[^>]*aria-label="Print table"/);
});

test('require-accessible-table rejects unnamed or rowgroup-less role="grid" and <DataGrid> elements', () => {
  const unnamedGrid = lintTsx(
    'const A = () => <div role="grid"><div role="rowgroup"><div role="row"><div role="gridcell">X</div></div></div></div>;'
  );
  assert.equal(unnamedGrid.length, 1);
  assert.equal(unnamedGrid[0].messageId, 'missingGridName');

  const missingRowgroupGrid = lintTsx(
    'const B = () => <div role="grid" aria-label="Attributes"><div role="row"><div role="gridcell">X</div></div></div>;'
  );
  assert.equal(missingRowgroupGrid.length, 1);
  assert.equal(missingRowgroupGrid[0].messageId, 'missingGridRowgroup');

  const bothBrokenGrid = lintTsx(
    'const C = () => <div role="grid"><div role="row"><div role="gridcell">X</div></div></div>;'
  );
  assert.equal(bothBrokenGrid.length, 2);
  assert.deepEqual(
    bothBrokenGrid.map((m) => m.messageId).sort(),
    ['missingGridName', 'missingGridRowgroup']
  );

  const brokenDataGrid = lintTsx(
    'const D = () => <DataGrid rowCount={1} colCount={1}><div role="row"><div role="gridcell">X</div></div></DataGrid>;'
  );
  assert.equal(brokenDataGrid.length, 2);
  assert.deepEqual(
    brokenDataGrid.map((m) => m.messageId).sort(),
    ['missingGridName', 'missingGridRowgroup']
  );
});

test('require-accessible-table allows compliant role="grid" and <DataGrid> markup', () => {
  const validGridCases = [
    'const A = () => <div role="grid" aria-label="Attributes"><div role="rowgroup"><div role="row"><div role="gridcell">X</div></div></div></div>;',
    'const B = () => <div role="grid" aria-labelledby="grid-heading"><div role="rowgroup"><div role="row"><div role="gridcell">X</div></div></div></div>;',
    'const C = () => <table role="grid" aria-label="Roster"><thead><tr><th scope="col">Unit</th></tr></thead><tbody><tr><td role="gridcell">1</td></tr></tbody></table>;',
    'const D = () => <DataGrid aria-label="Attributes" rowCount={1} colCount={1}><DataGridRowGroup><DataGridRow rowIndex={0}><DataGridCell colIndex={0}>X</DataGridCell></DataGridRow></DataGridRowGroup></DataGrid>;',
  ];

  for (const code of validGridCases) {
    const messages = lintTsx(code);
    assert.equal(
      messages.length,
      0,
      `Expected 0 lint errors for: ${code}, got ${JSON.stringify(messages)}`
    );
  }
});
