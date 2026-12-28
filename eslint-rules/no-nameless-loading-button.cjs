/**
 * ============================================================
 * FILE: eslint-rules/no-nameless-loading-button.cjs
 * PURPOSE:
 *   Static accessibility regression rule preventing <button> and <Button>
 *   controls from swapping their accessible name for a bare spinner icon
 *   during loading states (WCAG 2.2 Level A SC 4.1.2 Name, Role, Value
 *   and SC 1.1.1 Non-text Content; Failures F68 and F20).
 *
 * RESPONSIBILITIES:
 *   - Inspect <button> and <Button> JSXElement nodes in src TS/TSX files.
 *   - Allow buttons that provide an explicit non-empty aria-label or
 *     aria-labelledby on the button element itself.
 *   - Allow buttons that preserve unconditional sibling text alongside a
 *     conditional spinner icon.
 *   - Flag any conditional branch or direct child set that renders only a
 *     spinner icon (Loader2, RefreshCw, animate-spin, etc.) without visible
 *     text, sr-only text, aria-label, or aria-labelledby.
 *
 * ARCHITECTURE ROLE:
 *   Registered in eslint-rules/index.cjs and enforced as an error in
 *   eslint.config.js for src/**\/*.{ts,tsx}.
 * ============================================================
 */

const BUTTON_TAGS = new Set(['button', 'Button']);

const SPINNER_ICON_NAMES = new Set([
  'Loader',
  'Loader2',
  'LoaderCircle',
  'LoaderPinwheel',
  'RefreshCw',
  'RefreshCcw',
  'RotateCw',
  'RotateCcw',
  'Spinner',
]);

function getTagName(nameNode) {
  if (!nameNode) return null;
  if (nameNode.type === 'JSXIdentifier') {
    return nameNode.name;
  }
  return null;
}

function getAttr(attributes, attrName) {
  if (!Array.isArray(attributes)) return null;
  return attributes.find(
    (attr) =>
      attr.type === 'JSXAttribute' &&
      attr.name &&
      attr.name.type === 'JSXIdentifier' &&
      attr.name.name === attrName
  );
}

function isAriaHiddenTrue(openingElement) {
  const attr = getAttr(openingElement.attributes, 'aria-hidden');
  if (!attr) return false;
  if (!attr.value) return true;
  if (attr.value.type === 'Literal') {
    return attr.value.value === 'true' || attr.value.value === true;
  }
  if (attr.value.type === 'JSXExpressionContainer') {
    const expr = attr.value.expression;
    return Boolean(expr && expr.type === 'Literal' && (expr.value === true || expr.value === 'true'));
  }
  return false;
}

function hasNonEmptyStringAttr(openingElement, attrName) {
  const attr = getAttr(openingElement.attributes, attrName);
  if (!attr || !attr.value) return false;
  if (attr.value.type === 'Literal') {
    return typeof attr.value.value === 'string' && attr.value.value.trim().length > 0;
  }
  if (attr.value.type === 'JSXExpressionContainer') {
    const expr = attr.value.expression;
    if (!expr || expr.type === 'JSXEmptyExpression') return false;
    if (expr.type === 'Literal') {
      return typeof expr.value === 'string' && expr.value.trim().length > 0;
    }
    if (expr.type === 'Identifier' && expr.name === 'undefined') {
      return false;
    }
    return true;
  }
  return false;
}

function hasNonEmptyAriaName(openingElement) {
  return (
    hasNonEmptyStringAttr(openingElement, 'aria-label') ||
    hasNonEmptyStringAttr(openingElement, 'aria-labelledby')
  );
}

