/**
 * ============================================================
 * FILE: src/components/ui/__tests__/headingHierarchyTestHelper.ts
 * PURPOSE:
 *   Shared DOM heading-sequence test helper for mounted unit tests.
 *   Inspects rendered native `<h1>`–`<h6>` elements in document order and
 *   asserts WCAG 2.2 SC 1.3.1 (Technique G141) outline validity: at least
 *   one `<h1>`, first heading is `<h1>`, and zero skipped heading levels.
 *
 * RESPONSIBILITIES:
 *   - Extract rendered `h1`–`h6` headings with level, tagName, and trimmed text
 *   - Validate heading sequence and return structured error messages
 *   - Provide `assertValidDomHeadingHierarchy` for mounted JSDOM unit tests
 *
 * ARCHITECTURE ROLE:
 *   Shared test utility consumed by `SectionHeading.unit.test.tsx` and
 *   `ConditionalHeadingHierarchy.unit.test.tsx`.
 *
 * KEY ELEMENTS:
 *   - extractDomHeadings()
 *   - validateDomHeadingHierarchy()
 *   - assertValidDomHeadingHierarchy()
 *
 * DEPENDENCIES:
 *   - node:assert/strict
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created shared DOM heading-sequence helper.
 * ============================================================
 */

import assert from 'node:assert/strict';

export interface DomHeadingEntry {
  level: number;
  tagName: string;
  text: string;
}

/**
 * Extracts all native HTML headings (`h1`–`h6`) in DOM order from a root node.
 */
export function extractDomHeadings(root: ParentNode): DomHeadingEntry[] {
  const nodes = root.querySelectorAll('h1, h2, h3, h4, h5, h6');
  return Array.from(nodes).map((el) => {
    const tagName = el.tagName.toLowerCase();
    return {
      level: Number(tagName.slice(1)),
      tagName,
      text: (el.textContent ?? '').replace(/\s+/g, ' ').trim(),
    };
  });
}

/**
 * Validates that a mounted DOM tree contains an `<h1>`, begins its heading
 * outline at `<h1>`, and never skips a heading level (`next <= prev + 1`).
 */
export function validateDomHeadingHierarchy(
  root: ParentNode,
  label = 'DOM'
): string[] {
  const headings = extractDomHeadings(root);
  const errors: string[] = [];

  if (headings.length === 0) {
    errors.push(`${label}: expected at least one <h1> heading, found none`);
    return errors;
  }

  if (!headings.some((h) => h.level === 1)) {
    const summary = headings.map((h) => `<${h.tagName}> "${h.text}"`).join(', ');
    errors.push(`${label}: missing <h1> heading (found: ${summary})`);
    return errors;
  }

  let prevLevel = 0;
  for (const h of headings) {
    if (prevLevel === 0) {
      if (h.level !== 1) {
        errors.push(
          `${label}: first heading must be <h1>, found <${h.tagName}> "${h.text}"`
        );
      }
      prevLevel = h.level;
      continue;
    }

    if (h.level > prevLevel + 1) {
      errors.push(
        `${label}: skipped heading level from <h${prevLevel}> to <${h.tagName}> "${h.text}"`
      );
    }
    prevLevel = h.level;
  }

  return errors;
}

/**
 * Asserts that `root` renders a valid sequential heading outline starting with `<h1>`.
 * Returns the extracted headings for additional caller assertions.
 */
export function assertValidDomHeadingHierarchy(
  root: ParentNode,
  label = 'DOM'
): DomHeadingEntry[] {
  const headings = extractDomHeadings(root);
  const errors = validateDomHeadingHierarchy(root, label);
  const outline = headings.map((h) => `${h.tagName}("${h.text}")`).join(' -> ');
  assert.deepStrictEqual(
    errors,
    [],
    `${errors.join('\n')}\nRendered outline: ${outline || '(none)'}`
  );
  return headings;
}
