/**
 * ============================================================
 * FILE: eslint-rules/no-arbitrary-text-size.cjs
 * PURPOSE:
 *   Disallows arbitrary Tailwind pixel font-size utilities (`text-[...px]`,
 *   including responsive/state variants such as `sm:text-[10px]`) in favor
 *   of the semantic `@theme` typography scale (`text-display-xl`..`text-meta`)
 *   and the shared `<Text>` / `<MetricValue>` primitives in `@/components/ui`.
 *
 * RESPONSIBILITIES:
 *   - Inspect string literals and template literal quasis in TS/TSX files for
 *     arbitrary `text-[<N>px]` Tailwind utility tokens.
 *   - Support an optional `{ minAllowedPx: number }` option used solely by the
 *     ratcheted legacy allowlist (`eslint-arbitrary-text-size-legacy-allowlist.mjs`)
 *     so sub-10px utilities remain hard errors repository-wide while `>= 10px`
 *     legacy debt is ratcheted cleanly without inflating ESLint warning counts.
 *
 * ARCHITECTURE ROLE:
 *   Registered in `eslint-rules/index.cjs` and enforced as an error in
 *   `eslint.config.js` for `src/**\/*.{ts,tsx}`. Verified by
 *   `scripts/qa/verify-typography-guardrails.test.mjs`.
 *
 * KEY ELEMENTS:
 *   - ARBITRARY_TEXT_PX_RE: matches `(variant:)*text-[<number>px]` tokens
 *   - `sub10pxTextSize` & `arbitraryTextSize` diagnostic messageIds
 *
 * DEPENDENCIES:
 *   - None (pure ESLint AST rule)
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial implementation banning arbitrary `text-[...px]` classes.
 * ============================================================
 */

const ARBITRARY_TEXT_PX_RE =
  /(?:^|[\s"'`])((?:[a-z0-9-]+:)*text-\[(\d+(?:\.\d+)?)px\])(?=$|[\s"'`])/g;

function isIgnoredParent(node) {
  const parent = node.parent;
  if (!parent) return false;
  return (
    parent.type === 'ImportDeclaration' ||
    parent.type === 'ExportNamedDeclaration' ||
    parent.type === 'ExportAllDeclaration' ||
    parent.type === 'TSLiteralType'
  );
}

function checkTextValue(context, node, rawText, minAllowedPx) {
  if (!rawText || rawText.indexOf('text-[') === -1) return;

  ARBITRARY_TEXT_PX_RE.lastIndex = 0;
  let match;
  while ((match = ARBITRARY_TEXT_PX_RE.exec(rawText)) !== null) {
    const token = match[1];
    const px = Number.parseFloat(match[2]);
    if (!Number.isFinite(px)) continue;

    if (typeof minAllowedPx === 'number' && px >= minAllowedPx) {
      continue;
    }

    context.report({
      node,
      messageId: px < 10 ? 'sub10pxTextSize' : 'arbitraryTextSize',
      data: { token },
    });
  }
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow arbitrary Tailwind pixel text-size utilities (`text-[...px]`) in favor of semantic `@theme` typography tokens and `<Text>` / `<MetricValue>` primitives.',
      category: 'Design System',
      recommended: true,
    },
    messages: {
      sub10pxTextSize:
        'Sub-10px arbitrary font-size utility "{{token}}" harms legibility. Use <Text variant="meta"> / <MetricValue variant="meta"> or the semantic `text-meta` (12px) token.',
      arbitraryTextSize:
        'Arbitrary pixel font-size utility "{{token}}" bypasses the @theme typography scale. Use <Text> or <MetricValue> from @/components/ui (or semantic `text-meta`, `text-small`, `text-body`, `text-h3`..`text-display-xl` tokens).',
    },
    schema: [
      {
        type: 'object',
        properties: {
          minAllowedPx: {
            type: 'number',
            minimum: 0,
          },
        },
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    const options = (context.options && context.options[0]) || {};
    const minAllowedPx =
      typeof options.minAllowedPx === 'number' ? options.minAllowedPx : null;

    return {
      Literal(node) {
        if (typeof node.value !== 'string') return;
        if (isIgnoredParent(node)) return;
        checkTextValue(context, node, node.value, minAllowedPx);
      },
      TemplateElement(node) {
        if (!node.value || typeof node.value.cooked !== 'string') return;
        checkTextValue(context, node, node.value.cooked, minAllowedPx);
      },
    };
  },
};
