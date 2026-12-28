/**
 * ============================================================
 * FILE: eslint-rules/require-stateful-button-aria.cjs
 * PURPOSE:
 *   Custom ESLint rule enforcing WCAG 2.2 SC 4.1.2 (Name, Role, Value)
 *   for stateful disclosure triggers (`aria-expanded`) and toggle, filter,
 *   or mode buttons (`aria-pressed`).
 *
 * RESPONSIBILITIES:
 *   - Flag buttons that set both `aria-expanded` and `aria-pressed`.
 *   - Flag `<button>`, `<Button>`, and `<IconButton>` disclosure triggers
 *     missing `aria-expanded` (directing authors to `DisclosureTrigger`).
 *   - Flag `<button>`, `<Button>`, and `<IconButton>` toggle/filter/mode
 *     buttons missing `aria-pressed` (directing authors to `ToggleButton`
 *     and `ToggleGroup`).
 *   - Allow native Radix/ARIA composite roles (`tab`, `switch`, `checkbox`,
 *     `radio`, `menuitem`, `option`, `combobox`) and `asChild` children of
 *     `DisclosureTrigger` / `ToggleButton`.
 *
 * ARCHITECTURE ROLE:
 *   Registered in `eslint-rules/index.cjs` and enabled as `'error'` in
 *   `eslint.config.js` on `src/**\/*.{ts,tsx}`.
 * ============================================================
 */

'use strict';

const TARGET_ELEMENTS = new Set(['button', 'Button', 'IconButton']);
const COMPOSITE_ROLES = new Set([
  'tab',
  'switch',
  'checkbox',
  'radio',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
  'combobox',
]);

const DISCLOSURE_SETTER_RE =
  /^set(?:Is|Show|Has)?(?:Expanded|Open|Collapsed|Minimized|Checklist|Details|Legend|Settings|Guide|Drawer|Sidebar|Panel|Menu|Accordion|Evidence|Scenario|Compliance|Diagnostics|Preview|Filters?|SchemaGuide)/i;

const DISCLOSURE_HANDLER_RE =
  /^(?:on|handle)?Toggle(?:Expand(?:ed)?|Collapse(?:d)?|Sidebar|Legend|Drawer|Panel|Menu|Checklist|Details|Settings|Accordion|Minimize(?:d)?|Guide)$/i;

const TOGGLE_BOOL_SETTER_RE =
  /^set(?:Is|Show|Has|Use|Enable)?(?:Playing|Active|Enabled|Muted|Pinned|Selected|Fullscreen|FullScreen|Mask|Setback|Envelope|Visible|Layer|Overlay|Browse|Admin|3d|ThreeD)/i;

const TOGGLE_HANDLER_RE = /^(?:on|handle)?[Tt]oggle[A-Z]\w*$/;

const MODE_FILTER_SETTER_RE =
  /^set(?:Active|Selected|Filter|Mode|Category|Status|Priority|Year|Profile|FormType|Phase|Step|Tab|SubTab|Speed|Window|Zone|Tier|Theme|Role|Metric|Heading|Pitch|Buffer|Acquisition|CurrentStep|AnalyticMode|PythonSubTab|TargetMode|PlaybackSpeed)/i;

function getElementName(nameNode) {
  if (!nameNode) return null;
  if (nameNode.type === 'JSXIdentifier') return nameNode.name;
  return null;
}

function getAttr(openingElement, attrName) {
  return openingElement.attributes.find(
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

function isWrappedInPrimitiveAsChild(openingElement, primitiveNames) {
  const jsxElement = openingElement.parent;
  if (!jsxElement || jsxElement.type !== 'JSXElement') return false;
  const parentElement = jsxElement.parent;
  if (!parentElement || parentElement.type !== 'JSXElement') return false;
  const parentName = getElementName(parentElement.openingElement.name);
  if (!primitiveNames.has(parentName)) return false;
  return Boolean(getAttr(parentElement.openingElement, 'asChild'));
}

function hasConditionalActiveStyling(openingElement) {
  const styleAttrs = ['className', 'variant'];
  for (const name of styleAttrs) {
    const attr = getAttr(openingElement, name);
    if (!attr || !attr.value || attr.value.type !== 'JSXExpressionContainer') continue;
    if (containsConditionalExpression(attr.value.expression)) {
      return true;
    }
  }
  return false;
}

function containsConditionalExpression(node) {
  if (!node || typeof node !== 'object') return false;
  if (node.type === 'ConditionalExpression') return true;
  if (node.type === 'TemplateLiteral') {
    return node.expressions.some((expr) => containsConditionalExpression(expr));
  }
  if (node.type === 'CallExpression') {
    return node.arguments.some((arg) => containsConditionalExpression(arg));
  }
  if (node.type === 'LogicalExpression') {
    return containsConditionalExpression(node.left) || containsConditionalExpression(node.right);
  }
  return false;
}

function isBooleanToggleArgument(arg) {
  if (!arg) return false;
  // !flag
  if (arg.type === 'UnaryExpression' && arg.operator === '!') return true;
  // prev => !prev
  if (arg.type === 'ArrowFunctionExpression' || arg.type === 'FunctionExpression') {
    const body = arg.body;
    if (body && body.type === 'UnaryExpression' && body.operator === '!') return true;
    if (body && body.type === 'BlockStatement' && body.body.length === 1) {
      const stmt = body.body[0];
      if (
        stmt.type === 'ReturnStatement' &&
        stmt.argument &&
        stmt.argument.type === 'UnaryExpression' &&
        stmt.argument.operator === '!'
      ) {
        return true;
      }
    }
  }
  return false;
}

function collectCallExpressions(node, out) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'CallExpression') {
    out.push(node);
  }
  for (const key of Object.keys(node)) {
    if (key === 'parent') continue;
    const val = node[key];
    if (Array.isArray(val)) {
      for (const item of val) {
        if (item && typeof item.type === 'string') {
          collectCallExpressions(item, out);
        }
      }
    } else if (val && typeof val.type === 'string') {
      collectCallExpressions(val, out);
    }
  }
}

