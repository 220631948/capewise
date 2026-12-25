/**
 * ============================================================
 * FILE: eslint-rules/no-bare-outline-none.cjs
 * PURPOSE:
 *   Static accessibility regression rule preventing interactive JSX elements
 *   from suppressing native focus outlines (outline-none, outline-0,
 *   focus:outline-none, focus-visible:outline-none) without a visible focus
 *   ring, border, outline, or ancestor focus-within / has-[:focus-visible]
 *   indicator.
 *
 * RESPONSIBILITIES:
 *   - Flag interactive JSX elements (native interactive HTML tags, elements
 *     with interactive ARIA roles, or elements with non-negative tabIndex)
 *     whose className strips focus outlines without a visible fallback.
 *   - Ignore non-focusable container elements (div, span, etc. without
 *     interactive role or non-negative tabIndex) and tabIndex={-1} backdrops.
 *   - Recognize visible focus fallbacks on the element itself or on any
 *     ancestor JSX element (focus-within:*, has-[:focus-visible]:*).
 *   - Do not treat focus:ring-0 or focus-visible:ring-0 as a visible fallback.
 *
 * ARCHITECTURE ROLE:
 *   Registered in eslint-rules/index.cjs and enforced as an error in
 *   eslint.config.js for src/**\/*.{ts,tsx} to satisfy WCAG 2.2 SC 2.4.7
 *   (Focus Visible) and prevent failure F78.
 * ============================================================
 */

const INTERACTIVE_TAGS = new Set([
  'button',
  'a',
  'input',
  'select',
  'textarea',
  'label',
  'summary',
]);

const INTERACTIVE_ROLES = new Set([
  'button',
  'link',
  'checkbox',
  'radio',
  'switch',
  'tab',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
  'combobox',
  'listbox',
  'searchbox',
  'slider',
  'spinbutton',
  'textbox',
  'treeitem',
  'gridcell',
  'row',
]);

const BARE_OUTLINE_PATTERNS = new Set([
  'outline-none',
  'outline-0',
  'focus:outline-none',
  'focus:outline-0',
  'focus-visible:outline-none',
  'focus-visible:outline-0',
]);

function getTagName(nameNode) {
  if (!nameNode) return null;
  if (nameNode.type === 'JSXIdentifier') {
    return nameNode.name;
  }
  if (
    nameNode.type === 'JSXMemberExpression' &&
    nameNode.object &&
    nameNode.object.type === 'JSXIdentifier' &&
    nameNode.object.name === 'motion' &&
    nameNode.property &&
    nameNode.property.type === 'JSXIdentifier'
  ) {
    return `motion.${nameNode.property.name}`;
  }
  return null;
}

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
  if (
    attr.value.type === 'JSXExpressionContainer' &&
    attr.value.expression &&
    attr.value.expression.type === 'Literal' &&
    typeof attr.value.expression.value === 'string'
  ) {
    return attr.value.expression.value;
  }
  return null;
}

function getTabIndexClassification(attr) {
  if (!attr || !attr.value) return 'none';
  if (attr.value.type === 'Literal') {
    const num = Number(attr.value.value);
    if (!Number.isNaN(num)) {
      return num < 0 ? 'negative' : 'non-negative';
    }
    return 'none';
  }
  if (attr.value.type === 'JSXExpressionContainer') {
    const expr = attr.value.expression;
    if (!expr) return 'none';
    if (expr.type === 'Literal') {
      const num = Number(expr.value);
      if (!Number.isNaN(num)) {
        return num < 0 ? 'negative' : 'non-negative';
      }
      return 'none';
    }
    if (
      expr.type === 'UnaryExpression' &&
      expr.operator === '-' &&
      expr.argument &&
      expr.argument.type === 'Literal' &&
      Number(expr.argument.value) > 0
    ) {
      return 'negative';
    }
    return 'non-negative';
  }
  return 'none';
}

function isInteractiveElement(openingElement) {
  const tagName = getTagName(openingElement.name);
  const tabIndexClass = getTabIndexClassification(getAttr(openingElement.attributes, 'tabIndex'));
  if (tabIndexClass === 'negative') {
    return false;
  }

  if (tagName) {
    const baseTag = tagName.startsWith('motion.') ? tagName.slice('motion.'.length) : tagName;
    if (INTERACTIVE_TAGS.has(baseTag)) {
      return true;
    }
  }

  const roleVal = getStringAttrValue(getAttr(openingElement.attributes, 'role'));
  if (roleVal && INTERACTIVE_ROLES.has(roleVal)) {
    return true;
  }

  if (tabIndexClass === 'non-negative') {
    return true;
  }

  return false;
}

