/**
 * ============================================================
 * FILE: eslint-rules/no-clickable-non-semantic.cjs
 * PURPOSE:
 *   Static accessibility regression rule preventing clickable non-semantic
 *   HTML elements (div, span, th, tr, td, li, img, article, motion.div, etc.)
 *   from being introduced without native interactive controls or explicit
 *   aria-hidden="true" backdrop scrim semantics.
 *
 * RESPONSIBILITIES:
 *   - Flag JSXOpeningElement nodes on non-semantic tags that declare onClick.
 *   - Allow event-bubbling stopPropagation-only wrappers.
 *   - Allow decorative backdrop scrims explicitly marked aria-hidden="true".
 *   - Allow ARIA composite widgets (role="slider" or role="row") that declare
 *     tabIndex and keyboard handlers (onKeyDown/onKeyUp).
 *
 * ARCHITECTURE ROLE:
 *   Registered in eslint-rules/index.cjs and enforced as an error in
 *   eslint.config.js for src/**\/*.{ts,tsx}.
 * ============================================================
 */

const NON_SEMANTIC_TAGS = new Set([
  'div',
  'span',
  'th',
  'tr',
  'td',
  'li',
  'ul',
  'ol',
  'img',
  'article',
  'section',
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'footer',
  'main',
  'aside',
  'nav',
  'figure',
  'figcaption',
  'svg',
]);

const COMPOSITE_ROLES = new Set(['slider', 'row']);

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

function isNonSemanticTag(tagName) {
  if (!tagName) return false;
  if (NON_SEMANTIC_TAGS.has(tagName)) return true;
  if (tagName.startsWith('motion.')) {
    return NON_SEMANTIC_TAGS.has(tagName.slice('motion.'.length));
  }
  return false;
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

function isAriaHiddenTrue(attr) {
  if (!attr || !attr.value) return false;
  if (attr.value.type === 'Literal') {
    return attr.value.value === 'true' || attr.value.value === true;
  }
  if (attr.value.type === 'JSXExpressionContainer') {
    const expr = attr.value.expression;
    return expr && expr.type === 'Literal' && (expr.value === true || expr.value === 'true');
  }
  return false;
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

function isStopPropagationOnly(onClickAttr) {
  if (
    !onClickAttr ||
    !onClickAttr.value ||
    onClickAttr.value.type !== 'JSXExpressionContainer'
  ) {
    return false;
  }
  const expr = onClickAttr.value.expression;
  if (!expr || (expr.type !== 'ArrowFunctionExpression' && expr.type !== 'FunctionExpression')) {
    return false;
  }

  let callExpr = null;
  if (expr.body.type === 'CallExpression') {
    callExpr = expr.body;
  } else if (
    expr.body.type === 'BlockStatement' &&
    expr.body.body.length === 1 &&
    expr.body.body[0].type === 'ExpressionStatement' &&
    expr.body.body[0].expression.type === 'CallExpression'
  ) {
    callExpr = expr.body.body[0].expression;
  }

  return Boolean(
    callExpr &&
      callExpr.callee &&
      callExpr.callee.type === 'MemberExpression' &&
      callExpr.callee.property &&
      callExpr.callee.property.type === 'Identifier' &&
      callExpr.callee.property.name === 'stopPropagation'
  );
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow clickable non-semantic HTML elements to satisfy WCAG 2.2 SC 2.1.1 and SC 4.1.2.',
      category: 'Accessibility',
      recommended: true,
    },
    messages: {
      noClickableNonSemantic:
        'Non-semantic <{{tag}}> must not have an onClick handler. Use a native <button type="button">, <Link>/<a>, <label>+<input>, SortableTableHead, or mark decorative dismiss backdrops with aria-hidden="true".',
    },
    schema: [],
  },
  create(context) {
    return {
      JSXOpeningElement(node) {
        const tagName = getTagName(node.name);
        if (!isNonSemanticTag(tagName)) return;

        const onClickAttr = getAttr(node.attributes, 'onClick');
        if (!onClickAttr) return;

        if (isStopPropagationOnly(onClickAttr)) return;

        const ariaHiddenAttr = getAttr(node.attributes, 'aria-hidden');
        if (isAriaHiddenTrue(ariaHiddenAttr)) return;

        const roleVal = getStringAttrValue(getAttr(node.attributes, 'role'));
        const hasTabIndex = Boolean(getAttr(node.attributes, 'tabIndex'));
        const hasKeyHandler = Boolean(
          getAttr(node.attributes, 'onKeyDown') || getAttr(node.attributes, 'onKeyUp')
        );
        if (roleVal && COMPOSITE_ROLES.has(roleVal) && hasTabIndex && hasKeyHandler) {
          return;
        }

        context.report({
          node: onClickAttr,
          messageId: 'noClickableNonSemantic',
          data: { tag: tagName },
        });
      },
    };
  },
};
