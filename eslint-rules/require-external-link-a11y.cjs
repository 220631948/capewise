/**
 * ============================================================
 * FILE: eslint-rules/require-external-link-a11y.cjs
 * PURPOSE:
 *   Static accessibility guardrail enforcing WCAG 2.2 Technique G201
 *   (giving users advanced warning when opening a new window/tab) and
 *   SC 1.1.1 Non-text Content (hiding decorative ExternalLink icons
 *   inside links).
 *
 * RESPONSIBILITIES:
 *   - Flag raw `<a>`, `<Link>`, and `<motion.a>` elements with
 *     `target="_blank"` that omit an accessible new-tab cue (`sr-only`
 *     text or `aria-label`), guiding developers to use `InlineLink`.
 *   - Flag `<ExternalLink>` icon elements nested inside links (`<a>`,
 *     `<Link>`, `<InlineLink>`, `<motion.a>`) that omit
 *     `aria-hidden="true"`.
 *
 * ARCHITECTURE ROLE:
 *   Registered in eslint-rules/index.cjs and enforced as an error in
 *   eslint.config.js for src/**\/*.{ts,tsx}.
 * ============================================================
 */

const RAW_LINK_TAGS = new Set(['a', 'Link', 'motion.a']);
const ALL_LINK_TAGS = new Set(['a', 'Link', 'InlineLink', 'motion.a']);
const NEW_TAB_CUE_RE = /opens in (?:a )?new (?:tab|window)/i;

