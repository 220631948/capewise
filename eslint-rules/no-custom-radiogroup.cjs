/**
 * ============================================================
 * FILE: eslint-rules/no-custom-radiogroup.cjs
 * PURPOSE:
 *   Static accessibility regression rule preventing raw ARIA
 *   role="radiogroup" and role="radio" JSX outside the shared
 *   Radix-backed RadioGroup primitive unless backed by native
 *   <input type="radio">.
 *
 * RESPONSIBILITIES:
 *   - Flag raw role="radio" JSX outside src/components/ui/RadioGroup.tsx.
 *   - Flag raw role="radiogroup" JSX outside src/components/ui/RadioGroup.tsx
 *     unless backed by native <input type="radio"> (directly or via a
 *     same-file helper component).
 *   - Exempt src/components/ui/RadioGroup.tsx.
 *
 * ARCHITECTURE ROLE:
 *   Registered in eslint-rules/index.cjs and enforced as an error in
 *   eslint.config.js for src/**\/*.{ts,tsx}.
 * ============================================================
 */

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

function getTagName(nameNode) {
  if (!nameNode) return null;
  if (nameNode.type === 'JSXIdentifier') {
    return nameNode.name;
  }
  return null;
}

function isNativeRadioInput(openingElement) {
  if (!openingElement || openingElement.type !== 'JSXOpeningElement') return false;
  if (getTagName(openingElement.name) !== 'input') return false;
  const typeVal = getStaticStringValue(getAttr(openingElement.attributes, 'type'));
  return typeVal === 'radio';
}

function walkAst(node, visitor, seen = new Set()) {
  if (!node || typeof node !== 'object' || seen.has(node)) return;
  seen.add(node);
  if (visitor(node) === true) return;

  for (const key of Object.keys(node)) {
    if (key === 'parent') continue;
    const val = node[key];
    if (Array.isArray(val)) {
      for (const item of val) {
        if (item && typeof item.type === 'string') {
          walkAst(item, visitor, seen);
        }
      }
    } else if (val && typeof val.type === 'string') {
      walkAst(val, visitor, seen);
    }
  }
}

function subtreeHasNativeRadioInput(rootNode, nativeRadioComponents) {
  let found = false;
  walkAst(rootNode, (node) => {
    if (found) return true;
    if (node.type === 'JSXOpeningElement') {
      if (isNativeRadioInput(node)) {
        found = true;
        return true;
      }
      const tagName = getTagName(node.name);
      if (tagName && nativeRadioComponents && nativeRadioComponents.has(tagName)) {
        found = true;
        return true;
      }
    }
    return false;
  });
  return found;
}

function subtreeHasRoleRadio(rootNode) {
  let found = false;
  walkAst(rootNode, (node) => {
    if (found) return true;
    if (node.type === 'JSXOpeningElement') {
      const roleVal = getStaticStringValue(getAttr(node.attributes, 'role'));
      if (roleVal === 'radio') {
        found = true;
        return true;
      }
    }
    return false;
  });
  return found;
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow raw role="radiogroup" or role="radio" JSX outside src/components/ui/RadioGroup.tsx unless backed by native <input type="radio">.',
      category: 'Accessibility',
      recommended: true,
    },
    messages: {
      noCustomRadiogroup:
        'Do not use raw role="radiogroup" without native <input type="radio">. Use <RadioGroup> and <RadioGroupItem> from "@/components/ui/RadioGroup" for WCAG 2.2 keyboard navigation and roving tabIndex.',
      noCustomRadio:
        'Do not use raw role="radio". Use <RadioGroupItem> from "@/components/ui/RadioGroup" or a native <input type="radio">.',
    },
    schema: [],
  },
  create(context) {
    const rawFilename =
      typeof context.filename === 'string'
        ? context.filename
        : typeof context.getFilename === 'function'
          ? context.getFilename()
          : '';
    const normalizedFilename = rawFilename.replace(/\\/g, '/');

    if (
      normalizedFilename === 'src/components/ui/RadioGroup.tsx' ||
      normalizedFilename.endsWith('/src/components/ui/RadioGroup.tsx')
    ) {
      return {};
    }

    const nativeRadioComponents = new Set();

    return {
      Program(programNode) {
        walkAst(programNode, (node) => {
          if (
            node.type === 'FunctionDeclaration' &&
            node.id &&
            /^[A-Z]/.test(node.id.name) &&
            subtreeHasNativeRadioInput(node.body, null)
          ) {
            nativeRadioComponents.add(node.id.name);
          } else if (
            node.type === 'VariableDeclarator' &&
            node.id &&
            node.id.type === 'Identifier' &&
            /^[A-Z]/.test(node.id.name) &&
            node.init &&
            (node.init.type === 'ArrowFunctionExpression' ||
              node.init.type === 'FunctionExpression') &&
            subtreeHasNativeRadioInput(node.init.body, null)
          ) {
            nativeRadioComponents.add(node.id.name);
          }
          return false;
        });
      },

      JSXOpeningElement(node) {
        const roleAttr = getAttr(node.attributes, 'role');
        if (!roleAttr) return;
        const roleVal = getStaticStringValue(roleAttr);
        if (roleVal === 'radio') {
          context.report({
            node: roleAttr,
            messageId: 'noCustomRadio',
          });
        }
      },

      JSXElement(node) {
        const roleAttr = getAttr(node.openingElement.attributes, 'role');
        if (!roleAttr) return;
        const roleVal = getStaticStringValue(roleAttr);
        if (roleVal !== 'radiogroup') return;

        const backedByNativeRadio =
          subtreeHasNativeRadioInput(node, nativeRadioComponents) &&
          !subtreeHasRoleRadio(node);

        if (!backedByNativeRadio) {
          context.report({
            node: roleAttr,
            messageId: 'noCustomRadiogroup',
          });
        }
      },
    };
  },
};
