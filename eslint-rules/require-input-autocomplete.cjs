/**
 * ============================================================
 * FILE: eslint-rules/require-input-autocomplete.cjs
 * PURPOSE:
 *   Static accessibility regression rule enforcing WCAG 2.2 SC 1.3.5
 *   (Identify Input Purpose, Level AA), Technique H98, and preventing
 *   Failure F107 on JSX <input> and <Input> elements.
 *
 * RESPONSIBILITIES:
 *   - Validate every static `autoComplete` attribute on <input>/<Input>
 *     against HTML Living Standard / WCAG 2.2 Section 7 tokens (rejecting
 *     invalid strings to prevent Failure F107).
 *   - Validate every static `purpose` prop on <Input> against supported
 *     `InputPurpose` tokens.
 *   - Require personal-data <input>/<Input> elements (email, password, tel,
 *     user display/full name, organization/workspace name, personal street
 *     address) to declare a valid `autoComplete` token, `<Input purpose="..." />`,
 *     or an explicit opt-out (`autoComplete="off"` or
 *     `data-autocomplete-scope="other-user" | "non-personal"`) for admin and
 *     third-party forms.
 *
 * ARCHITECTURE ROLE:
 *   Registered in eslint-rules/index.cjs and enforced as an error in
 *   eslint.config.js for src/**\/*.{ts,tsx}.
 * ============================================================
 */

const VALID_INPUT_PURPOSES = new Set([
  'email',
  'name',
  'organization',
  'tel',
  'street-address',
  'current-password',
  'new-password',
]);

const VALID_OPT_OUT_SCOPES = new Set(['other-user', 'non-personal']);

const NON_PERSONAL_INPUT_TYPES = new Set([
  'checkbox',
  'radio',
  'file',
  'range',
  'color',
  'hidden',
  'number',
  'date',
  'time',
  'datetime-local',
  'month',
  'week',
  'button',
  'submit',
  'reset',
  'image',
  'search',
]);

const PERSONAL_INPUT_TYPES = new Set(['email', 'password', 'tel']);

const ADDRESS_TYPE_TOKENS = new Set(['shipping', 'billing']);

const CONTACT_MODIFIER_TOKENS = new Set(['home', 'work', 'mobile', 'fax', 'pager']);

const CONTACT_FIELD_TOKENS = new Set([
  'tel',
  'tel-country-code',
  'tel-national',
  'tel-area-code',
  'tel-local',
  'tel-local-prefix',
  'tel-local-suffix',
  'tel-extension',
  'email',
  'impp',
]);

const STANDARD_FIELD_TOKENS = new Set([
  'name',
  'honorific-prefix',
  'given-name',
  'additional-name',
  'family-name',
  'honorific-suffix',
  'nickname',
  'organization-title',
  'username',
  'new-password',
  'current-password',
  'one-time-code',
  'organization',
  'street-address',
  'address-line1',
  'address-line2',
  'address-line3',
  'address-level4',
  'address-level3',
  'address-level2',
  'address-level1',
  'country',
  'country-name',
  'postal-code',
  'cc-name',
  'cc-given-name',
  'cc-additional-name',
  'cc-family-name',
  'cc-number',
  'cc-exp',
  'cc-exp-month',
  'cc-exp-year',
  'cc-csc',
  'cc-type',
  'transaction-currency',
  'transaction-amount',
  'language',
  'bday',
  'bday-day',
  'bday-month',
  'bday-year',
  'sex',
  'url',
  'photo',
  ...CONTACT_FIELD_TOKENS,
]);

const SEARCH_FILTER_PATTERN = /\b(search|filter|query)\b/i;

const PERSONAL_DATA_PATTERNS = [
  /\be[-_]?mail\b|email/i,
  /\b(password|passwd|passcode)\b/i,
  /\b(full|display|first|last|given|family|your|user)[\s_-]*name\b/i,
  /\b(org(?:anization)?|company|workspace)[\s_-]*name\b/i,
  /\btenant[\s_-]*(?:org[\s_-]*)?name\b/i,
  /\b(phone|mobile|telephone|tel)[\s_-]*(number|no)?\b/i,
  /\b(street|postal|home|mailing)[\s_-]*address\b/i,
];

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

function hasDynamicTruthyProp(attr) {
  if (!attr || !attr.value) return false;
  if (attr.value.type === 'JSXExpressionContainer') {
    const expr = attr.value.expression;
    if (!expr || expr.type === 'JSXEmptyExpression') return false;
    if (expr.type === 'Literal') {
      if (expr.value === null || expr.value === false) return false;
      if (typeof expr.value === 'string') return expr.value.trim().length > 0;
      return true;
    }
    if (expr.type === 'Identifier' && expr.name === 'undefined') {
      return false;
    }
    return true;
  }
  return false;
}

/**
 * Splits camelCase / kebab-case / snake_case identifiers into space-separated words
 * so word-boundary regexes match e.g. `tenantName`, `profileDisplayName`, `recoveryEmail`.
 */
function normalizeIdentifierText(value) {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();
}

/**
 * Validates an HTML Living Standard / WCAG 2.2 Section 7 autocomplete attribute string.
 * Returns:
 *   - 'off' | 'on' | 'token' when valid
 *   - null when invalid (WCAG 2.2 Failure F107)
 */