function expressionContainsSpinClass(expr) {
  if (!expr) return false;
  if (expr.type === 'Literal' && typeof expr.value === 'string') {
    return /\banimate-spin\b/.test(expr.value);
  }
  if (expr.type === 'TemplateLiteral') {
    return (
      expr.quasis.some((q) => /\banimate-spin\b/.test(q.value.raw)) ||
      expr.expressions.some((e) => expressionContainsSpinClass(e))
    );
  }
  if (expr.type === 'ConditionalExpression') {
    return (
      expressionContainsSpinClass(expr.consequent) ||
      expressionContainsSpinClass(expr.alternate)
    );
  }
  if (expr.type === 'LogicalExpression') {
    return expressionContainsSpinClass(expr.left) || expressionContainsSpinClass(expr.right);
  }
  if (expr.type === 'CallExpression') {
    return expr.arguments.some((arg) => expressionContainsSpinClass(arg));
  }
  if (expr.type === 'BinaryExpression' && expr.operator === '+') {
    return expressionContainsSpinClass(expr.left) || expressionContainsSpinClass(expr.right);
  }
  return false;
}

function hasSpinClass(openingElement) {
  const attr = getAttr(openingElement.attributes, 'className');
  if (!attr || !attr.value) return false;
  if (attr.value.type === 'Literal' && typeof attr.value.value === 'string') {
    return /\banimate-spin\b/.test(attr.value.value);
  }
  if (attr.value.type === 'JSXExpressionContainer') {
    return expressionContainsSpinClass(attr.value.expression);
  }
  return false;
}

function getMeaningfulChildren(children) {
  if (!Array.isArray(children)) return [];
  return children.filter((child) => {
    if (child.type === 'JSXText') {
      return child.value.trim().length > 0;
    }
    if (
      child.type === 'JSXExpressionContainer' &&
      child.expression &&
      child.expression.type === 'JSXEmptyExpression'
    ) {
      return false;
    }
    return true;
  });
}

function unwrapExpression(node) {
  let current = node;
  while (
    current &&
    (current.type === 'ParenthesizedExpression' ||
      current.type === 'TSAsExpression' ||
      current.type === 'TSNonNullExpression' ||
      current.type === 'TSTypeAssertion')
  ) {
    current = current.expression;
  }
  return current;
}

function isSpinnerElement(jsxEl) {
  if (!jsxEl || jsxEl.type !== 'JSXElement') return false;
  if (hasNonEmptyAriaName(jsxEl.openingElement)) return false;

  const tagName = getTagName(jsxEl.openingElement.name);
  const isKnownSpinner = Boolean(tagName && SPINNER_ICON_NAMES.has(tagName));
  const isSpinning = hasSpinClass(jsxEl.openingElement);
  if (!isKnownSpinner && !isSpinning) return false;

  const meaningfulChildren = getMeaningfulChildren(jsxEl.children);
  if (meaningfulChildren.some((child) => containsAccessibleText(child))) {
    return false;
  }
  return true;
}

function containsAccessibleText(node) {
  if (!node) return false;
  const unwrapped = unwrapExpression(node);
  if (!unwrapped) return false;

  switch (unwrapped.type) {
    case 'JSXText':
      return unwrapped.value.trim().length > 0;

    case 'Literal':
      if (typeof unwrapped.value === 'string') {
        return unwrapped.value.trim().length > 0;
      }
      return typeof unwrapped.value === 'number';

    case 'TemplateLiteral':
      return (
        unwrapped.quasis.some((q) => q.value.raw.trim().length > 0) ||
        unwrapped.expressions.length > 0
      );

    case 'JSXFragment':
      return getMeaningfulChildren(unwrapped.children).some((child) =>
        containsAccessibleText(child)
      );

    case 'JSXElement': {
      if (isAriaHiddenTrue(unwrapped.openingElement)) return false;
      if (hasNonEmptyAriaName(unwrapped.openingElement)) return true;
      const tagName = getTagName(unwrapped.openingElement.name);
      if (tagName === 'img' && hasNonEmptyStringAttr(unwrapped.openingElement, 'alt')) {
        return true;
      }
      if (isSpinnerElement(unwrapped)) return false;
      return getMeaningfulChildren(unwrapped.children).some((child) =>
        containsAccessibleText(child)
      );
    }

    case 'JSXExpressionContainer':
      return containsAccessibleText(unwrapped.expression);

    case 'ConditionalExpression':
      return (
        containsAccessibleText(unwrapped.consequent) &&
        containsAccessibleText(unwrapped.alternate)
      );

    case 'LogicalExpression':
      if (unwrapped.operator === '||' || unwrapped.operator === '??') {
        return (
          containsAccessibleText(unwrapped.left) || containsAccessibleText(unwrapped.right)
        );
      }
      return false;

    case 'Identifier':
      return unwrapped.name !== 'undefined';

    case 'MemberExpression':
    case 'CallExpression':
    case 'BinaryExpression':
      return true;

    default:
      return false;
  }
}

