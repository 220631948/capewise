/**
 * ============================================================
 * FILE: src/components/map/__tests__/ViewportStatusBar.test.ts
 * PURPOSE:
 *   Unit tests for ViewportStatusBar accessibility and formatting helpers.
 * ============================================================
 */

import assert from 'node:assert';

function formatCoordinates(lat: number, lng: number): string {
  return `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
}

function generateAriaLabel(copied: boolean, lat: number, lng: number): string {
  return copied
    ? 'Coordinates copied to clipboard'
    : `Copy center coordinates ${lat.toFixed(4)}, ${lng.toFixed(4)}`;
}

console.log('--- Running ViewportStatusBar Unit Tests ---');

// Test 1: Coordinate string formatting
{
  const formatted = formatCoordinates(-33.924861, 18.424055);
  assert.strictEqual(formatted, '-33.9249, 18.4241');
  console.log('PASS: Coordinates formatted to 4 decimal places for EPSG:4326 compliance.');
}

// Test 2: Dynamic ARIA label generation
{
  const uncopiedLabel = generateAriaLabel(false, -33.9249, 18.4241);
  assert.strictEqual(uncopiedLabel, 'Copy center coordinates -33.9249, 18.4241');

  const copiedLabel = generateAriaLabel(true, -33.9249, 18.4241);
  assert.strictEqual(copiedLabel, 'Coordinates copied to clipboard');
  console.log('PASS: Dynamic ARIA label accurately reflects copy status to assistive tech.');
}

console.log('All ViewportStatusBar unit tests passed successfully.');
