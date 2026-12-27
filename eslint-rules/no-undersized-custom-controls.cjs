/**
 * ============================================================
 * FILE: eslint-rules/no-undersized-custom-controls.cjs
 * PURPOSE:
 *   Static accessibility regression rule enforcing WCAG 2.2 SC 2.5.8
 *   Target Size (Minimum) (24x24 CSS px) by blocking author-sized raw
 *   checkboxes below 24px and hand-rolled switch pill buttons.
 *
 * RESPONSIBILITIES:
 *   - Flag raw `<input type="checkbox">` elements (bare, un-dimensioned, or
 *     author-sized below 24px) unless wrapped in a >=24px padded/sized <label>
 *     or carrying explicit >=24px min-w/min-h classes.
 *   - Flag hand-rolled `<button role="switch">` (outside shared UI primitives)
 *     and pill-shaped toggle `<button>` elements with sub-24px heights
 *     (e.g. `w-8 h-4 rounded-full`, `w-9 h-5 rounded-full`).
 *
 * ARCHITECTURE ROLE:
 *   Registered in eslint-rules/index.cjs and enforced as an error in
 *   eslint.config.js for src/**\/*.{ts,tsx}. Verified by
 *   scripts/qa/verify-target-size-guardrails.test.mjs.
 * ============================================================
 */

const SUB_24_TAILWIND_DIM_RE =
  /(?:^|\s)(?:w|h|size)-(?:0|0\.5|1|1\.5|2|2\.5|3|3\.5|4|4\.5|5|5\.5)(?=\s|$)/;
const SUB_24_ARBITRARY_DIM_RE =
  /(?:^|\s)(?:w|h|size)-\[(\d+(?:\.\d+)?)px\](?=\s|$)/g;

const PILL_HEIGHT_SUB_24_RE =
  /(?:^|\s)h-(?:3|3\.5|4|4\.5|5|5\.5)(?=\s|$)/;
const PILL_WIDTH_RE =
  /(?:^|\s)w-(?:6|7|8|9|10|11|12)(?=\s|$)/;
const ROUNDED_FULL_RE = /(?:^|\s)rounded-full(?=\s|$)/;

const LABEL_PROVIDES_24PX_RE =
  /(?:^|\s)(?:min-h-(?:6|7|8|9|10|11|12|\[(?:2[4-9]|[3-9]\d|\d{3,})px\])|h-(?:6|7|8|9|10|11|12|\[(?:2[4-9]|[3-9]\d|\d{3,})px\])|p-(?:2|2\.5|3|3\.5|4|5|6)|py-(?:1\.5|2|2\.5|3|3\.5|4|5|6))(?=\s|$)/;

const SELF_MIN_24_W_RE =
  /(?:^|\s)(?:min-w|w|size)-(?:6|7|8|9|10|11|12|\[(?:2[4-9]|[3-9]\d|\d{3,})px\])(?=\s|$)/;
const SELF_MIN_24_H_RE =
  /(?:^|\s)(?:min-h|h|size)-(?:6|7|8|9|10|11|12|\[(?:2[4-9]|[3-9]\d|\d{3,})px\])(?=\s|$)/;

function getAttr(attributes, attrName) {
  return attributes.find(
    (attr) =>
      attr.type === 'JSXAttribute' &&
      attr.name &&
      attr.name.type === 'JSXIdentifier' &&
      attr.name.name === attrName
  );
}

function getStringAttrValue(attr) {
  if (!attr || !attr.value) return null;
  if (attr.value.type === 'Literal' && typeof attr.value.value === 'string') {
    return attr.value.value;
  }
  if (attr.value.type === 'JSXExpressionContainer') {
    return extractStaticStrings(attr.value.expression).join(' ');
  }
  return null;
}

function extractStaticStrings(expr) {
  if (!expr) return [];
  if (expr.type === 'Literal' && typeof expr.value === 'string') {
    return [expr.value];
  }
  if (expr.type === 'TemplateLiteral') {
    const parts = [];
    for (const q of expr.quasis) {
      if (q.value && q.value.cooked) parts.push(q.value.cooked);
    }
    for (const e of expr.expressions) {
      parts.push(...extractStaticStrings(e));
    }
    return parts;
  }
  if (expr.type === 'CallExpression') {
    const parts = [];
    for (const arg of expr.arguments) {
      parts.push(...extractStaticStrings(arg));
    }
    return parts;
  }
  if (expr.type === 'ConditionalExpression') {
    return [
      ...extractStaticStrings(expr.consequent),
      ...extractStaticStrings(expr.alternate),
    ];
  }
  if (expr.type === 'LogicalExpression') {
    return [
      ...extractStaticStrings(expr.left),
      ...extractStaticStrings(expr.right),
    ];
  }
  return [];
}