function extractClassTokensFromExpr(expr, tokens) {
  if (!expr) return;
  switch (expr.type) {
    case 'Literal':
      if (typeof expr.value === 'string') {
        for (const tok of expr.value.split(/\s+/)) {
          if (tok) tokens.push(tok);
        }
      }
      break;
    case 'TemplateLiteral':
      for (const quasi of expr.quasis || []) {
        if (quasi.value && typeof quasi.value.raw === 'string') {
          for (const tok of quasi.value.raw.split(/\s+/)) {
            if (tok) tokens.push(tok);
          }
        }
      }
      for (const subExpr of expr.expressions || []) {
        extractClassTokensFromExpr(subExpr, tokens);
      }
      break;
    case 'ConditionalExpression':
      extractClassTokensFromExpr(expr.consequent, tokens);
      extractClassTokensFromExpr(expr.alternate, tokens);
      break;
    case 'LogicalExpression':
      extractClassTokensFromExpr(expr.left, tokens);
      extractClassTokensFromExpr(expr.right, tokens);
      break;
    case 'BinaryExpression':
      if (expr.operator === '+') {
        extractClassTokensFromExpr(expr.left, tokens);
        extractClassTokensFromExpr(expr.right, tokens);
      }
      break;
    case 'CallExpression':
      for (const arg of expr.arguments || []) {
        extractClassTokensFromExpr(arg, tokens);
      }
      break;
    case 'ArrayExpression':
      for (const el of expr.elements || []) {
        extractClassTokensFromExpr(el, tokens);
      }
      break;
    case 'ObjectExpression':
      for (const prop of expr.properties || []) {
        if (prop.type === 'Property' && prop.key) {
          if (prop.key.type === 'Literal' && typeof prop.key.value === 'string') {
            for (const tok of prop.key.value.split(/\s+/)) {
              if (tok) tokens.push(tok);
            }
          } else if (prop.key.type === 'Identifier' && !prop.computed) {
            tokens.push(prop.key.name);
          }
        }
      }
      break;
    default:
      break;
  }
}

function getClassTokens(openingElement) {
  const classAttr = getAttr(openingElement.attributes || [], 'className');
  if (!classAttr || !classAttr.value) return [];
  const tokens = [];
  if (classAttr.value.type === 'Literal' && typeof classAttr.value.value === 'string') {
    for (const tok of classAttr.value.value.split(/\s+/)) {
      if (tok) tokens.push(tok);
    }
  } else if (classAttr.value.type === 'JSXExpressionContainer') {
    extractClassTokensFromExpr(classAttr.value.expression, tokens);
  }
  return tokens;
}

function isBareOutlineToken(token) {
  const normalized = token.replace(/^(dark|light|sm|md|lg|xl|2xl|hover|active|disabled):/, '');
  return BARE_OUTLINE_PATTERNS.has(token) || BARE_OUTLINE_PATTERNS.has(normalized);
}

function isVisibleSelfFocusToken(token) {
  // Strip responsive/theme prefixes like dark: or sm:
  const normalized = token.replace(/^(?:(?:dark|light|sm|md|lg|xl|2xl):)+/, '');

  if (normalized === 'focus:ring-0' || normalized === 'focus-visible:ring-0') {
    return false;
  }
  if (
    normalized === 'focus:outline-none' ||
    normalized === 'focus:outline-0' ||
    normalized === 'focus-visible:outline-none' ||
    normalized === 'focus-visible:outline-0' ||
    normalized === 'focus-within:outline-none' ||
    normalized === 'focus-within:outline-0' ||
    normalized === 'focus-within:ring-0'
  ) {
    return false;
  }

  return (
    /^(?:focus-visible|focus):ring(?:-[^\s]+)?$/.test(normalized) ||
    /^(?:focus-visible|focus):border-[^\s]+$/.test(normalized) ||
    /^(?:focus-visible|focus):outline-[^\s]+$/.test(normalized) ||
    /^focus-within:(?:ring|border|outline)(?:-[^\s]+)?$/.test(normalized) ||
    /^has-\[[^\]]*:focus-visible[^\]]*\]:/.test(normalized)
  );
}

function isVisibleAncestorFocusToken(token) {
  const normalized = token.replace(/^(?:(?:dark|light|sm|md|lg|xl|2xl):)+/, '');

  if (
    normalized === 'focus-within:outline-none' ||
    normalized === 'focus-within:outline-0' ||
    normalized === 'focus-within:ring-0'
  ) {
    return false;
  }

  return (
    /^focus-within:(?:ring|border|outline|bg|shadow)(?:-[^\s]+)?$/.test(normalized) ||
    /^has-\[[^\]]*:focus-visible[^\]]*\]:/.test(normalized)
  );
}

function hasAncestorFocusFallback(openingElement) {
  let current = openingElement.parent; // JSXElement of this openingElement
  if (current) {
    current = current.parent;
  }
  while (current) {
    if (current.type === 'JSXElement' && current.openingElement) {
      const ancestorTokens = getClassTokens(current.openingElement);
      if (ancestorTokens.some(isVisibleAncestorFocusToken)) {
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
        'Disallow bare outline-none / outline-0 on interactive JSX elements without a visible focus fallback (WCAG 2.2 SC 2.4.7).',
      category: 'Accessibility',
      recommended: true,
    },
    messages: {
      noBareOutlineNone:
        'Interactive <{{tag}}> applies "{{token}}" without a visible focus indicator. Pair it with focus-visible:ring-2 focus-visible:ring-focus-ring (or a focus-visible:border- / ancestor focus-within: fallback).',
    },
    schema: [],
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        if (!isInteractiveElement(node)) return;

        const tokens = getClassTokens(node);
        if (tokens.length === 0) return;

        const bareToken = tokens.find(isBareOutlineToken);
        if (!bareToken) return;

        if (tokens.some(isVisibleSelfFocusToken)) return;
        if (hasAncestorFocusFallback(node)) return;

        const classAttr = getAttr(node.attributes, 'className') || node;
        context.report({
          node: classAttr,
          messageId: 'noBareOutlineNone',
          data: {
            tag: getTagName(node.name) || 'element',
            token: bareToken,
          },
        });
      },
    };
  },
};
