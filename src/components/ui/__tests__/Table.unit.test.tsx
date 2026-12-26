/**
 * ============================================================
 * FILE: src/components/ui/__tests__/Table.unit.test.tsx
 * PURPOSE:
 *   Unit tests for TableHead default scope="col" and caller override
 *   behavior in src/components/ui/Table.tsx.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell, TableCaption } from '../Table';

describe('TableHead accessibility defaults', () => {
  it('defaults scope to "col" when no scope prop is provided', () => {
    const html = renderToStaticMarkup(
      <Table>
        <TableCaption className="sr-only">Sample data</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>Metric</TableHead>
            <TableHead>Value</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>Parcels</TableCell>
            <TableCell>42</TableCell>
          </TableRow>
        </TableBody>
      </Table>
    );

    const thTags = html.match(/<th\b[^>]*>/g) ?? [];
    assert.equal(thTags.length, 2, 'Expected two <th> elements');
    for (const tag of thTags) {
      assert.match(tag, /\bscope="col"/, `Expected default scope="col" on ${tag}`);
    }
  });

  it('preserves an explicit caller scope override such as scope="row"', () => {
    const html = renderToStaticMarkup(
      <Table caption="Summary totals">
        <TableBody>
          <TableRow>
            <TableHead scope="row">Total</TableHead>
            <TableCell>R 1,250,000</TableCell>
          </TableRow>
        </TableBody>
      </Table>
    );

    assert.match(html, /<th\b[^>]*\bscope="row"[^>]*>Total<\/th>/);
  });
});
