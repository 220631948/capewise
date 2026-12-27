/**
 * ============================================================
 * FILE: eslint-rules/no-undersized-custom-controls.cjs
 * PURPOSE:
 *   Static accessibility regression rule enforcing WCAG 2.2 SC 2.5.8
 *   Target Size (Minimum) (24x24 CSS px) across raw checkboxes, hand-rolled
 *   switches, compact icon-only buttons, and sub-24px compact buttons.
 *
 * RESPONSIBILITIES:
 *   - Flag raw `<input type="checkbox">` (whether author-sized below 24px or
 *     un-dimensioned) unless wrapped in a >=24px padded/sized <label> or
 *     carrying explicit >=24px min-w/min-h classes.
 *   - Flag hand-rolled `<button role="switch">` (outside shared UI primitives)
 *     and pill-shaped toggle `<button>` elements with sub-24px heights
 *     (e.g. `w-8 h-4 rounded-full`, `w-9 h-5 rounded-full`).
 *   - Flag compact icon-only `<button>` elements lacking >=24x24px sizing
 *     (requiring shared `<IconButton size="compact">` or explicit >=24x24px).
 *   - Flag compact pill/text `<button>` elements lacking >=24px height
 *     (requiring `min-h-6` / `target-min-24`), while exempting true
 *     inline-sentence triggers allowed under WCAG 2.2 SC 2.5.8 Inline exception.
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
const SUB_24_HEIGHT_TAILWIND_RE =
  /(?:^|\s)(?:h|size)-(?:0|0\.5|1|1\.5|2|2\.5|3|3\.5|4|4\.5|5|5\.5)(?=\s|$)/;
const SUB_24_HEIGHT_ARBITRARY_RE =
  /(?:^|\s)(?:h|size)-\[(\d+(?:\.\d+)?)px\](?=\s|$)/g;

const PILL_HEIGHT_SUB_24_RE =
  /(?:^|\s)h-(?:3|3\.5|4|4\.5|5|5\.5)(?=\s|$)/;
const PILL_WIDTH_RE =
  /(?:^|\s)w-(?:6|7|8|9|10|11|12)(?=\s|$)/;
const ROUNDED_FULL_RE = /(?:^|\s)rounded-full(?=\s|$)/;

const LABEL_PROVIDES_24PX_RE =
  /(?:^|\s)(?:min-h-(?:6|7|8|9|10|11|12|\[(?:2[4-9]|[3-9]\d|\d{3,})px\])|h-(?:6|7|8|9|10|11|12|\[(?:2[4-9]|[3-9]\d|\d{3,})px\])|p-(?:2|2\.5|3|3\.5|4|5|6)|py-(?:1\.5|2|2\.5|3|3\.5|4|5|6))(?=\s|$)/;

const SELF_MIN_24_W_RE =
  /(?:^|\s)(?:min-w|w|size)-(?:6|7|8|9|10|11|12|full|\[(?:2[4-9]|[3-9]\d|\d{3,})px\])(?=\s|$)/;
const SELF_MIN_24_H_RE =
  /(?:^|\s)(?:min-h|h|size)-(?:6|7|8|9|10|11|12|full|\[(?:2[4-9]|[3-9]\d|\d{3,})px\])(?=\s|$)/;
const HIDDEN_OR_SR_ONLY_RE = /(?:^|\s)(?:sr-only|hidden)(?=\s|$)/;
const TARGET_MIN_24_RE = /(?:^|\s)target-min-24(?=\s|$)/;
const STRETCHED_LINK_RE = /(?:^|\s)after:inset-0(?=\s|$)/;

const SUFFICIENT_BTN_H_RE =
  /(?:^|\s)(?:target-min-24|after:inset-0|min-h-(?:6|7|8|9|10|11|12|\[(?:2[4-9]|[3-9]\d|\d{3,})px\])|h-(?:6|7|8|9|10|11|12|full|\[(?:2[4-9]|[3-9]\d|\d{3,})px\])|size-(?:6|7|8|9|10|11|12|full|\[(?:2[4-9]|[3-9]\d|\d{3,})px\])|py-(?:1\.5|2|2\.5|3|3\.5|4|5|6)|p-(?:1\.5|2|2\.5|3|3\.5|4|5|6))(?=\s|$)/;
const SUFFICIENT_ICON_PAD_H_RE =
  /(?:^|\s)(?:p|py)-(?:2|2\.5|3|3\.5|4|5|6)(?=\s|$)/;
const SUFFICIENT_ICON_PAD_W_RE =
  /(?:^|\s)(?:p|px)-(?:2|2\.5|3|3\.5|4|5|6)(?=\s|$)/;

const TINY_PAD_RE = /(?:^|\s)(?:p-0|p-0\.5|py-0|py-0\.5)(?=\s|$)/;
const COMPACT_PAD_1_RE = /(?:^|\s)(?:p-1|py-1)(?=\s|$)/;
const ANY_PAD_Y_RE = /(?:^|\s)(?:p|py|pt|pb)-(?:[0-9.]+|\[[^\]]+\])(?=\s|$)/;
const SUB_12PX_TEXT_RE = /(?:^|\s)text-\[(?:[0-9]|1[01])(?:\.\d+)?px\](?=\s|$)/;
const SMALL_TEXT_RE = /(?:^|\s)text-(?:xs|\[(?:[0-9]|1[01])(?:\.\d+)?px\])(?=\s|$)/;
const LEADING_TIGHT_RE = /(?:^|\s)leading-(?:none|tight)(?=\s|$)/;

const BLOCK_CHILD_TAGS = new Set([
  'div',
  'p',
  'img',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'section',
  'article',
  'ul',
  'ol',
  'table',
]);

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

function hasSelf24Dimensions(classStr) {
  if (!classStr) return false;
  return SELF_MIN_24_W_RE.test(classStr) && SELF_MIN_24_H_RE.test(classStr);
}

function hasSub24Height(classStr) {
  if (!classStr) return false;
  if (SUFFICIENT_BTN_H_RE.test(classStr)) return false;
  if (SUB_24_HEIGHT_TAILWIND_RE.test(classStr)) return true;
  SUB_24_HEIGHT_ARBITRARY_RE.lastIndex = 0;
  let match;
  while ((match = SUB_24_HEIGHT_ARBITRARY_RE.exec(classStr)) !== null) {
    const px = Number.parseFloat(match[1]);
    if (Number.isFinite(px) && px < 24) return true;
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

function isAllowedPrimitiveFile(filename) {
  if (!filename) return false;
  const normalized = filename.replace(/\\/g, '/');
  return (
    normalized.endsWith('/src/components/ui/Switch.tsx') ||
    normalized.endsWith('/src/components/ui/PermissionToggle.tsx') ||
    normalized.endsWith('/src/components/ui/IconButton.tsx') ||
    normalized.endsWith('/src/components/ui/Button.tsx')
  );
}

function isIconJsxNode(node) {
  if (!node) return false;
  if (node.type === 'JSXElement') {
    const name = node.openingElement?.name;
    if (name && name.type === 'JSXIdentifier') {
      return name.name === 'svg' || /^[A-Z]/.test(name.name);
    }
    if (name && name.type === 'JSXMemberExpression') {
      return true;
    }
    return false;
  }
  if (node.type === 'JSXExpressionContainer') {
    const expr = node.expression;
    if (expr && expr.type === 'ConditionalExpression') {
      const c = expr.consequent;
      const a = expr.alternate;
      const cOk = isIconJsxNode(c) || (c.type === 'Literal' && c.value === null);
      const aOk = isIconJsxNode(a) || (a.type === 'Literal' && a.value === null);
      return cOk && aOk && (isIconJsxNode(c) || isIconJsxNode(a));
    }
  }
  return false;
}

function isIconOnlyButton(openingNode) {
  const jsxEl = openingNode.parent;
  if (!jsxEl || jsxEl.type !== 'JSXElement' || !Array.isArray(jsxEl.children)) {
    return false;
  }
  const nonEmpty = jsxEl.children.filter(
    (c) => !(c.type === 'JSXText' && c.value.trim() === '')
  );
  return nonEmpty.length === 1 && isIconJsxNode(nonEmpty[0]);
}

function hasBlockChildren(openingNode) {
  const jsxEl = openingNode.parent;
  if (!jsxEl || jsxEl.type !== 'JSXElement' || !Array.isArray(jsxEl.children)) {
    return false;
  }
  return jsxEl.children.some(
    (c) =>
      c.type === 'JSXElement' &&
      c.openingElement?.name?.type === 'JSXIdentifier' &&
      BLOCK_CHILD_TAGS.has(c.openingElement.name.name)
  );
}

function hasSufficientIconButtonSize(classStr) {
  if (!classStr) return false;
  if (TARGET_MIN_24_RE.test(classStr) || STRETCHED_LINK_RE.test(classStr)) {
    return true;
  }
  const hasH = SELF_MIN_24_H_RE.test(classStr) || SUFFICIENT_ICON_PAD_H_RE.test(classStr);
  const hasW = SELF_MIN_24_W_RE.test(classStr) || SUFFICIENT_ICON_PAD_W_RE.test(classStr);
  return hasH && hasW;
}

function isInlineSentenceTrigger(openingNode) {
  const jsxEl = openingNode.parent;
  if (!jsxEl || jsxEl.type !== 'JSXElement') return false;
  let curr = jsxEl.parent;
  while (curr) {
    if (curr.type === 'JSXElement') {
      const tag = curr.openingElement?.name?.type === 'JSXIdentifier'
        ? curr.openingElement.name.name
        : null;
      if (tag === 'p' || tag === 'li' || tag === 'blockquote' || tag === 'dd') {
        const hasProseText = (curr.children || []).some(
          (c) => c !== jsxEl && c.type === 'JSXText' && c.value.trim().length > 0
        );
        if (hasProseText) return true;
      }
      if (tag !== 'span' && tag !== 'strong' && tag !== 'em') {
        break;
      }
    }
    curr = curr.parent;
  }
  return false;
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow undersized raw checkboxes, hand-rolled switch pills, compact icon-only buttons, and sub-24px compact buttons to satisfy WCAG 2.2 SC 2.5.8.',
      category: 'Accessibility',
      recommended: true,
    },
    messages: {
      undersizedRawCheckbox:
        'Raw <input type="checkbox"> lacks a guaranteed 24x24px target size (WCAG 2.2 SC 2.5.8). Use the shared Checkbox primitive from @/components/ui/Checkbox (24x24px) or wrap inside a >=24px <label>.',
      handRolledSwitchPill:
        'Hand-rolled switch pill <button> bypasses the shared Switch primitive and risks WCAG 2.2 SC 2.5.8 / ARIA switch regressions. Use Switch from @/components/ui/Switch (44x24px).',
      undersizedIconButton:
        'Compact icon-only <button> lacks a guaranteed 24x24px target size (WCAG 2.2 SC 2.5.8). Use <IconButton size="compact"> from @/components/ui/IconButton or add min-h-6 min-w-6 / target-min-24.',
      undersizedCompactButton:
        'Compact <button> may render below 24px height and violate WCAG 2.2 SC 2.5.8. Add min-h-6 (WCAG Technique C42) or target-min-24.',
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
          const classStr = getStringAttrValue(classAttr) || '';
          if (HIDDEN_OR_SR_ONLY_RE.test(classStr)) return;
          if (hasSelf24Dimensions(classStr)) return;
          if (hasSufficientWrappingLabel(node)) return;

          context.report({
            node: classAttr || node,
            messageId: 'undersizedRawCheckbox',
          });
          return;
        }

        if (tagName === 'button') {
          if (isAllowedPrimitiveFile(filename)) return;

          const roleAttr = getAttr(node.attributes, 'role');
          const roleVal = getStringAttrValue(roleAttr);
          if (roleVal === 'switch') {
            context.report({
              node: roleAttr || node,
              messageId: 'handRolledSwitchPill',
            });
            return;
          }
          if (roleVal === 'separator') return;

          const classAttr = getAttr(node.attributes, 'className');
          const classStr = getStringAttrValue(classAttr) || '';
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
            return;
          }

          if (isIconOnlyButton(node)) {
            if (!hasSufficientIconButtonSize(classStr)) {
              context.report({
                node: classAttr || node,
                messageId: 'undersizedIconButton',
              });
            }
            return;
          }

          if (SUFFICIENT_BTN_H_RE.test(classStr)) return;
          if (isInlineSentenceTrigger(node)) return;

          if (hasSub24Height(classStr)) {
            context.report({
              node: classAttr || node,
              messageId: 'undersizedCompactButton',
            });
            return;
          }

          const hasTinyPad = TINY_PAD_RE.test(classStr);
          const hasSub24Pad1 =
            COMPACT_PAD_1_RE.test(classStr) &&
            (SUB_12PX_TEXT_RE.test(classStr) ||
              (SMALL_TEXT_RE.test(classStr) && LEADING_TIGHT_RE.test(classStr)));
          const hasUnpaddedSmallText =
            !ANY_PAD_Y_RE.test(classStr) &&
            SMALL_TEXT_RE.test(classStr) &&
            !hasBlockChildren(node);

          if (hasTinyPad || hasSub24Pad1 || hasUnpaddedSmallText) {
            context.report({
              node: classAttr || node,
              messageId: 'undersizedCompactButton',
            });
          }
        }
      },
    };
  },
};
