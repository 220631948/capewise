/**
 * ============================================================
 * FILE: scripts/qa/verify-form-accessibility.test.mjs
 * PURPOSE:
 *   Positive- and negative-control tests for scripts/qa/verify-form-accessibility.mjs,
 *   plus a live repository scan asserting zero unlabeled form controls remain in src/.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  findUnlabeledFormControls,
  scanFormAccessibility,
} from './verify-form-accessibility.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('flags unlabeled native input, select, textarea, and UI Kit Input/Textarea', () => {
  const sample = `
    export function BadForm() {
      return (
        <div>
          <label>Name</label>
          <input type="text" placeholder="Name" />
          <select><option>A</option></select>
          <textarea />
          <Input placeholder="Email" />
          <Textarea placeholder="Notes" />
        </div>
      );
    }
  `;
  const findings = findUnlabeledFormControls(sample, 'src/example/BadForm.tsx');
  assert.strictEqual(findings.length, 5);
  assert.deepStrictEqual(
    findings.map((f) => f.tag),
    ['input', 'select', 'textarea', 'Input', 'Textarea']
  );
});

test('flags nested native control inside FormField when FormFieldControl is omitted', () => {
  const sample = `
    export function MissingSlot() {
      return (
        <FormField label="Radius">
          <div className="relative">
            <input type="number" />
          </div>
        </FormField>
      );
    }
  `;
  const findings = findUnlabeledFormControls(sample, 'src/example/MissingSlot.tsx');
  assert.strictEqual(findings.length, 1);
  assert.strictEqual(findings[0].tag, 'input');
});

test('accepts all valid labeling patterns and ignores type="hidden"', () => {
  const sample = `
    export function GoodForm({ id }: { id: string }) {
      return (
        <form>
          <input type="hidden" value="csrf" />
          <FormField label="Email"><Input type="email" /></FormField>
          <FormField label="Bio"><Textarea /></FormField>
          <FormField label="Notes"><textarea /></FormField>
          <FormField label="Radius">
            <div className="relative">
              <FormFieldControl>
                <input type="number" />
              </FormFieldControl>
            </div>
          </FormField>
          <FormField label="Zone">
            <FormFieldControl>
              <select><option>GR2</option></select>
            </FormFieldControl>
          </FormField>
          <label htmlFor="erf-num">Erf</label>
          <input id="erf-num" type="text" />
          <Label htmlFor={\`dyn-\${id}\`}>Dynamic</Label>
          <textarea id={\`dyn-\${id}\`} />
          <label>
            <input type="checkbox" /> Accept
          </label>
          <input type="search" aria-label="Search parcels" />
          <Input aria-labelledby="heading-id" />
        </form>
      );
    }
  `;
  const findings = findUnlabeledFormControls(sample, 'src/example/GoodForm.tsx');
  assert.deepStrictEqual(findings, []);
});

test('repository scan reports zero unlabeled form controls in src/', () => {
  const { filesScanned, findings } = scanFormAccessibility(REPO_ROOT);
  assert.ok(filesScanned > 50, `Expected to scan >50 TSX files, got ${filesScanned}`);
  assert.deepStrictEqual(
    findings,
    [],
    `Expected 0 unlabeled form controls, found ${findings.length}: ${JSON.stringify(findings.slice(0, 5))}`
  );
});
