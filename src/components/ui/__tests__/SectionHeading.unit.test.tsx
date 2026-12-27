/**
 * ============================================================
 * FILE: src/components/ui/__tests__/SectionHeading.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for HeadingLevelContext, HeadingSection, SectionHeading,
 *   and the shared DOM heading-sequence test helper.
 *
 * RESPONSIBILITIES:
 *   - Verify SectionHeading renders h1 at default root depth
 *   - Verify nested HeadingSection boundaries increment depth from h1 through h6
 *   - Verify depth clamps at h6 beyond 6 nested sections
 *   - Verify explicit `level` override on HeadingSection and `className` passthrough
 *   - Verify barrel re-exports from @/components/ui
 *   - Self-test validateDomHeadingHierarchy against missing h1 and skipped levels
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting the context-driven heading primitive.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-dom/server, jsdom
 *   - @/components/ui/SectionHeading, @/components/ui
 *   - ./headingHierarchyTestHelper
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial unit tests for SectionHeading and HeadingSection.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import {
  HeadingLevelContext,
  HeadingSection,
  SectionHeading,
  clampHeadingLevel,
} from '@/components/ui/SectionHeading';
import {
  HeadingLevelContext as BarrelHeadingLevelContext,
  HeadingSection as BarrelHeadingSection,
  SectionHeading as BarrelSectionHeading,
} from '@/components/ui';
import {
  assertValidDomHeadingHierarchy,
  extractDomHeadings,
  validateDomHeadingHierarchy,
} from './headingHierarchyTestHelper';

function parseHtml(html: string): Document {
  return new JSDOM(`<!doctype html><html><body>${html}</body></html>`).window.document;
}

describe('SectionHeading & HeadingSection', () => {
  it('is re-exported from the UI barrel index', () => {
    assert.equal(BarrelHeadingLevelContext, HeadingLevelContext);
    assert.equal(BarrelHeadingSection, HeadingSection);
    assert.equal(BarrelSectionHeading, SectionHeading);
  });

  it('increments heading depth from h1 through h6 and clamps at h6', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        'main',
        null,
        React.createElement(SectionHeading, { className: 'root-title' }, 'Level 1'),
        React.createElement(
          HeadingSection,
          null,
          React.createElement(SectionHeading, { className: 'lvl-2' }, 'Level 2'),
          React.createElement(
            HeadingSection,
            null,
            React.createElement(SectionHeading, null, 'Level 3'),
            React.createElement(
              HeadingSection,
              null,
              React.createElement(SectionHeading, null, 'Level 4'),
              React.createElement(
                HeadingSection,
                null,
                React.createElement(SectionHeading, null, 'Level 5'),
                React.createElement(
                  HeadingSection,
                  null,
                  React.createElement(SectionHeading, null, 'Level 6'),
                  React.createElement(
                    HeadingSection,
                    null,
                    React.createElement(SectionHeading, null, 'Clamped Level 7'),
                    React.createElement(
                      HeadingSection,
                      null,
                      React.createElement(SectionHeading, null, 'Clamped Level 8')
                    )
                  )
                )
              )
            )
          )
        )
      )
    );

    const doc = parseHtml(html);
    const headings = assertValidDomHeadingHierarchy(doc, 'Nested HeadingSection');
    assert.deepStrictEqual(
      headings.map((h) => h.tagName),
      ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'h6', 'h6']
    );
    assert.equal(doc.querySelector('h1')?.className, 'root-title');
    assert.equal(doc.querySelector('h2')?.className, 'lvl-2');
  });

  it('supports explicit level override on HeadingSection and clamps out-of-range values', () => {
    assert.equal(clampHeadingLevel(0), 1);
    assert.equal(clampHeadingLevel(-3), 1);
    assert.equal(clampHeadingLevel(7), 6);
    assert.equal(clampHeadingLevel(3.8), 3);

    const html = renderToStaticMarkup(
      React.createElement(
        HeadingSection,
        null,
        React.createElement(
          HeadingSection,
          { level: 1 },
          React.createElement(SectionHeading, { id: 'barrier-heading' }, 'Barrier Title'),
          React.createElement(
            HeadingSection,
            null,
            React.createElement(SectionHeading, null, 'Barrier Subtitle')
          )
        )
      )
    );

    const doc = parseHtml(html);
    const headings = assertValidDomHeadingHierarchy(doc, 'Explicit level={1}');
    assert.deepStrictEqual(
      headings.map((h) => ({ tagName: h.tagName, text: h.text })),
      [
        { tagName: 'h1', text: 'Barrier Title' },
        { tagName: 'h2', text: 'Barrier Subtitle' },
      ]
    );
    assert.equal(doc.getElementById('barrier-heading')?.tagName, 'H1');
  });

  it('validateDomHeadingHierarchy catches missing h1 and skipped levels', () => {
    const missingH1Doc = parseHtml('<div><h2>No Root Heading</h2></div>');
    const missingErrors = validateDomHeadingHierarchy(missingH1Doc, 'MissingH1');
    assert.ok(missingErrors.length > 0, 'must report missing h1');

    const skippedDoc = parseHtml('<div><h1>Root</h1><h3>Skipped H2</h3></div>');
    const skippedErrors = validateDomHeadingHierarchy(skippedDoc, 'SkipH1ToH3');
    assert.ok(skippedErrors.length > 0, 'must report h1 -> h3 skip');

    const emptyDoc = parseHtml('<div><p>No headings</p></div>');
    assert.deepStrictEqual(extractDomHeadings(emptyDoc), []);
    assert.ok(validateDomHeadingHierarchy(emptyDoc, 'Empty').length > 0);
  });
});
