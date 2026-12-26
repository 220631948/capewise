/**
 * ============================================================
 * FILE: eslint-rules/require-button-aria-state.cjs
 * PURPOSE:
 *   Static accessibility regression rule ensuring stateful `<button>`
 *   and `<Button>` controls (disclosures, toggles, filter chips, mode
 *   selectors, and custom switches) expose programmatic ARIA state
 *   (`aria-expanded`, `aria-pressed`, or `role="switch"` + `aria-checked`)
 *   or use the shared `DisclosureButton`, `ToggleButton`, or `Switch`
 *   primitives.
 *
 * RESPONSIBILITIES:
 *   - Flag `<button>` / `<Button>` elements whose `onClick` handler toggles
 *     boolean state or calls toggle/expand/collapse handlers without
 *     programmatic ARIA state attributes.
 *   - Flag `<button>` / `<Button>` elements whose `className` conditionally
 *     styles active/selected state (e.g. `===`, `.includes(`, `.has(`)
 *     alongside an `onClick` handler without ARIA state attributes.
 *   - Flag hand-rolled pill switch `<button>` elements (sliding thumb with
 *     `translate-x-` inside a `rounded-full` button) lacking `role="switch"`
 *     and `aria-checked`.
 *   - Allow native ARIA state attributes (`aria-expanded`, `aria-pressed`,
 *     `aria-checked`, `aria-selected`, `aria-current`) and composite widget
 *     roles (`tab`, `radio`, `option`, `switch`, `menuitem*`).
 *
 * ARCHITECTURE ROLE:
 *   Registered in eslint-rules/index.cjs and enforced as an error in
 *   eslint.config.js for src/**\/*.{ts,tsx}.
 * ============================================================
 */

const COMPOSITE_ROLES = new Set([
  'tab',
  'radio',
  'option',
  'switch',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
]);

const ARIA_STATE_ATTRS = [
  'aria-expanded',
  'aria-pressed',
  'aria-checked',
  'aria-selected',
  'aria-current',
];

const DISCLOSURE_HANDLER_RE =
  /\b(toggleSection|toggleExpand|toggleCollapse|toggleGroup|toggleCategory|toggleAccordion|togglePanel|toggleDrawer|toggleDetails|toggleOpen|onToggleExpand|onToggleExpanded|setExpanded|setIsExpanded|setCollapsed|setIsCollapsed|setCollapsedSections|setExpandedSections|setOpenSection|setOpenSections|setOpenGroup)\b/;

const EXPLICIT_TOGGLE_HANDLER_RE =
  /\b(toggle[A-Z]\w*|onToggle[A-Z]?\w*|handleToggle[A-Z]\w*)\b/;

const BOOLEAN_NEGATION_SETTER_RE =
  /\bset[A-Z]\w*\(\s*(?:!\s*[a-zA-Z_$]|(?:\(\s*)?[a-zA-Z_$]\w*(?:\s*\))?\s*=>\s*!)/;

const DISCLOSURE_BOOL_SETTER_RE =
  /\bset(?:Is)?(?:Expanded|Collapsed|Open|DetailsOpen|LegendOpen|ScenarioOpen|Checklist|ShowChecklist|ShowDetails|ShowFilters|FiltersOpen)\(\s*(?:!|[a-zA-Z_$]\w*\s*=>\s*!)/i;

const CONDITIONAL_ACTIVE_CLASS_RE =
  /(?:===|\.includes\(|\.has\()[\s\S]*?\?/;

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

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Require programmatic ARIA state attributes (aria-expanded, aria-pressed, or Switch role/aria-checked) on stateful buttons to satisfy WCAG 2.2 SC 4.1.2.',
      category: 'Accessibility',
      recommended: true,
    },
    messages: {
      missingDisclosureState:
        'Stateful disclosure <{{tag}}> must expose aria-expanded (use DisclosureButton from "@/components/ui").',
      missingToggleState:
        'Stateful toggle or filter <{{tag}}> must expose aria-pressed (use ToggleButton from "@/components/ui").',
      missingSwitchState:
        'Hand-rolled switch <{{tag}}> must use Switch from "@/components/ui" (with role="switch" and aria-checked).',
    },
    schema: [],
  },
  create(context) {
    const sourceCode = context.sourceCode || context.getSourceCode();

    return {
      JSXElement(node) {
        const opening = node.openingElement;
        if (!opening) return;

        const tagName = getTagName(opening.name);
        if (tagName !== 'button' && tagName !== 'Button') return;

        const attrs = opening.attributes || [];

        // Skip if already exposes an ARIA state attribute
        for (const ariaAttr of ARIA_STATE_ATTRS) {
          if (getAttr(attrs, ariaAttr)) return;
        }

        // Skip if a composite widget role manages state
        const roleVal = getStringAttrValue(getAttr(attrs, 'role'));
        if (roleVal && COMPOSITE_ROLES.has(roleVal)) return;

        const onClickAttr = getAttr(attrs, 'onClick');
        if (!onClickAttr) return;

        const onClickText = sourceCode.getText(onClickAttr);
        const openingText = sourceCode.getText(opening);
        const elementText = sourceCode.getText(node);

        // 1. Hand-rolled pill switch check
        if (/rounded-full/.test(openingText) && /translate-x-/.test(elementText)) {
          context.report({
            node: opening,
            messageId: 'missingSwitchState',
            data: { tag: tagName },
          });
          return;
        }

        // 2. Disclosure handler check
        if (
          DISCLOSURE_HANDLER_RE.test(onClickText) ||
          DISCLOSURE_BOOL_SETTER_RE.test(onClickText)
        ) {
          // Allow one-way close/open triggers like setExpanded(false) / setIsExpanded(true)
          const isOneWayBool =
            /\bset(?:Is)?(?:Expanded|Collapsed|Open)\(\s*(?:true|false)\s*\)/.test(onClickText) &&
            !DISCLOSURE_BOOL_SETTER_RE.test(onClickText) &&
            !/(toggle|!\s*[a-zA-Z_$])/i.test(onClickText);
          if (!isOneWayBool) {
            context.report({
              node: opening,
              messageId: 'missingDisclosureState',
              data: { tag: tagName },
            });
            return;
          }
        }

        // 3. Explicit toggle handler or boolean negation setter
        if (
          EXPLICIT_TOGGLE_HANDLER_RE.test(onClickText) ||
          BOOLEAN_NEGATION_SETTER_RE.test(onClickText)
        ) {
          context.report({
            node: opening,
            messageId: 'missingToggleState',
            data: { tag: tagName },
          });
          return;
        }

        // 4. Filter / mode / selector button with conditional active className
        const classNameAttr = getAttr(attrs, 'className');
        if (classNameAttr) {
          const classNameText = sourceCode.getText(classNameAttr);
          if (CONDITIONAL_ACTIVE_CLASS_RE.test(classNameText)) {
            context.report({
              node: opening,
              messageId: 'missingToggleState',
              data: { tag: tagName },
            });
          }
        }
      },
    };
  },
};
