/**
 * ============================================================
 * FILE: eslint-rules/require-label-in-name.cjs
 * PURPOSE:
 *   Static accessibility regression rule enforcing WCAG 2.2 SC 2.5.3
 *   Label in Name (Level A) on interactive JSX controls that specify both
 *   `aria-label` and visible text children.
 *
 * RESPONSIBILITIES:
 *   - Inspect interactive elements (`button`, `a`, `Button`, `Link`,
 *     `motion.button`, `motion.a`, and elements with `role="button"` or
 *     `role="link"`).
 *   - Extract visible static text (including conditional and optional
 *     logical branches), ignoring `aria-hidden` and `sr-only` descendants.
 *   - Exclude icon-only buttons and single-symbol buttons (`+`, `-`, `x`, etc.).
 *   - Flag `aria-label` overrides that omit or split the visible label phrase.
 *
 * ARCHITECTURE ROLE:
 *   Registered in eslint-rules/index.cjs and enforced as an error in
 *   eslint.config.js for src/**\/*.{ts,tsx}.
 * ============================================================
 */

const INTERACTIVE_TAGS = new Set(['button', 'a', 'Button', 'Link', 'motion.button', 'motion.a']);

const INTERACTIVE_ROLES = new Set(['button', 'link']);

// Single-character or symbol-only labels (e.g. "+", "-", "x", "×", "✕")
const SINGLE_SYMBOL_RE = /^[^a-z0-9]$|^[x×✕✖✗+]$/i;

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

function isAriaHidden(attributes) {
  const attr = getAttr(attributes, 'aria-hidden');
  if (!attr) return false;
  // Bare boolean attribute: <Icon aria-hidden />
  if (!attr.value) return true;
  if (attr.value.type === 'Literal') {
    return attr.value.value === true || attr.value.value === 'true';
  }
  if (attr.value.type === 'JSXExpressionContainer') {
    const expr = attr.value.expression;
    return expr && expr.type === 'Literal' && (expr.value === true || expr.value === 'true');
  }
  return false;
}

function isSrOnly(attributes) {
  const attr = getAttr(attributes, 'className');
  const val = getStringAttrValue(attr);
  if (!val) return false;
  return /\bsr-only\b/.test(val);
}

function isInteractiveElement(openingElement) {
  const tagName = getTagName(openingElement.name);
  if (tagName && INTERACTIVE_TAGS.has(tagName)) {
    return true;
  }
  const roleVal = getStringAttrValue(getAttr(openingElement.attributes, 'role'));
  return Boolean(roleVal && INTERACTIVE_ROLES.has(roleVal));
}

/**
 * Normalize text for WCAG 2.5.3 Label in Name matching:
 * - lowercase
 * - strip decorative punctuation while keeping alphanumeric words, dots before
 *   extensions (e.g. `.csv`), colons (e.g. `EPSG:4326`), and slashes
 * - collapse whitespace
 */
