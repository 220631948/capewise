/**
 * ============================================================
 * FILE: eslint-rules/no-custom-radio-button.cjs
 * PURPOSE:
 *   Static accessibility regression rule banning hand-rolled
 *   `role="radio"` controls outside `src/components/ui/RadioGroup.tsx`.
 *   Custom button-based radio controls routinely omit arrow-key
 *   navigation and roving `tabIndex`, violating WCAG 2.2 SC 2.1.1
 *   (Keyboard) and SC 4.1.2 (Name, Role, Value).
 *
 * RESPONSIBILITIES:
 *   - Flag any JSXOpeningElement declaring `role="radio"` outside
 *     `src/components/ui/RadioGroup.tsx`.
 *   - Allow native `<input type="radio">`, `role="radiogroup"` containers,
 *     and the shared `RadioGroup` primitive.
 *
 * ARCHITECTURE ROLE:
 *   Registered in eslint-rules/index.cjs and enforced as an error in
 *   eslint.config.js for src/**\/*.{ts,tsx}.
 * ============================================================
 */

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

function isAllowedRadioGroupFile(filename) {
  if (!filename || typeof filename !== 'string') return false;
  const normalized = filename.replace(/\\/g, '/');
  return normalized.endsWith('src/components/ui/RadioGroup.tsx');
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow hand-rolled role="radio" controls outside src/components/ui/RadioGroup.tsx; use RadioGroup/RadioGroupOption or native <input type="radio"> instead.',
      category: 'Accessibility',
      recommended: true,
    },
    messages: {
      noCustomRadioButton:
        'Hand-rolled role="radio" controls are disallowed outside src/components/ui/RadioGroup.tsx. Use RadioGroup and RadioGroupOption (or a native <input type="radio">) to inherit native arrow-key navigation and single-Tab focus semantics.',
    },
    schema: [],
  },
  create(context) {
    const filename =
      typeof context.filename === 'string'
        ? context.filename
        : typeof context.getFilename === 'function'
          ? context.getFilename()
          : '';

    if (isAllowedRadioGroupFile(filename)) {
      return {};
    }

    return {
      JSXOpeningElement(node) {
        const roleAttr = getAttr(node.attributes, 'role');
        if (!roleAttr) return;

        const roleValue = getStringAttrValue(roleAttr);
        if (roleValue !== 'radio') return;

        context.report({
          node: roleAttr,
          messageId: 'noCustomRadioButton',
        });
      },
    };
  },
};
