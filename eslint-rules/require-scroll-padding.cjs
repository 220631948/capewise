/**
 * ============================================================
 * FILE: eslint-rules/require-scroll-padding.cjs
 * PURPOSE:
 *   Static accessibility guardrail enforcing WCAG 2.2 SC 2.4.11
 *   (Focus Not Obscured — Minimum, Level AA) and Technique C43 across
 *   JSX scroll containers and fixed bottom overlays.
 *
 * RESPONSIBILITIES:
 *   - Flag `sticky top-0` headers nested inside a local scroll container
 *     (`overflow-auto`, `overflow-y-auto`, `overflow-x-auto`, `overflow-scroll`)
 *     when neither the scroll container nor an ancestor declares
 *     `scroll-pad-sticky-header`, `scroll-pad-project-header`, or
 *     `data-scroll-padding-container`.
 *   - Flag `fixed bottom-*` non-modal bars outside `src/components/ui/`
 *     that omit `data-fixed-bottom-bar="true"` (or `fixedBottomBar` on
 *     `NonModalDrawer`), excluding full-height side drawers (`top-*` +
 *     `bottom-*`), modal/floating dialogs (`role="dialog"`), transient
 *     alerts/toasts (`InlineAlert`, `role="alert"`/`role="status"`), and
 *     `import.meta.env.DEV`-only debug overlays.
 *
 * ARCHITECTURE ROLE:
 *   Registered in eslint-rules/index.cjs and enforced as an error in
 *   eslint.config.js for `src/**\/*.{ts,tsx}`.
 * ============================================================
 */

function extractClassStrings(node) {
  if (!node) return '';
  if (node.type === 'Literal' && typeof node.value === 'string') {
    return node.value;
  }
  if (node.type === 'TemplateLiteral') {
    return node.quasis.map((q) => q.value.cooked || q.value.raw || '').join(' ');
  }
  if (node.type === 'JSXExpressionContainer') {
    return extractClassStrings(node.expression);
  }
  if (node.type === 'CallExpression') {
    return (node.arguments || []).map(extractClassStrings).join(' ');
  }
  if (node.type === 'ConditionalExpression') {
    return `${extractClassStrings(node.consequent)} ${extractClassStrings(node.alternate)}`;
  }
  if (node.type === 'LogicalExpression') {
    return `${extractClassStrings(node.left)} ${extractClassStrings(node.right)}`;
  }
  return '';
}

function getTagName(nameNode) {
  if (!nameNode) return null;
  if (nameNode.type === 'JSXIdentifier') {
    return nameNode.name;
  }
  return null;
}

function getAttr(attributes, attrName) {
  return (attributes || []).find(
    (attr) =>
      attr.type === 'JSXAttribute' &&
      attr.name &&
      attr.name.type === 'JSXIdentifier' &&
      attr.name.name === attrName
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
  }
  return null;
}

function hasTruthyProp(attr) {
  if (!attr) return false;
  // Shorthand boolean prop, e.g. `fixedBottomBar`
  if (attr.value === null) return true;
  if (attr.value.type === 'Literal') {
    return attr.value.value === 'true' || attr.value.value === true;
  }
  if (attr.value.type === 'JSXExpressionContainer') {
    const expr = attr.value.expression;
    if (!expr || expr.type === 'JSXEmptyExpression') return false;
    if (expr.type === 'Literal') {
      return Boolean(expr.value) && expr.value !== 'false';
    }
    if (expr.type === 'Identifier' && expr.name === 'undefined') {
      return false;
    }
    return true;
  }
  return false;
}

function hasScrollPaddingProtection(openingElement) {
  if (!openingElement || !openingElement.attributes) return false;
  const dataAttr = getAttr(openingElement.attributes, 'data-scroll-padding-container');
  if (hasTruthyProp(dataAttr)) return true;

  const classAttr = getAttr(openingElement.attributes, 'className');
  if (classAttr && classAttr.value) {
    const classes = extractClassStrings(classAttr.value);
    if (/\bscroll-pad-(?:sticky-header|project-header)\b/.test(classes)) {
      return true;
    }
  }

  const wrapperClassAttr = getAttr(openingElement.attributes, 'wrapperClassName');
  if (wrapperClassAttr && wrapperClassAttr.value) {
    const wrapperClasses = extractClassStrings(wrapperClassAttr.value);
    if (/\bscroll-pad-(?:sticky-header|project-header)\b/.test(wrapperClasses)) {
      return true;
    }
  }

  return false;
}