function hasSelf24MinSize(classStr) {
  if (!classStr) return false;
  return SELF_MIN_24_W_RE.test(classStr) && SELF_MIN_24_H_RE.test(classStr);
}

function hasSub24Dimension(classStr) {
  if (!classStr) return false;
  if (hasSelf24MinSize(classStr)) {
    return false;
  }
  if (SUB_24_TAILWIND_DIM_RE.test(classStr)) {
    return true;
  }
  SUB_24_ARBITRARY_DIM_RE.lastIndex = 0;
  let match;
  while ((match = SUB_24_ARBITRARY_DIM_RE.exec(classStr)) !== null) {
    const px = Number.parseFloat(match[1]);
    if (Number.isFinite(px) && px < 24) {
      return true;
    }
  }
  return false;
}

function hasSufficientWrappingLabel(openingNode) {
  let curr = openingNode.parent;
  while (curr) {
    if (
      curr.type === 'JSXElement' &&
      curr.openingElement &&
      curr.openingElement.name &&
      curr.openingElement.name.type === 'JSXIdentifier' &&
      curr.openingElement.name.name === 'label'
    ) {
      const labelClass = getStringAttrValue(
        getAttr(curr.openingElement.attributes, 'className')
      );
      if (labelClass && LABEL_PROVIDES_24PX_RE.test(labelClass)) {
        return true;
      }
      return false;
    }
    curr = curr.parent;
  }
  return false;
}

function isAllowedSwitchPrimitiveFile(filename) {
  if (!filename) return false;
  const normalized = filename.replace(/\\/g, '/');
  return (
    normalized.endsWith('/src/components/ui/Switch.tsx') ||
    normalized.endsWith('/src/components/ui/PermissionToggle.tsx')
  );
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow author-sized raw checkboxes below 24px and hand-rolled switch pill buttons to satisfy WCAG 2.2 SC 2.5.8.',
      category: 'Accessibility',
      recommended: true,
    },
    messages: {
      undersizedRawCheckbox:
        'Raw <input type="checkbox"> without a >=24px wrapping <label> or explicit >=24px min-w-6 min-h-6 sizing risks violating WCAG 2.2 SC 2.5.8. Use the shared Checkbox primitive from @/components/ui/Checkbox (24x24px) or wrap inside a >=24px <label>.',
      handRolledSwitchPill:
        'Hand-rolled switch pill <button> bypasses the shared Switch primitive and risks WCAG 2.2 SC 2.5.8 / ARIA switch regressions. Use Switch from @/components/ui/Switch (44x24px).',
    },
    schema: [],
  },
  create(context) {
    const filename = context.filename || context.getFilename?.() || '';

    return {
      JSXOpeningElement(node) {
        if (!node.name || node.name.type !== 'JSXIdentifier') return;
        const tagName = node.name.name;

        if (tagName === 'input') {
          const typeVal = getStringAttrValue(getAttr(node.attributes, 'type'));
          if (typeVal !== 'checkbox') return;

          const classAttr = getAttr(node.attributes, 'className');
          const classStr = getStringAttrValue(classAttr);
          if (hasSelf24MinSize(classStr) && !hasSub24Dimension(classStr)) return;
          if (hasSufficientWrappingLabel(node)) return;

          context.report({
            node: classAttr || node,
            messageId: 'undersizedRawCheckbox',
          });
          return;
        }

        if (tagName === 'button') {
          if (isAllowedSwitchPrimitiveFile(filename)) return;

          const roleAttr = getAttr(node.attributes, 'role');
          const roleVal = getStringAttrValue(roleAttr);
          if (roleVal === 'switch') {
            context.report({
              node: roleAttr || node,
              messageId: 'handRolledSwitchPill',
            });
            return;
          }

          const classAttr = getAttr(node.attributes, 'className');
          const classStr = getStringAttrValue(classAttr);
          if (
            classStr &&
            ROUNDED_FULL_RE.test(classStr) &&
            PILL_HEIGHT_SUB_24_RE.test(classStr) &&
            PILL_WIDTH_RE.test(classStr)
          ) {
            context.report({
              node: classAttr || node,
              messageId: 'handRolledSwitchPill',
            });
          }
        }
      },
    };
  },
};
