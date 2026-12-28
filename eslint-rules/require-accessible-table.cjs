/**
 * ============================================================
 * FILE: eslint-rules/require-accessible-table.cjs
 * PURPOSE:
 *   Static accessibility regression rule enforcing WCAG 2.2 SC 1.3.1
 *   (Info and Relationships) and preventing Failure F91 on JSX data tables.
 *
 * RESPONSIBILITIES:
 *   - Require every <table> and <Table> element (excluding role="presentation"
 *     and role="none") to declare an accessible name via a <caption> or
 *     <TableCaption> child, aria-label, aria-labelledby, or caption prop on <Table>.
 *   - Require every element with role="grid" (and every <DataGrid> call site)
 *     to declare an accessible name (aria-label, aria-labelledby, or caption on
 *     <table>) and contain at least one role="rowgroup" / <DataGridRowGroup>
 *     descendant.
 *   - Require every raw <th> element to declare a valid scope attribute
 *     ("col", "row", "colgroup", or "rowgroup").
 *   - Allow <TableHead> and <SortableTableHead> without explicit scope because
 *     they default scope="col" in src/components/ui/Table.tsx.
 *
 * ARCHITECTURE ROLE:
 *   Registered in eslint-rules/index.cjs and enforced as an error in
 *   eslint.config.js for src/**\/*.{ts,tsx}.
 * ============================================================
 */

const VALID_SCOPES = new Set(['col', 'row', 'colgroup', 'rowgroup']);
const PRESENTATIONAL_ROLES = new Set(['presentation', 'none']);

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

function hasNonEmptyProp(attr) {
  if (!attr || !attr.value) return false;
  if (attr.value.type === 'Literal') {
    return typeof attr.value.value === 'string' && attr.value.value.trim().length > 0;
  }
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
    if (
      expr.type === 'TemplateLiteral' &&
      expr.expressions.length === 0 &&
      expr.quasis.length === 1
    ) {
      const text = expr.quasis[0].value.cooked ?? expr.quasis[0].value.raw ?? '';
      return text.trim().length > 0;
    }
    return true;
  }
  return false;
}

function hasCaptionChild(children) {
  for (const child of children || []) {
    if (child.type === 'JSXElement') {
      const childTag = getTagName(child.openingElement.name);
      if (childTag === 'caption' || childTag === 'TableCaption') {
        return true;
      }
    }
  }
  return false;
}

function hasRowGroupInNode(node, allowNativeTableSections) {
  if (!node || typeof node !== 'object') return false;

  if (node.type === 'JSXElement') {
    const tag = getTagName(node.openingElement && node.openingElement.name);
    if (tag === 'DataGridRowGroup') {
      return true;
    }
    if (allowNativeTableSections && (tag === 'thead' || tag === 'tbody' || tag === 'tfoot')) {
      return true;
    }
    const roleVal = getStaticStringValue(
      getAttr((node.openingElement && node.openingElement.attributes) || [], 'role')
    );
    if (roleVal && roleVal.trim() === 'rowgroup') {
      return true;
    }
    return (node.children || []).some((child) => hasRowGroupInNode(child, allowNativeTableSections));
  }

  if (node.type === 'JSXFragment') {
    return (node.children || []).some((child) => hasRowGroupInNode(child, allowNativeTableSections));
  }

  if (node.type === 'JSXExpressionContainer') {
    return hasRowGroupInNode(node.expression, allowNativeTableSections);
  }

  if (node.type === 'ConditionalExpression') {
    return (
      hasRowGroupInNode(node.consequent, allowNativeTableSections) ||
      hasRowGroupInNode(node.alternate, allowNativeTableSections)
    );
  }

  if (node.type === 'LogicalExpression') {
    return (
      hasRowGroupInNode(node.left, allowNativeTableSections) ||
      hasRowGroupInNode(node.right, allowNativeTableSections)
    );
  }

  if (node.type === 'ArrayExpression') {
    return (node.elements || []).some((el) => hasRowGroupInNode(el, allowNativeTableSections));
  }

  if (node.type === 'CallExpression' && node.callee && node.callee.type === 'MemberExpression') {
    return (node.arguments || []).some((arg) => hasRowGroupInNode(arg, allowNativeTableSections));
  }

  if (node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression') {
    return hasRowGroupInNode(node.body, allowNativeTableSections);
  }

  if (node.type === 'BlockStatement') {
    return (node.body || []).some((stmt) => hasRowGroupInNode(stmt, allowNativeTableSections));
  }

  if (node.type === 'ReturnStatement') {
    return hasRowGroupInNode(node.argument, allowNativeTableSections);
  }

  return false;
}

