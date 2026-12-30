/**
 * ============================================================
 * FILE: eslint-rules/require-form-field-required.cjs
 * PURPOSE:
 *   Static accessibility regression rule enforcing WCAG 2.2 SC 3.3.2
 *   (Labels or Instructions), SC 1.3.1 (Info and Relationships), and
 *   WAI Technique ARIA2 on visually asterisked required form fields.
 *
 * RESPONSIBILITIES:
 *   - Detect <label> and <Label> elements whose visible text ends with a
 *     trailing "*" required indicator.
 *   - Locate paired form controls in the same container (including wrapped
 *     controls and conditional JSX branches) via htmlFor/id matching or
 *     container association.
 *   - Flag paired controls that omit both `required` and `aria-required`.
 *
 * ARCHITECTURE ROLE:
 *   Registered in eslint-rules/index.cjs and enforced as an error in
 *   eslint.config.js for src/**\/*.{ts,tsx}.
 * ============================================================
 */

const CONTROL_TAGS = new Set([
  'input',
  'textarea',
  'select',
  'Input',
  'Textarea',
  'Select',
  'SelectTrigger',
  'Checkbox',
  'Switch',
]);

const CONTROL_ROLES = new Set([
  'textbox',
  'combobox',
  'listbox',
  'spinbutton',
  'checkbox',
  'radiogroup',
]);

const IGNORED_INPUT_TYPES = new Set(['hidden', 'submit', 'button', 'reset']);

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

function getLinkKey(attr) {
  if (!attr || !attr.value) return null;
  const staticStr = getStaticStringValue(attr);
  if (staticStr !== null) {
    return `str:${staticStr}`;
  }
  if (attr.value.type === 'JSXExpressionContainer') {
    const expr = attr.value.expression;
    if (expr && expr.type === 'Identifier') {
      return `id:${expr.name}`;
    }
  }
  return null;
}

function extractTextFromNode(node) {
  if (!node) return '';
  if (node.type === 'JSXText') {
    return node.value;
  }
  if (node.type === 'Literal' && (typeof node.value === 'string' || typeof node.value === 'number')) {
    return String(node.value);
  }
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) {
    return node.quasis.map((q) => q.value.cooked ?? q.value.raw).join('');
  }
  if (node.type === 'JSXElement' || node.type === 'JSXFragment') {
    return (node.children || []).map(extractTextFromNode).join('');
  }
  if (node.type === 'JSXExpressionContainer') {
    const expr = node.expression;
    if (!expr || expr.type === 'JSXEmptyExpression') return '';
    return extractTextFromNode(expr);
  }
  return '';
}

function hasTrailingAsterisk(labelNode) {
  const text = (labelNode.children || []).map(extractTextFromNode).join('').trim();
  return text.endsWith('*');
}

function isFormControl(jsxElement) {
  if (!jsxElement || jsxElement.type !== 'JSXElement') return false;
  const opening = jsxElement.openingElement;
  const tagName = getTagName(opening.name);

  if (tagName === 'input' || tagName === 'Input') {
    const inputType = getStaticStringValue(getAttr(opening.attributes, 'type'));
    if (inputType && IGNORED_INPUT_TYPES.has(inputType.toLowerCase())) {
      return false;
    }
    return true;
  }

  if (tagName && CONTROL_TAGS.has(tagName)) {
    return true;
  }

  const roleVal = getStaticStringValue(getAttr(opening.attributes, 'role'));
  return Boolean(roleVal && CONTROL_ROLES.has(roleVal.trim()));
}

function hasTruthyBooleanOrDynamicAttr(attributes, attrName) {
  const attr = getAttr(attributes, attrName);
  if (!attr) return false;
  // Bare attribute: <input required />
  if (!attr.value) return true;

  if (attr.value.type === 'Literal') {
    if (attr.value.value === false || attr.value.value === 'false' || attr.value.value === null) {
      return false;
    }
    return Boolean(attr.value.value);
  }

  if (attr.value.type === 'JSXExpressionContainer') {
    const expr = attr.value.expression;
    if (!expr || expr.type === 'JSXEmptyExpression') return false;
    if (expr.type === 'Literal') {
      if (expr.value === false || expr.value === 'false' || expr.value === null || expr.value === '') {
        return false;
      }
      return Boolean(expr.value);
    }
    if (expr.type === 'Identifier' && expr.name === 'undefined') {
      return false;
    }
    // Dynamic expression (e.g., required={isRequired} or aria-required={isReq ? 'true' : undefined})
    return true;
  }

  return false;
}

function hasSpreadAttribute(attributes) {
  return Array.isArray(attributes) && attributes.some((attr) => attr.type === 'JSXSpreadAttribute');
}

function hasRequiredSemantics(controlElement) {
  const attrs = controlElement.openingElement.attributes;
  if (hasSpreadAttribute(attrs)) return true;
  return (
    hasTruthyBooleanOrDynamicAttr(attrs, 'required') ||
    hasTruthyBooleanOrDynamicAttr(attrs, 'aria-required')
  );
}