function isScrollContainer(openingElement) {
  if (!openingElement || !openingElement.attributes) return false;
  const classAttr = getAttr(openingElement.attributes, 'className');
  if (!classAttr || !classAttr.value) return false;
  const classes = extractClassStrings(classAttr.value);
  return /\boverflow-(?:auto|y-auto|x-auto|scroll|y-scroll)\b/.test(classes);
}

function isDevOnlyGuarded(node, sourceCode) {
  let curr = node;
  while (curr) {
    if (curr.type === 'LogicalExpression' && curr.operator === '&&') {
      const leftText = sourceCode.getText(curr.left);
      if (/\bimport\.meta\.env(?:\?\.|\.)DEV\b/.test(leftText)) {
        return true;
      }
    }
    curr = curr.parent;
  }
  return false;
}

const EXCLUDED_ROLES = new Set(['alert', 'status', 'dialog', 'alertdialog']);
const EXCLUDED_COMPONENTS = new Set(['InlineAlert']);

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Require scroll-padding utilities on scroll containers wrapping sticky top-0 headers and data-fixed-bottom-bar on fixed bottom overlays (WCAG 2.2 SC 2.4.11).',
      category: 'Accessibility',
      recommended: true,
    },
    messages: {
      missingStickyHeaderScrollPadding:
        'Scroll container wrapping a `sticky top-0` element must apply `scroll-pad-sticky-header` (or `data-scroll-padding-container="true"`) so keyboard focus is not obscured (WCAG 2.2 SC 2.4.11).',
      missingFixedBottomBarAttr:
        'Fixed bottom bar (`fixed bottom-*`) outside src/components/ui/ must declare `data-fixed-bottom-bar="true"` (or `fixedBottomBar` on `NonModalDrawer`) so scroll containers reserve bottom clearance (WCAG 2.2 SC 2.4.11).',
    },
    schema: [],
  },
  create(context) {
    const filename =
      context.filename || (typeof context.getFilename === 'function' ? context.getFilename() : '');
    const isUiPrimitive = /(?:^|[\\/])src[\\/]components[\\/]ui[\\/]/.test(filename);

    return {
      JSXOpeningElement(node) {
        const classAttr = getAttr(node.attributes, 'className');
        if (!classAttr || !classAttr.value) return;

        const classes = extractClassStrings(classAttr.value);
        if (!classes) return;

        // 1. Check `sticky top-0` inside a local scroll container
        if (/\bsticky\b/.test(classes) && /\btop-0\b/.test(classes)) {
          let scrollContainerOpening = null;
          let hasProtection = false;

          let curr = node.parent && node.parent.parent;
          while (curr) {
            if (curr.type === 'JSXElement' && curr.openingElement) {
              if (hasScrollPaddingProtection(curr.openingElement)) {
                hasProtection = true;
                break;
              }
              if (!scrollContainerOpening && isScrollContainer(curr.openingElement)) {
                scrollContainerOpening = curr.openingElement;
              }
            }
            curr = curr.parent;
          }

          if (scrollContainerOpening && !hasProtection) {
            context.report({
              node: scrollContainerOpening,
              messageId: 'missingStickyHeaderScrollPadding',
            });
          }
        }

        // 2. Check `fixed bottom-*` non-modal bars outside src/components/ui/
        if (isUiPrimitive) return;

        const hasFixed = /\bfixed\b/.test(classes);
        const hasBottom = /(?:^|\s)bottom-(?!full\b|auto\b)[^\s]+/.test(classes);
        if (!hasFixed || !hasBottom) return;

        // Exclude full-screen overlays (`inset-0`) and full-height side drawers (`top-*` + `bottom-*`)
        if (/\binset-0\b/.test(classes)) return;
        if (/(?:^|\s)top-(?!auto\b)[^\s]+/.test(classes)) return;

        // Exclude decorative pointer-events-none backgrounds without interactive content
        const tagName = getTagName(node.name);
        if (tagName && EXCLUDED_COMPONENTS.has(tagName)) return;

        const roleVal = getStaticStringValue(getAttr(node.attributes, 'role'));
        if (roleVal && EXCLUDED_ROLES.has(roleVal.trim())) return;

        if (isDevOnlyGuarded(node, context.sourceCode)) return;

        const hasFixedBottomAttr = hasTruthyProp(getAttr(node.attributes, 'data-fixed-bottom-bar'));
        const hasFixedBottomProp =
          tagName === 'NonModalDrawer' && hasTruthyProp(getAttr(node.attributes, 'fixedBottomBar'));

        if (!hasFixedBottomAttr && !hasFixedBottomProp) {
          context.report({
            node: classAttr,
            messageId: 'missingFixedBottomBarAttr',
          });
        }
      },
    };
  },
};
