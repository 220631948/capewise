/**
 * ============================================================
 * FILE: eslint-rules/no-raw-fixed-overlay.cjs
 * PURPOSE:
 *   Static UI architecture guardrail preventing hand-rolled `fixed inset-0`
 *   modal, drawer, or backdrop overlays outside `src/components/ui/`.
 *   Ensures all interactive overlays use shared Radix UI primitives
 *   (`ui/Dialog`, `ui/AlertDialog`, `ui/Drawer`, `ui/Sheet`) with canonical
 *   z-index tokens (`z-dialog`, `z-drawer`), `bg-inverse/60` backdrops,
 *   Escape dismissal, and focus trapping.
 *
 * RESPONSIBILITIES:
 *   - Flag JSXOpeningElement nodes outside `src/components/ui/` whose
 *     `className` combines `fixed` and `inset-0`.
 *   - Allow decorative non-interactive background layers (`pointer-events-none`
 *     at low z-index `z-[-1]`, `z-0`, or `z-[1]`).
 *   - Allow transparent click-away dismiss scrims for inline dropdowns/popovers
 *     (`aria-hidden="true"` or `z-40`/`z-[var(--z-dock,40)]` without backdrop
 *     background or blur classes).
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
    return Boolean(
      expr && expr.type === 'Literal' && (expr.value === true || expr.value === 'true')
    );
  }
  return false;
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow hand-rolled `fixed inset-0` overlay containers outside src/components/ui/. Use shared Radix ui/Dialog, ui/AlertDialog, ui/Drawer, or ui/Sheet primitives.',
      category: 'Best Practices',
      recommended: true,
    },
    messages: {
      noRawFixedOverlay:
        'Hand-rolled `fixed inset-0` overlay containers are forbidden outside src/components/ui/. Use shared Radix primitives (Dialog, AlertDialog, Drawer, or Sheet) to guarantee canonical z-index layering, Escape handling, and focus trapping.',
    },
    schema: [],
  },
  create(context) {
    const filename =
      context.filename || (typeof context.getFilename === 'function' ? context.getFilename() : '');
    if (/(?:^|[\\/])src[\\/]components[\\/]ui[\\/]/.test(filename)) {
      return {};
    }

    return {
      JSXOpeningElement(node) {
        const classAttr = getAttr(node.attributes, 'className');
        if (!classAttr || !classAttr.value) return;

        const classes = extractClassStrings(classAttr.value);
        if (!classes) return;

        const hasFixed = /\bfixed\b/.test(classes);
        const hasInset0 = /\binset-0\b/.test(classes);
        if (!hasFixed || !hasInset0) return;

        // Allow decorative non-interactive background canvases (e.g., Landing hero backdrop)
        const isDecorativeBackground =
          /\bpointer-events-none\b/.test(classes) &&
          /(?:^|\s)z-(?:\[-1\]|0|\[1\])(?:\s|$)/.test(classes) &&
          !getAttr(node.attributes, 'role');
        if (isDecorativeBackground) return;

        // Allow transparent click-away dismiss layers for inline popovers/dropdowns
        const hasBackdropStyle = /\bbg-/.test(classes) || /\bbackdrop-blur/.test(classes);
        const isTransparentClickAway =
          !hasBackdropStyle &&
          (isAriaHiddenTrue(getAttr(node.attributes, 'aria-hidden')) ||
            /(?:^|\s)z-(?:40|\[var\(--z-dock,40\)\])(?:\s|$)/.test(classes));
        if (isTransparentClickAway) return;

        context.report({
          node: classAttr,
          messageId: 'noRawFixedOverlay',
        });
      },
    };
  },
};