function normalizeForMatch(str) {
  return String(str)
    .toLowerCase()
    .replace(/[—–\-|·•,!?()[\]{}"'`~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isSingleSymbolOrEmpty(text) {
  const trimmed = String(text).replace(/\s+/g, ' ').trim();
  if (!trimmed) return true;
  if (SINGLE_SYMBOL_RE.test(trimmed)) return true;
  // Pure punctuation / symbols with no alphanumeric characters
  if (!/[a-z0-9]/i.test(trimmed)) return true;
  return false;
}

/**
 * Convert an expression into a list of possible string representations
 * for `aria-label`. Expressions inside template literals become ` * `
 * wildcards so static phrases are still checked without false positives.
 * Returns array of { value: string | null, branch: 'consequent' | 'alternate' | 'all', testText?: string }.
 */
function extractAriaLabelCandidates(attr, sourceCode) {
  if (!attr || !attr.value) return null;

  if (attr.value.type === 'Literal' && typeof attr.value.value === 'string') {
    return [{ value: attr.value.value, conditions: [] }];
  }

  if (attr.value.type !== 'JSXExpressionContainer') return null;
  const expr = attr.value.expression;
  if (!expr) return null;

  return extractExprStrings(expr, sourceCode);
}

function areConditionsCompatible(condsA, condsB) {
  if (!condsA || !condsB || condsA.length === 0 || condsB.length === 0) return true;
  for (const a of condsA) {
    for (const b of condsB) {
      if (a.testText === b.testText && a.branch !== b.branch) {
        return false;
      }
    }
  }
  return true;
}

function mergeConditions(condsA, condsB) {
  const map = new Map();
  for (const c of condsA || []) map.set(c.testText, c.branch);
  for (const c of condsB || []) map.set(c.testText, c.branch);
  return Array.from(map.entries()).map(([testText, branch]) => ({ testText, branch }));
}

function extractTemplateStrings(node, sourceCode) {
  let results = [{ value: '', conditions: [] }];

  for (let i = 0; i < node.quasis.length; i++) {
    const quasiText = node.quasis[i].value.cooked ?? node.quasis[i].value.raw;
    if (quasiText) {
      results = results.map((r) => ({ ...r, value: r.value + quasiText }));
    }
    if (i < node.expressions.length) {
      const expr = node.expressions[i];
      if (expr.type === 'ConditionalExpression') {
        const sub = extractExprStrings(expr, sourceCode);
        if (sub && sub.length > 0) {
          const next = [];
          for (const base of results) {
            for (const s of sub) {
              if (s.value === null) continue;
              if (!areConditionsCompatible(base.conditions, s.conditions)) {
                continue;
              }
              next.push({
                value: base.value + s.value,
                conditions: mergeConditions(base.conditions, s.conditions),
              });
            }
          }
          results = next.slice(0, 16);
          continue;
        }
      }
      results = results.map((r) => ({ ...r, value: `${r.value} * ` }));
    }
  }

  return results;
}

function extractExprStrings(expr, sourceCode) {
  if (!expr) return null;
  if (expr.type === 'Literal') {
    if (typeof expr.value === 'string') {
      return [{ value: expr.value, conditions: [] }];
    }
    if (expr.value === null) {
      return [{ value: null, conditions: [] }];
    }
    return null;
  }
  if (expr.type === 'Identifier' && expr.name === 'undefined') {
    return [{ value: null, conditions: [] }];
  }
  if (expr.type === 'TemplateLiteral') {
    return extractTemplateStrings(expr, sourceCode);
  }
  if (expr.type === 'ConditionalExpression') {
    const testText = sourceCode.getText(expr.test).trim();
    const cons = extractExprStrings(expr.consequent, sourceCode);
    const alt = extractExprStrings(expr.alternate, sourceCode);
    if (!cons || !alt) return null;
    return [
      ...cons.map((c) => ({
        ...c,
        conditions: mergeConditions([{ testText, branch: 'consequent' }], c.conditions),
      })),
      ...alt.map((a) => ({
        ...a,
        conditions: mergeConditions([{ testText, branch: 'alternate' }], a.conditions),
      })),
    ];
  }
  return null;
}

/**
 * Extract visible text variants from JSX children.
 * Returns an array of variants: { text: string, conditions: Array<{ testText, branch }> }
 */
function extractVisibleTextVariants(children, sourceCode) {
  let variants = [{ text: '', conditions: [] }];

  const appendText = (piece) => {
    if (!piece) return;
    variants = variants.map((v) => ({
      ...v,
      text: v.text ? `${v.text} ${piece}` : piece,
    }));
  };

  const combineVariants = (subVariants) => {
    if (!subVariants || subVariants.length === 0) return;
    const next = [];
    for (const base of variants) {
      for (const sub of subVariants) {
        if (!areConditionsCompatible(base.conditions, sub.conditions)) {
          continue;
        }
        const combinedText = [base.text, sub.text].filter(Boolean).join(' ');
        next.push({
          text: combinedText,
          conditions: mergeConditions(base.conditions, sub.conditions),
        });
      }
    }
    // Cap combinatorial explosion on complex JSX trees
    variants = next.slice(0, 16);
  };

  for (const child of children) {
    if (child.type === 'JSXText') {
      const cleaned = child.value.replace(/\s+/g, ' ').trim();
      if (cleaned) appendText(cleaned);
      continue;
    }

    if (child.type === 'JSXElement') {
      const opening = child.openingElement;
      if (isAriaHidden(opening.attributes) || isSrOnly(opening.attributes)) {
        continue;
      }
      const sub = extractVisibleTextVariants(child.children || [], sourceCode);
      combineVariants(sub);
      continue;
    }

    if (child.type === 'JSXFragment') {
      const sub = extractVisibleTextVariants(child.children || [], sourceCode);
      combineVariants(sub);
      continue;
    }

    if (child.type === 'JSXExpressionContainer') {
      const expr = child.expression;
      if (!expr || expr.type === 'JSXEmptyExpression') continue;

      if (
        expr.type === 'Literal' &&
        (typeof expr.value === 'string' || typeof expr.value === 'number')
      ) {
        appendText(String(expr.value));
        continue;
      }

      if (expr.type === 'TemplateLiteral' && expr.expressions.length === 0) {
        const s = expr.quasis.map((q) => q.value.cooked ?? q.value.raw).join('');
        if (s.trim()) appendText(s.trim());
        continue;
      }

      if (expr.type === 'ConditionalExpression') {
        const testText = sourceCode.getText(expr.test).trim();
        const consSub = extractNodeVisibleVariants(expr.consequent, sourceCode).map((v) => ({
          ...v,
          conditions: mergeConditions([{ testText, branch: 'consequent' }], v.conditions),
        }));
        const altSub = extractNodeVisibleVariants(expr.alternate, sourceCode).map((v) => ({
          ...v,
          conditions: mergeConditions([{ testText, branch: 'alternate' }], v.conditions),
        }));
        combineVariants([...consSub, ...altSub]);
        continue;
      }

      if (expr.type === 'LogicalExpression' && expr.operator === '&&') {
        const leftText = sourceCode.getText(expr.left).trim();
        const isNegated = expr.left.type === 'UnaryExpression' && expr.left.operator === '!';
        const normalizedTest = isNegated ? sourceCode.getText(expr.left.argument).trim() : leftText;
        const rightSub = extractNodeVisibleVariants(expr.right, sourceCode);
        const hasVisibleRight = rightSub.some((v) => !isSingleSymbolOrEmpty(v.text));
        if (hasVisibleRight) {
          const presentBranch = isNegated ? 'alternate' : 'consequent';
          const absentBranch = isNegated ? 'consequent' : 'alternate';
          combineVariants([
            ...rightSub.map((v) => ({
              ...v,
              conditions: mergeConditions(
                [{ testText: normalizedTest, branch: presentBranch }],
                v.conditions
              ),
            })),
            { text: '', conditions: [{ testText: normalizedTest, branch: absentBranch }] },
          ]);
        }
        continue;
      }
    }
  }

  return variants;
}

function extractNodeVisibleVariants(node, sourceCode) {
  if (!node) return [{ text: '', conditions: [] }];
  if (node.type === 'Literal') {
    if (typeof node.value === 'string' || typeof node.value === 'number') {
      return [{ text: String(node.value), conditions: [] }];
    }
    return [{ text: '', conditions: [] }];
  }
  if (node.type === 'JSXElement') {
    if (isAriaHidden(node.openingElement.attributes) || isSrOnly(node.openingElement.attributes)) {
      return [{ text: '', conditions: [] }];
    }
    return extractVisibleTextVariants(node.children || [], sourceCode);
  }
  if (node.type === 'JSXFragment') {
    return extractVisibleTextVariants(node.children || [], sourceCode);
  }
  if (node.type === 'ConditionalExpression') {
    const testText = sourceCode.getText(node.test).trim();
    const consSub = extractNodeVisibleVariants(node.consequent, sourceCode).map((v) => ({
      ...v,
      conditions: mergeConditions([{ testText, branch: 'consequent' }], v.conditions),
    }));
    const altSub = extractNodeVisibleVariants(node.alternate, sourceCode).map((v) => ({
      ...v,
      conditions: mergeConditions([{ testText, branch: 'alternate' }], v.conditions),
    }));
    return [...consSub, ...altSub];
  }
  return [{ text: '', conditions: [] }];
}

function ariaLabelContainsVisible(ariaLabelText, visibleText) {
  const normAria = normalizeForMatch(ariaLabelText);
  const normVisible = normalizeForMatch(visibleText);
  if (!normVisible) return true;
  if (normAria.includes(normVisible)) return true;

  // Also check stripping leading `+` when visible label starts with `+ ` (e.g. `+ Add to Deals`)
  const withoutLeadingPlus = normVisible.replace(/^\+\s*/, '');
  if (
    withoutLeadingPlus &&
    withoutLeadingPlus !== normVisible &&
    normAria.includes(withoutLeadingPlus)
  ) {
    return true;
  }

  return false;
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Require interactive controls with visible text and aria-label to include the visible label text inside aria-label (WCAG 2.2 SC 2.5.3 Label in Name).',
      category: 'Accessibility',
      recommended: true,
    },
    messages: {
      labelNotInName:
        'aria-label ("{{ariaLabel}}") must contain the visible label text ("{{visibleText}}") to satisfy WCAG 2.2 SC 2.5.3 Label in Name. Prefix aria-label with the visible label (G208), remove aria-label (G211), or move supplemental context to aria-describedby (ARIA1).',
    },
    schema: [],
  },
  create(context) {
    const sourceCode = context.sourceCode || context.getSourceCode();

    return {
      JSXElement(node) {
        const opening = node.openingElement;
        if (!isInteractiveElement(opening)) return;

        const ariaLabelAttr = getAttr(opening.attributes, 'aria-label');
        if (!ariaLabelAttr) return;

        const ariaCandidates = extractAriaLabelCandidates(ariaLabelAttr, sourceCode);
        if (!ariaCandidates || ariaCandidates.length === 0) return;

        const visibleVariants = extractVisibleTextVariants(node.children || [], sourceCode);
        const nonEmptyVisible = visibleVariants.filter((v) => !isSingleSymbolOrEmpty(v.text));
        if (nonEmptyVisible.length === 0) return;

        for (const visible of nonEmptyVisible) {
          for (const candidate of ariaCandidates) {
            // `aria-label={cond ? "..." : undefined}`: null/undefined branch has no override
            if (candidate.value === null) continue;

            // Skip mismatched branches when both aria-label and visible text branch on the same condition(s)
            if (!areConditionsCompatible(candidate.conditions, visible.conditions)) {
              continue;
            }

            if (!ariaLabelContainsVisible(candidate.value, visible.text)) {
              context.report({
                node: ariaLabelAttr,
                messageId: 'labelNotInName',
                data: {
                  ariaLabel: candidate.value.replace(/\s*\*\s*/g, '…').trim(),
                  visibleText: visible.text.trim(),
                },
              });
              return;
            }
          }
        }
      },
    };
  },
};