function getTagName(nameNode) {
  if (!nameNode) return null;
  if (nameNode.type === 'JSXIdentifier') {
    return nameNode.name;
  }
  if (
    nameNode.type === 'JSXMemberExpression' &&
    nameNode.object &&
    nameNode.object.type === 'JSXIdentifier' &&
    nameNode.property &&
    nameNode.property.type === 'JSXIdentifier'
  ) {
    return `${nameNode.object.name}.${nameNode.property.name}`;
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

function getStaticString(node) {
  if (!node) return null;
  if (node.type === 'Literal' && typeof node.value === 'string') {
    return node.value;
  }
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) {
    return node.quasis.map((q) => q.value.cooked ?? q.value.raw).join('');
  }
  return null;
}

function getStringAttrValue(attr) {
  if (!attr || !attr.value) return null;
  if (attr.value.type === 'Literal' && typeof attr.value.value === 'string') {
    return attr.value.value;
  }
  if (attr.value.type === 'JSXExpressionContainer') {
    return getStaticString(attr.value.expression);
  }
  return null;
}

function hasAriaHiddenTrue(attributes) {
  const attr = getAttr(attributes, 'aria-hidden');
  if (!attr) return false;
  if (!attr.value) return true;
  if (attr.value.type === 'Literal') {
    return attr.value.value === true || attr.value.value === 'true';
  }
  if (attr.value.type === 'JSXExpressionContainer') {
    const expr = attr.value.expression;
    return Boolean(expr && expr.type === 'Literal' && (expr.value === true || expr.value === 'true'));
  }
  return false;
}

function hasSrOnlyClass(attributes) {
  const attr = getAttr(attributes, 'className');
  const val = getStringAttrValue(attr);
  return Boolean(val && /\bsr-only\b/.test(val));
}

function extractTextFromChildren(children) {
  if (!Array.isArray(children)) return '';
  const parts = [];
  for (const child of children) {
    if (child.type === 'JSXText') {
      parts.push(child.value);
    } else if (child.type === 'JSXExpressionContainer') {
      const staticText = getStaticString(child.expression);
      if (staticText) parts.push(staticText);
    } else if (child.type === 'JSXElement' || child.type === 'JSXFragment') {
      parts.push(extractTextFromChildren(child.children));
    }
  }
  return parts.join(' ');
}

function hasDescendantNewTabCue(children, insideSrOnly = false) {
  if (!Array.isArray(children)) return false;
  for (const child of children) {
    if (child.type === 'JSXText' && insideSrOnly && NEW_TAB_CUE_RE.test(child.value)) {
      return true;
    }
    if (child.type === 'JSXExpressionContainer' && insideSrOnly) {
      const staticText = getStaticString(child.expression);
      if (staticText && NEW_TAB_CUE_RE.test(staticText)) {
        return true;
      }
    }
    if (child.type === 'JSXElement') {
      const isSr = insideSrOnly || hasSrOnlyClass(child.openingElement.attributes);
      if (isSr && NEW_TAB_CUE_RE.test(extractTextFromChildren(child.children))) {
        return true;
      }
      if (hasDescendantNewTabCue(child.children, isSr)) {
        return true;
      }
    }
    if (child.type === 'JSXFragment') {
      if (hasDescendantNewTabCue(child.children, insideSrOnly)) {
        return true;
      }
    }
  }
  return false;
}

function hasAriaLabelNewTabCue(attributes) {
  const ariaLabelAttr = getAttr(attributes, 'aria-label');
  if (!ariaLabelAttr || !ariaLabelAttr.value) return false;
  const staticVal = getStringAttrValue(ariaLabelAttr);
  if (staticVal && NEW_TAB_CUE_RE.test(staticVal)) {
    return true;
  }
  if (
    ariaLabelAttr.value.type === 'JSXExpressionContainer' &&
    ariaLabelAttr.value.expression &&
    ariaLabelAttr.value.expression.type === 'TemplateLiteral'
  ) {
    const quasisText = ariaLabelAttr.value.expression.quasis
      .map((q) => q.value.cooked ?? q.value.raw ?? '')
      .join(' ');
    return NEW_TAB_CUE_RE.test(quasisText);
  }
  return false;
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Require target="_blank" links to announce new-tab behavior (preferably via InlineLink) and decorative ExternalLink icons inside links to set aria-hidden="true".',
      category: 'Accessibility',
      recommended: true,
    },
    messages: {
      rawExternalLinkMissingCue:
        'Raw <{{tag}} target="_blank"> omits an accessible new-tab cue (WCAG 2.2 G201). Use <InlineLink external> (with variant="plain" for non-prose layouts) or include an sr-only "(opens in new tab)" cue.',
      unhiddenExternalLinkIcon:
        'Decorative <ExternalLink> icon inside a link must set aria-hidden="true" (WCAG 2.2 SC 1.1.1) or use InlineLink with showExternalIcon.',
    },
    schema: [],
  },
  create(context) {
    let linkDepth = 0;

    return {
      JSXElement(node) {
        const opening = node.openingElement;
        const tagName = getTagName(opening.name);

        if (tagName === 'ExternalLink' && linkDepth > 0) {
          if (!hasAriaHiddenTrue(opening.attributes)) {
            context.report({
              node: opening,
              messageId: 'unhiddenExternalLinkIcon',
            });
          }
        }

        if (tagName && RAW_LINK_TAGS.has(tagName)) {
          const targetAttr = getAttr(opening.attributes, 'target');
          const targetVal = getStringAttrValue(targetAttr);
          if (targetVal === '_blank') {
            const hasCue =
              hasAriaLabelNewTabCue(opening.attributes) ||
              hasDescendantNewTabCue(node.children || []);
            if (!hasCue) {
              context.report({
                node: targetAttr || opening,
                messageId: 'rawExternalLinkMissingCue',
                data: { tag: tagName },
              });
            }
          }
        }

        if (tagName && ALL_LINK_TAGS.has(tagName)) {
          linkDepth += 1;
        }
      },
      'JSXElement:exit'(node) {
        const tagName = getTagName(node.openingElement.name);
        if (tagName && ALL_LINK_TAGS.has(tagName)) {
          linkDepth = Math.max(0, linkDepth - 1);
        }
      },
    };
  },
};