function collectControlsInNode(node, out, skipLabelNode) {
  if (!node) return;
  if (node === skipLabelNode) return;

  if (node.type === 'JSXElement') {
    const tagName = getTagName(node.openingElement.name);
    if (tagName === 'form') return;
    if (isFormControl(node)) {
      out.push(node);
      return;
    }
    for (const child of node.children || []) {
      collectControlsInNode(child, out, skipLabelNode);
    }
    return;
  }

  if (node.type === 'JSXFragment') {
    for (const child of node.children || []) {
      collectControlsInNode(child, out, skipLabelNode);
    }
    return;
  }

  if (node.type === 'JSXExpressionContainer') {
    collectControlsInNode(node.expression, out, skipLabelNode);
    return;
  }

  if (node.type === 'ConditionalExpression') {
    collectControlsInNode(node.consequent, out, skipLabelNode);
    collectControlsInNode(node.alternate, out, skipLabelNode);
    return;
  }

  if (node.type === 'LogicalExpression') {
    collectControlsInNode(node.left, out, skipLabelNode);
    collectControlsInNode(node.right, out, skipLabelNode);
    return;
  }

  if (node.type === 'ParenthesizedExpression') {
    collectControlsInNode(node.expression, out, skipLabelNode);
  }
}

function collectSiblingLabelForKeys(parentNode, skipLabelNode) {
  const keys = new Set();
  if (!parentNode || !Array.isArray(parentNode.children)) return keys;
  for (const child of parentNode.children) {
    if (child === skipLabelNode) continue;
    if (child.type === 'JSXElement') {
      const tagName = getTagName(child.openingElement.name);
      if (tagName === 'label' || tagName === 'Label') {
        const key = getLinkKey(getAttr(child.openingElement.attributes, 'htmlFor'));
        if (key) keys.add(key);
      }
    }
  }
  return keys;
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Require form controls paired with visually asterisked labels to set `required` or `aria-required="true"` (WCAG 2.2 SC 3.3.2 / SC 1.3.1 / ARIA2).',
      category: 'Accessibility',
      recommended: true,
    },
    messages: {
      missingRequiredSemantics:
        '<{{tag}}> is paired with a visually required (*) label but omits both `required` and `aria-required="true"`. Add `required` and `aria-required="true"`, or use the shared <FormField required> primitive.',
    },
    schema: [],
  },
  create(context) {
    return {
      JSXElement(node) {
        const opening = node.openingElement;
        const tagName = getTagName(opening.name);
        if (tagName !== 'label' && tagName !== 'Label') return;

        if (!hasTrailingAsterisk(node)) return;

        // 1. Check for implicitly wrapped controls inside <label>...</label>
        const wrappedControls = [];
        for (const child of node.children || []) {
          collectControlsInNode(child, wrappedControls, null);
        }

        let targetControls = wrappedControls;

        // 2. Otherwise inspect the parent container
        if (targetControls.length === 0) {
          const parent = node.parent;
          if (!parent || (parent.type !== 'JSXElement' && parent.type !== 'JSXFragment')) {
            return;
          }

          const containerControls = [];
          for (const child of parent.children || []) {
            collectControlsInNode(child, containerControls, node);
          }

          if (containerControls.length === 0) return;

          const labelForKey = getLinkKey(getAttr(opening.attributes, 'htmlFor'));
          if (labelForKey) {
            const matchedById = containerControls.filter(
              (ctrl) => getLinkKey(getAttr(ctrl.openingElement.attributes, 'id')) === labelForKey
            );
            if (matchedById.length > 0) {
              targetControls = matchedById;
            } else {
              // If the container has only controls without conflicting IDs, check them
              const siblingForKeys = collectSiblingLabelForKeys(parent, node);
              targetControls = containerControls.filter((ctrl) => {
                const ctrlIdKey = getLinkKey(getAttr(ctrl.openingElement.attributes, 'id'));
                return !ctrlIdKey || !siblingForKeys.has(ctrlIdKey);
              });
            }
          } else {
            const siblingForKeys = collectSiblingLabelForKeys(parent, node);
            const unownedControls = containerControls.filter((ctrl) => {
              const ctrlIdKey = getLinkKey(getAttr(ctrl.openingElement.attributes, 'id'));
              return !ctrlIdKey || !siblingForKeys.has(ctrlIdKey);
            });
            targetControls = unownedControls;
          }
        }

        for (const control of targetControls) {
          if (!hasRequiredSemantics(control)) {
            const controlTag = getTagName(control.openingElement.name) || 'control';
            context.report({
              node: control.openingElement,
              messageId: 'missingRequiredSemantics',
              data: { tag: controlTag },
            });
          }
        }
      },
    };
  },
};
