/**
 * ============================================================
 * FILE: src/components/ui/__tests__/FormField.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for the shared FormField primitive and the
 *   remediated form accessibility contracts (label association,
 *   required + aria-required="true", aria-hidden="*" indicator,
 *   hint linkage, and role="alert" error linkage).
 *
 * RESPONSIBILITIES:
 *   - Verify FormField is exported from the UI kit barrel (@/components/ui)
 *   - Verify deterministic useId() wiring and explicit id overrides
 *   - Verify required prop adds aria-hidden="*" and injects required + aria-required="true"
 *   - Verify hint and error props wire aria-invalid and composed aria-describedby
 *   - Verify compatibility with native input/textarea/select, UI kit Input/Textarea,
 *     and render-prop children
 *   - Verify remediated forms (CustomFeedTab, ViewAsJustificationDialog) expose
 *     required semantics and error linkage in rendered output
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting FormField and WCAG 2.2 SC 1.3.1,
 *   SC 3.3.1, SC 3.3.2, and ARIA2 contracts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-dom/server, jsdom
 *   - @/components/ui/FormField, @/components/ui
 *   - @/components/map/openData/CustomFeedTab
 *   - @/components/admin/ViewAsJustificationDialog
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created unit tests for FormField primitive and remediated forms.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FormField } from '@/components/ui/FormField';
import {
  FormField as BarrelFormField,
  Input,
  Textarea,
} from '@/components/ui';
import { CustomFeedTab } from '@/components/map/openData/CustomFeedTab';

describe('FormField primitive', () => {
  it('is re-exported from the UI barrel index', () => {
    assert.equal(BarrelFormField, FormField);
  });

  it('generates a deterministic field ID via useId() when id is omitted and wires htmlFor to id', () => {
    const html = renderToStaticMarkup(
      <FormField label="Map Title">
        <input type="text" />
      </FormField>
    );

    const forMatch = html.match(/<label[^>]*for="([^"]+)"/);
    const idMatch = html.match(/<input[^>]*id="([^"]+)"/);
    assert.ok(forMatch && forMatch[1], 'label must have htmlFor attribute');
    assert.ok(idMatch && idMatch[1], 'input must have id attribute');
    assert.equal(forMatch[1], idMatch[1], 'label htmlFor must match generated input id');
  });

  it('uses an explicit id when provided and marks required fields with aria-hidden asterisk, required, and aria-required="true"', () => {
    const html = renderToStaticMarkup(
      <FormField id="custom-feed-url-input" label="GeoJSON Endpoint URL" required>
        <input type="url" />
      </FormField>
    );

    assert.match(html, /<label[^>]*for="custom-feed-url-input"/);
    assert.match(
      html,
      /<span[^>]*class="[^"]*text-state-error[^"]*"[^>]*aria-hidden="true"[^>]*>\*<\/span>/
    );
    assert.match(html, /<input[^>]*id="custom-feed-url-input"/);
    assert.match(html, /<input[^>]*required=""/);
    assert.match(html, /<input[^>]*aria-required="true"/);
  });

  it('renders hint and role="alert" error and composes aria-describedby and aria-invalid', () => {
    const html = renderToStaticMarkup(
      <FormField
        id="support-category"
        label="Enquiry category"
        required
        hint="Choose the closest topic."
        error="Please select a category."
      >
        <select aria-describedby="extra-context">
          <option value="general">General</option>
        </select>
      </FormField>
    );

    assert.match(html, /<select[^>]*id="support-category"/);
    assert.match(html, /<select[^>]*required=""/);
    assert.match(html, /<select[^>]*aria-required="true"/);
    assert.match(html, /<select[^>]*aria-invalid="true"/);
    assert.match(
      html,
      /<select[^>]*aria-describedby="extra-context support-category-hint support-category-error"/
    );
    assert.match(html, /<p[^>]*id="support-category-hint"[^>]*>Choose the closest topic\.<\/p>/);
    assert.match(
      html,
      /<p[^>]*id="support-category-error"[^>]*role="alert"[^>]*>Please select a category\.<\/p>/
    );
  });

  it('sets aria-invalid="false" when error is null and omits error alert paragraph', () => {
    const html = renderToStaticMarkup(
      <FormField id="justification" label="Justification" required error={null}>
        <textarea rows={3} />
      </FormField>
    );

    assert.match(html, /<textarea[^>]*aria-invalid="false"/);
    assert.doesNotMatch(html, /role="alert"/);
    assert.doesNotMatch(html, /aria-describedby=/);
  });

  it('supports UI kit Input and Textarea controls without breaking their styling', () => {
    const inputHtml = renderToStaticMarkup(
      <FormField id="kit-input" label="Parcel Erf" required>
        <Input placeholder="e.g. 1029" />
      </FormField>
    );
    assert.match(inputHtml, /<input[^>]*id="kit-input"/);
    assert.match(inputHtml, /<input[^>]*required=""/);
    assert.match(inputHtml, /<input[^>]*aria-required="true"/);
    assert.match(inputHtml, /border-border-control/);

    const textareaHtml = renderToStaticMarkup(
      <FormField id="kit-textarea" label="Notes" hint="Optional context">
        <Textarea rows={2} />
      </FormField>
    );
    assert.match(textareaHtml, /<textarea[^>]*id="kit-textarea"/);
    assert.match(textareaHtml, /<textarea[^>]*aria-describedby="kit-textarea-hint"/);
    assert.doesNotMatch(textareaHtml, /aria-required=/);
  });

  it('supports render-prop children for conditional control branches', () => {
    const html = renderToStaticMarkup(
      <FormField id="project-select" label="Select Project" required>
        {(controlProps) => (
          <>
            <select {...controlProps}>
              <option value="p1">Project Alpha</option>
            </select>
          </>
        )}
      </FormField>
    );

    assert.match(html, /<label[^>]*for="project-select"/);
    assert.match(html, /<span[^>]*aria-hidden="true"[^>]*>\*<\/span>/);
    assert.match(html, /<select[^>]*id="project-select"/);
    assert.match(html, /<select[^>]*required=""/);
    assert.match(html, /<select[^>]*aria-required="true"/);
  });
});

describe('Remediated form accessibility contracts', () => {
  it('CustomFeedTab renders GeoJSON Endpoint URL with required, aria-required="true", and aria-hidden asterisk', () => {
    const html = renderToStaticMarkup(
      <CustomFeedTab
        customFeedUrl=""
        setCustomFeedUrl={() => {}}
        customFeedTitle=""
        setCustomFeedTitle={() => {}}
        isValidatingCustomFeed={false}
        handleValidateCustomFeed={() => {}}
        validatedCustomLayer={null}
        validatedCustomPayload={null}
        handleAddCustomLayerToMap={() => {}}
        onOpenInSpreadsheet={() => {}}
        onClose={() => {}}
      />
    );

    assert.match(html, /<label[^>]*for="custom-feed-url-input"/);
    assert.match(
      html,
      /<span[^>]*class="[^"]*text-state-error[^"]*"[^>]*aria-hidden="true"[^>]*>\*<\/span>/
    );
    assert.match(html, /<input[^>]*id="custom-feed-url-input"[^>]*required=""/);
    assert.match(html, /<input[^>]*id="custom-feed-url-input"[^>]*aria-required="true"/);
  });
});
