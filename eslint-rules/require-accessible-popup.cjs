/**
 * ============================================================
 * FILE: eslint-rules/require-accessible-popup.cjs
 * PURPOSE:
 *   Static accessibility regression rule enforcing WCAG 2.2 Level A
 *   (SC 2.1.1 Keyboard, SC 4.1.2 Name, Role, Value) on custom popup
 *   triggers, combobox inputs, and listbox options in JSX.
 *
 * RESPONSIBILITIES:
 *   - Flag any JSX element with a non-empty, non-false `aria-haspopup`
 *     attribute that is missing `aria-controls`.
 *   - Flag any JSX element with `role="combobox"` that is missing
 *     `onKeyDown` or `aria-activedescendant`.
 *   - Flag any `<button>` (or `<Button>`) nested inside an ancestor JSX
 *     element with `role="option"`.
 *
 * ARCHITECTURE ROLE:
 *   Registered in eslint-rules/index.cjs and enforced as an error in
 *   eslint.config.js for src/**\/*.{ts,tsx}.
 *
 * KEY ELEMENTS:
 *   - missingAriaControls
 *   - missingComboboxKeyDown
 *   - missingComboboxActiveDescendant
 *   - nestedButtonInOption
 *
 * DEPENDENCIES:
 *   - None (ESLint AST visitor)
 *
 * DATA FLOW:
 *   Input:  JSXOpeningElement / JSXElement AST nodes
 *   Output: ESLint diagnostics blocking popup ARIA/keyboard regressions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial rule created to guard CapeWise popup widgets.
 *
 * AI AGENT NOTES:
 *   - Tested by scripts/qa/verify-accessible-popups.test.mjs.
 * ============================================================
 */

function getTagName(nameNode) {
  if (!nameNode) return null;
  if (nameNode.type === 'JSXIdentifier') {
    return nameNode.name;
  }
  return null;
}

function getAttr(attributes, attrName) {
  return attributes.find(
    (attr) =>
      attr.type === 'JSXAttribute' &&
      attr.name &&
      attr.name.type === 'JSXIdentifier' &&
      attr.name.name === attrName,
  );
}

function getStaticStringValue(attr) {
  if (!attr || !attr.value) return null;
  if (attr.value.type === 'Literal' && typeof attr.value.value === 'string') {
    return attr.value.value;
  }
  if (attr.value.type === 'JSXExpressionContainer') {
    const expr = attr.value.expression;
    if (expr && expr.type === 'Literal' && typeof expr.value === 'string') {
      return expr.value;
    }
    if (
      expr &&
      expr.type === 'TemplateLiteral' &&
      expr.expressions.length === 0 &&
      expr.quasis.length === 1
    ) {
      return expr.quasis[0].value.cooked ?? expr.quasis[0].value.raw;
    }
  }
  return null;
}

function hasNonEmptyProp(attr) {
  if (!attr) return false;
  if (!attr.value) return true; // boolean shorthand attribute
  if (attr.value.type === 'Literal') {
    if (attr.value.value === false || attr.value.value === null) return false;
    if (typeof attr.value.value === 'string') return attr.value.value.trim().length > 0;
    return true;
  }
  if (attr.value.type === 'JSXExpressionContainer') {
    const expr = attr.value.expression;
    if (!expr || expr.type === 'JSXEmptyExpression') return false;
    if (expr.type === 'Literal') {
      if (expr.value === null || expr.value === false) return false;
      if (typeof expr.value === 'string') return expr.value.trim().length > 0;
      return true;
    }
    if (expr.type === 'Identifier' && expr.name === 'undefined') {
      return false;
    }
    if (
      expr.type === 'TemplateLiteral' &&
      expr.expressions.length === 0 &&
      expr.quasis.length === 1
    ) {
      const text = expr.quasis[0].value.cooked ?? expr.quasis[0].value.raw ?? '';
      return text.trim().length > 0;
    }
    return true;
  }
  return false;
}

function hasSpreadAttributes(attributes) {
  return attributes.some((attr) => attr.type === 'JSXSpreadAttribute');
}

function hasTruthyHasPopup(attr) {
  if (!attr) return false;
  if (!attr.value) return true;
  const staticStr = getStaticStringValue(attr);
  if (staticStr !== null) {
    const normalized = staticStr.trim().toLowerCase();
    return normalized.length > 0 && normalized !== 'false';
  }
  return hasNonEmptyProp(attr);
}

function isInsideOptionRole(node) {
  let current = node.parent;
  while (current) {
    if (current.type === 'JSXElement' && current.openingElement) {
      const roleVal = getStaticStringValue(
        getAttr(current.openingElement.attributes, 'role'),
      );
      if (roleVal && roleVal.trim() === 'option') {
        return true;
      }
    }
    current = current.parent;
  }
  return false;
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Enforce accessible popup wiring: aria-haspopup triggers require aria-controls, role="combobox" requires onKeyDown and aria-activedescendant, and buttons must not be nested inside role="option" (WCAG 2.2 SC 2.1.1, SC 4.1.2).',
      category: 'Accessibility',
      recommended: true,
    },
    messages: {
      missingAriaControls:
        'Element with aria-haspopup must also declare aria-controls referencing the controlled popup ID (WCAG 2.2 SC 4.1.2).',
      missingComboboxKeyDown:
        'Element with role="combobox" must declare an onKeyDown handler for keyboard navigation (WCAG 2.2 SC 2.1.1).',
      missingComboboxActiveDescendant:
        'Element with role="combobox" must declare aria-activedescendant to expose the active suggestion to assistive technology (WCAG 2.2 SC 4.1.2).',
      nestedButtonInOption:
        'Interactive <{{tag}}> must not be nested inside an element with role="option" (WCAG 2.2 SC 4.1.2 / F15).',
    },
    schema: [],
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        const attrs = node.attributes || [];
        const tagName = getTagName(node.name);
        const spread = hasSpreadAttributes(attrs);

        // 1. aria-haspopup trigger must also declare aria-controls
        const hasPopupAttr = getAttr(attrs, 'aria-haspopup');
        if (hasTruthyHasPopup(hasPopupAttr) && !spread) {
          const ariaControlsAttr = getAttr(attrs, 'aria-controls');
          if (!hasNonEmptyProp(ariaControlsAttr)) {
            context.report({
              node,
              messageId: 'missingAriaControls',
            });
          }
        }

        // 2. role="combobox" must declare onKeyDown and aria-activedescendant
        const roleVal = getStaticStringValue(getAttr(attrs, 'role'));
        if (roleVal && roleVal.trim() === 'combobox' && !spread) {
          const onKeyDownAttr = getAttr(attrs, 'onKeyDown');
          if (!hasNonEmptyProp(onKeyDownAttr)) {
            context.report({
              node,
              messageId: 'missingComboboxKeyDown',
            });
          }
          const activeDescAttr = getAttr(attrs, 'aria-activedescendant');
          if (!hasNonEmptyProp(activeDescAttr)) {
            context.report({
              node,
              messageId: 'missingComboboxActiveDescendant',
            });
          }
        }

        // 3. <button> / <Button> must not be nested inside an ancestor with role="option"
        if ((tagName === 'button' || tagName === 'Button') && node.parent && isInsideOptionRole(node.parent)) {
          context.report({
            node,
            messageId: 'nestedButtonInOption',
            data: { tag: tagName },
          });
        }
      },
    };
  },
};