function getCalleeName(callee) {
  if (!callee) return null;
  if (callee.type === 'Identifier') return callee.name;
  if (callee.type === 'MemberExpression' && !callee.computed && callee.property.type === 'Identifier') {
    return callee.property.name;
  }
  return null;
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Require aria-expanded on disclosure buttons and aria-pressed on toggle/filter/mode buttons (WCAG 2.2 SC 4.1.2).',
      recommended: true,
    },
    schema: [
      {
        type: 'object',
        properties: {
          allowHandlers: {
            type: 'array',
            items: { type: 'string' },
          },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      conflictingAriaState:
        'Do not set both aria-expanded and aria-pressed on the same control. Use DisclosureTrigger for expandable regions or ToggleButton for toggle states.',
      missingAriaExpanded:
        'Disclosure button is missing aria-expanded (WCAG 2.2 SC 4.1.2). Use <DisclosureTrigger expanded={...}> from "@/components/ui".',
      missingAriaPressed:
        'Toggle, filter, or mode button is missing aria-pressed (WCAG 2.2 SC 4.1.2). Use <ToggleButton pressed={...}> (and <ToggleGroup label="..."> for groups) from "@/components/ui".',
    },
  },

  create(context) {
    const options = context.options[0] || {};
    const allowHandlers = new Set(options.allowHandlers || []);

    return {
      JSXOpeningElement(node) {
        const elementName = getElementName(node.name);
        if (!elementName || !TARGET_ELEMENTS.has(elementName)) return;

        const hasAriaExpanded = Boolean(getAttr(node, 'aria-expanded'));
        const hasAriaPressed = Boolean(getAttr(node, 'aria-pressed'));

        if (hasAriaExpanded && hasAriaPressed) {
          context.report({ node, messageId: 'conflictingAriaState' });
          return;
        }

        const roleAttr = getAttr(node, 'role');
        const roleVal = getStringAttrValue(roleAttr);
        if (roleVal && COMPOSITE_ROLES.has(roleVal)) return;

        // If already wrapped in DisclosureTrigger or ToggleButton with asChild, ARIA is injected via Slot.
        if (isWrappedInPrimitiveAsChild(node, new Set(['DisclosureTrigger', 'ToggleButton']))) {
          return;
        }

        const onClickAttr = getAttr(node, 'onClick');
        if (!onClickAttr || !onClickAttr.value || onClickAttr.value.type !== 'JSXExpressionContainer') {
          return;
        }

        const handlerExpr = onClickAttr.value.expression;
        if (!handlerExpr || handlerExpr.type === 'JSXEmptyExpression') return;

        // Case 1: Direct handler reference: onClick={toggleSomething}
        if (handlerExpr.type === 'Identifier') {
          const name = handlerExpr.name;
          if (allowHandlers.has(name)) return;

          if (DISCLOSURE_HANDLER_RE.test(name)) {
            if (!hasAriaExpanded) {
              context.report({ node, messageId: 'missingAriaExpanded' });
            }
            return;
          }

          if (TOGGLE_HANDLER_RE.test(name)) {
            if (!hasAriaPressed && !hasAriaExpanded) {
              context.report({ node, messageId: 'missingAriaPressed' });
            }
            return;
          }
          return;
        }

        // Case 2: Inline arrow/function handler: onClick={() => ...}
        if (
          handlerExpr.type !== 'ArrowFunctionExpression' &&
          handlerExpr.type !== 'FunctionExpression'
        ) {
          return;
        }

        const calls = [];
        collectCallExpressions(handlerExpr.body, calls);
        if (calls.length === 0) return;

        let matchedDisclosure = false;
        let matchedToggle = false;
        const hasConditionalStyle = hasConditionalActiveStyling(node);

        for (const call of calls) {
          const calleeName = getCalleeName(call.callee);
          if (!calleeName || allowHandlers.has(calleeName)) continue;

          const firstArg = call.arguments[0];

          if (DISCLOSURE_HANDLER_RE.test(calleeName)) {
            matchedDisclosure = true;
            continue;
          }

          if (DISCLOSURE_SETTER_RE.test(calleeName) && isBooleanToggleArgument(firstArg)) {
            matchedDisclosure = true;
            continue;
          }

          if (TOGGLE_HANDLER_RE.test(calleeName)) {
            matchedToggle = true;
            continue;
          }

          if (TOGGLE_BOOL_SETTER_RE.test(calleeName) && isBooleanToggleArgument(firstArg)) {
            matchedToggle = true;
            continue;
          }

          if (MODE_FILTER_SETTER_RE.test(calleeName) && hasConditionalStyle) {
            matchedToggle = true;
            continue;
          }
        }

        if (matchedDisclosure && !hasAriaExpanded) {
          context.report({ node, messageId: 'missingAriaExpanded' });
        } else if (matchedToggle && !hasAriaPressed && !hasAriaExpanded) {
          context.report({ node, messageId: 'missingAriaPressed' });
        }
      },
    };
  },
};