function classifyAutoCompleteValue(rawValue) {
  if (typeof rawValue !== 'string') return null;
  const trimmed = rawValue.trim();
  if (!trimmed) return null;

  const tokens = trimmed.toLowerCase().split(/\s+/);
  if (tokens.length === 1) {
    if (tokens[0] === 'off') return 'off';
    if (tokens[0] === 'on') return 'on';
  }

  let idx = 0;

  // Optional section-* token
  if (idx < tokens.length && tokens[idx].startsWith('section-')) {
    if (tokens[idx].length <= 'section-'.length) return null;
    idx += 1;
  }

  // Optional shipping / billing token
  if (idx < tokens.length && ADDRESS_TYPE_TOKENS.has(tokens[idx])) {
    idx += 1;
  }

  // Optional contact modifier (only valid before a contact field token)
  let hasContactModifier = false;
  if (idx < tokens.length && CONTACT_MODIFIER_TOKENS.has(tokens[idx])) {
    hasContactModifier = true;
    idx += 1;
  }

  // Required field name token
  if (idx >= tokens.length) return null;
  const fieldToken = tokens[idx];
  if (hasContactModifier) {
    if (!CONTACT_FIELD_TOKENS.has(fieldToken)) return null;
  } else if (!STANDARD_FIELD_TOKENS.has(fieldToken)) {
    return null;
  }
  idx += 1;

  // Optional trailing webauthn token
  if (idx < tokens.length && tokens[idx] === 'webauthn') {
    idx += 1;
  }

  if (idx !== tokens.length) return null;
  return 'token';
}

function isPersonalDataInput(attributes, staticType) {
  if (staticType && PERSONAL_INPUT_TYPES.has(staticType.toLowerCase())) {
    return true;
  }

  const idVal = getStaticStringValue(getAttr(attributes, 'id')) || '';
  const nameVal = getStaticStringValue(getAttr(attributes, 'name')) || '';
  const ariaLabelVal = getStaticStringValue(getAttr(attributes, 'aria-label')) || '';
  const placeholderVal = getStaticStringValue(getAttr(attributes, 'placeholder')) || '';

  const normalizedSignals = [idVal, nameVal, ariaLabelVal, placeholderVal]
    .filter(Boolean)
    .map(normalizeIdentifierText);

  if (normalizedSignals.length === 0) return false;

  const combined = normalizedSignals.join(' ');
  if (SEARCH_FILTER_PATTERN.test(combined)) {
    return false;
  }

  return PERSONAL_DATA_PATTERNS.some((pattern) => pattern.test(combined));
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Require valid HTML autoComplete tokens or Input purpose props on personal-data inputs and reject invalid tokens (WCAG 2.2 SC 1.3.5 / H98 / F107).',
      category: 'Accessibility',
      recommended: true,
    },
    messages: {
      missingAutoComplete:
        '<{{tag}}> appears to collect personal user data without a valid autoComplete token or Input purpose prop (WCAG 2.2 SC 1.3.5). Add a valid WCAG Section 7 token (or purpose="..."), or explicitly opt out with autoComplete="off" or data-autocomplete-scope="other-user" on admin/third-party forms.',
      invalidAutoComplete:
        'Invalid autoComplete value "{{value}}" on <{{tag}}> (WCAG 2.2 Failure F107). Use a valid HTML Living Standard / WCAG 2.2 Section 7 token (e.g. "email", "name", "organization", "current-password", "new-password") or "off".',
      invalidPurpose:
        'Invalid purpose value "{{value}}" on <Input>. Use one of: email, name, organization, tel, street-address, current-password, new-password.',
    },
    schema: [],
  },

  create(context) {
    return {
      JSXOpeningElement(node) {
        const tagName = getTagName(node.name);
        if (tagName !== 'input' && tagName !== 'Input') return;

        const attrs = node.attributes || [];
        const autoCompleteAttr = getAttr(attrs, 'autoComplete');
        const purposeAttr = tagName === 'Input' ? getAttr(attrs, 'purpose') : null;
        const scopeAttr = getAttr(attrs, 'data-autocomplete-scope');

        let hasValidAutoComplete = false;
        let hasValidPurpose = false;

        if (autoCompleteAttr) {
          const staticAc = getStaticStringValue(autoCompleteAttr);
          if (staticAc !== null) {
            const classification = classifyAutoCompleteValue(staticAc);
            if (!classification) {
              context.report({
                node: autoCompleteAttr,
                messageId: 'invalidAutoComplete',
                data: { value: staticAc, tag: tagName },
              });
              return;
            }
            if (classification === 'token' || classification === 'off') {
              hasValidAutoComplete = true;
            }
          } else if (hasDynamicTruthyProp(autoCompleteAttr)) {
            hasValidAutoComplete = true;
          }
        }

        if (purposeAttr) {
          const staticPurpose = getStaticStringValue(purposeAttr);
          if (staticPurpose !== null) {
            if (!VALID_INPUT_PURPOSES.has(staticPurpose)) {
              context.report({
                node: purposeAttr,
                messageId: 'invalidPurpose',
                data: { value: staticPurpose },
              });
              return;
            }
            hasValidPurpose = true;
          } else if (hasDynamicTruthyProp(purposeAttr)) {
            hasValidPurpose = true;
          }
        }

        const staticScope = getStaticStringValue(scopeAttr);
        const hasExplicitScopeOptOut =
          staticScope !== null && VALID_OPT_OUT_SCOPES.has(staticScope.trim());

        if (hasValidAutoComplete || hasValidPurpose || hasExplicitScopeOptOut) {
          return;
        }

        const staticType = getStaticStringValue(getAttr(attrs, 'type'));
        if (staticType && NON_PERSONAL_INPUT_TYPES.has(staticType.toLowerCase())) {
          return;
        }

        const staticRole = getStaticStringValue(getAttr(attrs, 'role'));
        if (staticRole && (staticRole === 'searchbox' || staticRole === 'combobox')) {
          return;
        }

        if (isPersonalDataInput(attrs, staticType)) {
          context.report({
            node,
            messageId: 'missingAutoComplete',
            data: { tag: tagName },
          });
        }
      },
    };
  },
};