function hasRowGroupDescendant(children, allowNativeTableSections) {
  return (children || []).some((child) => hasRowGroupInNode(child, allowNativeTableSections));
}

module.exports = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Require accessible table names on <table>/<Table> and valid scope attributes on raw <th> elements (WCAG 2.2 SC 1.3.1).',
      category: 'Accessibility',
      recommended: true,
    },
    messages: {
      missingTableName:
        '<{{tag}}> must have an accessible name via <caption>/<TableCaption>, aria-label, aria-labelledby, or caption prop (or role="presentation"/"none" for layout tables).',
      missingGridName:
        '<{{tag}}> with role="grid" must have an accessible name via aria-label or aria-labelledby (WCAG 2.2 SC 4.1.2).',
      missingGridRowgroup:
        '<{{tag}}> with role="grid" must wrap its rows in at least one role="rowgroup" or <DataGridRowGroup> container (WCAG 2.2 SC 1.3.1).',
      missingThScope:
        'Raw <th> must declare a valid scope attribute ("col", "row", "colgroup", or "rowgroup"), or use <TableHead> / <SortableTableHead>.',
      invalidThScope:
        'Invalid <th> scope "{{value}}". Use "col", "row", "colgroup", or "rowgroup".',
    },
    schema: [],
  },
  create(context) {
    return {
      JSXElement(node) {
        const opening = node.openingElement;
        const tagName = getTagName(opening.name);
        const roleVal = getStaticStringValue(getAttr(opening.attributes, 'role'));
        const normalizedRole = roleVal ? roleVal.trim() : null;
        const isTableElement = tagName === 'table' || tagName === 'Table';
        const isGridElement = normalizedRole === 'grid' || tagName === 'DataGrid';

        if (!isTableElement && !isGridElement) return;

        if (isTableElement && normalizedRole && PRESENTATIONAL_ROLES.has(normalizedRole)) {
          return;
        }

        const hasAriaLabel = hasNonEmptyProp(getAttr(opening.attributes, 'aria-label'));
        const hasAriaLabelledBy = hasNonEmptyProp(getAttr(opening.attributes, 'aria-labelledby'));
        const hasCaptionProp =
          tagName === 'Table' && hasNonEmptyProp(getAttr(opening.attributes, 'caption'));
        const hasCaptionEl = isTableElement && hasCaptionChild(node.children);

        if (!hasAriaLabel && !hasAriaLabelledBy && !hasCaptionProp && !hasCaptionEl) {
          context.report({
            node: opening,
            messageId: isTableElement ? 'missingTableName' : 'missingGridName',
            data: { tag: tagName || 'element' },
          });
        }

        if (isGridElement && !hasRowGroupDescendant(node.children, isTableElement)) {
          context.report({
            node: opening,
            messageId: 'missingGridRowgroup',
            data: { tag: tagName || 'element' },
          });
        }
      },

      JSXOpeningElement(node) {
        const tagName = getTagName(node.name);
        if (tagName !== 'th') return;

        const scopeAttr = getAttr(node.attributes, 'scope');
        if (!scopeAttr || !scopeAttr.value) {
          context.report({
            node,
            messageId: 'missingThScope',
          });
          return;
        }

        const staticScope = getStaticStringValue(scopeAttr);
        if (staticScope !== null) {
          if (!VALID_SCOPES.has(staticScope)) {
            context.report({
              node: scopeAttr,
              messageId: 'invalidThScope',
              data: { value: staticScope },
            });
          }
          return;
        }

        if (!hasNonEmptyProp(scopeAttr)) {
          context.report({
            node: scopeAttr,
            messageId: 'missingThScope',
          });
        }
      },
    };
  },
};
