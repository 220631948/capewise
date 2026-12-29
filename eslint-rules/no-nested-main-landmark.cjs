/**
 * ============================================================
 * FILE: eslint-rules/no-nested-main-landmark.cjs
 * PURPOSE:
 *   Static accessibility regression rule enforcing single-shell ownership
 *   of the <main> landmark and #main-content skip-link target across src/.
 *   Prevents nested or duplicate main landmarks (WCAG 2.2 SC 1.3.1 Info
 *   and Relationships, SC 2.4.1 Bypass Blocks).
 *
 * RESPONSIBILITIES:
 *   - Disallow JSX <main> (and <motion.main>) elements outside the explicit
 *     shell allowlist.
 *   - Disallow role="main" outside the explicit shell allowlist.
 *   - Disallow id="main-content" outside the explicit shell allowlist.
 *   - Allow approved top-level shells: PublicLayout, AppLayout, and MapShell
 *     (plus unit test fixtures under __tests__ or *.test.* / *.spec.*).
 *
 * ARCHITECTURE ROLE:
 *   Registered in eslint-rules/index.cjs and enforced as an error in
 *   eslint.config.js for src/**\/*.{ts,tsx}.
 * ============================================================
 */

const ALLOWED_SHELL_FILES = [
  'src/layouts/PublicLayout.tsx',
  'src/layouts/AppLayout.tsx',
  'src/components/map/MapShell.tsx',
  'src/components/share/SharedSnapshotChrome.tsx',
];

function normalizePath(filePath) {
  return String(filePath || '').replace(/\\/g, '/');
}

function isAllowedShellFile(filePath) {
  const normalized = normalizePath(filePath);
  if (!normalized || normalized === '<input>') return false;
  return ALLOWED_SHELL_FILES.some(
    (allowed) => normalized === allowed || normalized.endsWith(`/${allowed}`)
  );
}

function isTestFile(filePath) {
  const normalized = normalizePath(filePath);
  return /(?:^|\/)__tests__\//.test(normalized) || /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(normalized);
}

function getTagName(nameNode) {
  if (!nameNode) return null;
  if (nameNode.type === 'JSXIdentifier') {
    return nameNode.name;
  }
  if (
    nameNode.type === 'JSXMemberExpression' &&
    nameNode.object &&
    nameNode.object.type === 'JSXIdentifier' &&
    nameNode.object.name === 'motion' &&
    nameNode.property &&
    nameNode.property.type === 'JSXIdentifier'
  ) {
    return `motion.${nameNode.property.name}`;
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
  if (attr.value.type === 'JSXExpressionContainer' && attr.value.expression) {
    const expr = attr.value.expression;
    if (expr.type === 'Literal' && typeof expr.value === 'string') {
      return expr.value;
    }
    if (
      expr.type === 'TemplateLiteral' &&
      expr.expressions.length === 0 &&
      expr.quasis.length === 1
    ) {
      return expr.quasis[0].value.cooked;
    }
  }
  return null;
}

module.exports = {
  ALLOWED_SHELL_FILES,
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow <main>, role="main", and id="main-content" outside approved top-level shells to satisfy WCAG 2.2 SC 1.3.1 and SC 2.4.1.',
      category: 'Accessibility',
      recommended: true,
    },
    messages: {
      noMainElement:
        'Do not render <{{tag}}> outside approved shell layouts (AppLayout, PublicLayout, MapShell). AppLayout already owns the sole top-level <main id="main-content"> for /app/* routes; use a <div> here instead.',
      noMainRole:
        'Do not set role="main" outside approved shell layouts (AppLayout, PublicLayout, MapShell). AppLayout already owns the sole main landmark for /app/* routes.',
      noMainContentId:
        'Do not set id="main-content" outside approved shell layouts (AppLayout, PublicLayout, MapShell). AppLayout already owns #main-content as the skip-link target.',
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

    if (isAllowedShellFile(filename) || isTestFile(filename)) {
      return {};
    }

    return {
      JSXOpeningElement(node) {
        const tagName = getTagName(node.name);
        if (tagName === 'main' || tagName === 'motion.main') {
          context.report({
            node: node.name,
            messageId: 'noMainElement',
            data: { tag: tagName },
          });
        }

        const roleAttr = getAttr(node.attributes, 'role');
        if (getStringAttrValue(roleAttr) === 'main') {
          context.report({
            node: roleAttr,
            messageId: 'noMainRole',
          });
        }

        const idAttr = getAttr(node.attributes, 'id');
        if (getStringAttrValue(idAttr) === 'main-content') {
          context.report({
            node: idAttr,
            messageId: 'noMainContentId',
          });
        }
      },
    };
  },
};