function isBareSpinnerNode(node) {
  if (!node) return false;
  const unwrapped = unwrapExpression(node);
  if (!unwrapped) return false;

  if (unwrapped.type === 'JSXExpressionContainer') {
    return isBareSpinnerNode(unwrapped.expression);
  }

  if (unwrapped.type === 'JSXElement') {
    if (isSpinnerElement(unwrapped)) return true;
    if (hasNonEmptyAriaName(unwrapped.openingElement)) return false;
    const meaningfulChildren = getMeaningfulChildren(unwrapped.children);
    if (meaningfulChildren.length === 0) return false;
    if (meaningfulChildren.some((child) => containsAccessibleText(child))) return false;
    return meaningfulChildren.some((child) => isBareSpinnerNode(child));
  }

  if (unwrapped.type === 'JSXFragment') {
    const meaningfulChildren = getMeaningfulChildren(unwrapped.children);
    if (meaningfulChildren.length === 0) return false;
    if (meaningfulChildren.some((child) => containsAccessibleText(child))) return false;
    return meaningfulChildren.some((child) => isBareSpinnerNode(child));
  }

  return false;
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow <button> and <Button> elements that render a bare spinner icon during loading without an accessible name (WCAG 2.2 SC 4.1.2 and SC 1.1.1).',
      category: 'Accessibility',
      recommended: true,
    },
    messages: {
      namelessLoadingButton:
        '<{{tag}}> renders a bare spinner without an accessible name during loading. Use <Button loading={...}> (with optional loadingLabel) to preserve the button label and aria-busy state, or add visible/sr-only text or aria-label.',
    },
    schema: [],
  },
  create(context) {
    return {
      JSXElement(node) {
        const tagName = getTagName(node.openingElement && node.openingElement.name);
        if (!tagName || !BUTTON_TAGS.has(tagName)) return;

        if (hasNonEmptyAriaName(node.openingElement)) return;

        const meaningfulChildren = getMeaningfulChildren(node.children);
        if (meaningfulChildren.length === 0) return;

        if (meaningfulChildren.some((child) => containsAccessibleText(child))) {
          return;
        }

        if (meaningfulChildren.every((child) => isBareSpinnerNode(child))) {
          context.report({
            node,
            messageId: 'namelessLoadingButton',
            data: { tag: tagName },
          });
          return;
        }

        for (const child of meaningfulChildren) {
          if (child.type !== 'JSXExpressionContainer') continue;
          const expr = unwrapExpression(child.expression);
          if (!expr) continue;

          if (expr.type === 'ConditionalExpression') {
            if (isBareSpinnerNode(expr.consequent)) {
              context.report({
                node: expr.consequent,
                messageId: 'namelessLoadingButton',
                data: { tag: tagName },
              });
            }
            if (isBareSpinnerNode(expr.alternate)) {
              context.report({
                node: expr.alternate,
                messageId: 'namelessLoadingButton',
                data: { tag: tagName },
              });
            }
          } else if (expr.type === 'LogicalExpression') {
            if (isBareSpinnerNode(expr.right)) {
              context.report({
                node: expr.right,
                messageId: 'namelessLoadingButton',
                data: { tag: tagName },
              });
            }
          }
        }
      },
    };
  },
};
