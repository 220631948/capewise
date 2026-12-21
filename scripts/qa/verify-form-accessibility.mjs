#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/verify-form-accessibility.mjs
 * PURPOSE:
 *   Static AST gate that scans all non-test TSX files under src/ and fails
 *   when any non-hidden form control (<input>, <select>, <textarea>, <Input>,
 *   <Textarea>) lacks a programmatic label.
 *
 * RESPONSIBILITIES:
 *   - Parse TSX files with the TypeScript compiler AST
 *   - Verify every non-hidden form control is labeled via FormField,
 *     FormFieldControl, an associated <label htmlFor> / <Label htmlFor>,
 *     an enclosing <label> / <Label>, aria-label, or aria-labelledby
 *   - Exit 0 when zero unlabeled controls exist, exit 1 with file:line
 *     diagnostics otherwise
 *
 * ARCHITECTURE ROLE:
 *   Accessibility regression gate invoked by `npm run qa:form-a11y` and the
 *   CI `validate` job.
 *
 * KEY ELEMENTS:
 *   - findUnlabeledFormControls(sourceText, filePath)
 *   - scanFormAccessibility(rootDir)
 *
 * DEPENDENCIES:
 *   - typescript (compiler AST parser)
 *   - node:fs, node:path, node:url
 * ============================================================
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const NATIVE_CONTROL_TAGS = new Set(['input', 'select', 'textarea']);
const UI_CONTROL_TAGS = new Set(['Input', 'Textarea']);
const CONTROL_TAGS = new Set([...NATIVE_CONTROL_TAGS, ...UI_CONTROL_TAGS]);
const LABEL_TAGS = new Set(['label', 'Label']);

/**
 * UI primitive definitions that forward caller props and consume FormFieldContext
 * directly on their underlying native element.
 */
const PRIMITIVE_ALLOWLIST = new Set([
  'src/components/ui/Input.tsx',
  'src/components/ui/Textarea.tsx',
]);

function normalizePath(filePath) {
  return filePath.split(path.sep).join('/');
}

function getTagName(tagNameNode) {
  if (!tagNameNode) return '';
  if (ts.isIdentifier(tagNameNode)) return tagNameNode.text;
  return tagNameNode.getText();
}

function getAttr(attributes, name) {
  for (const prop of attributes.properties) {
    if (ts.isJsxAttribute(prop) && prop.name.getText() === name) {
      return prop;
    }
  }
  return null;
}

function getAttrValueKey(attr, sourceFile) {
  if (!attr || !attr.initializer) return null;
  if (ts.isStringLiteral(attr.initializer)) {
    const val = attr.initializer.text.trim();
    return val.length > 0 ? `str:${val}` : null;
  }
  if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
    const expr = attr.initializer.expression;
    if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
      const val = expr.text.trim();
      return val.length > 0 ? `str:${val}` : null;
    }
    const text = expr.getText(sourceFile).replace(/\s+/g, '');
    return text.length > 0 ? `expr:${text}` : null;
  }
  return null;
}

function hasNonEmptyAriaAttr(attributes, sourceFile) {
  const ariaLabel = getAttr(attributes, 'aria-label');
  if (getAttrValueKey(ariaLabel, sourceFile)) return true;
  const ariaLabelledBy = getAttr(attributes, 'aria-labelledby');
  if (getAttrValueKey(ariaLabelledBy, sourceFile)) return true;
  return false;
}

function getInputType(attributes) {
  const typeAttr = getAttr(attributes, 'type');
  if (!typeAttr || !typeAttr.initializer) return null;
  if (ts.isStringLiteral(typeAttr.initializer)) {
    return typeAttr.initializer.text.trim().toLowerCase();
  }
  if (
    ts.isJsxExpression(typeAttr.initializer) &&
    typeAttr.initializer.expression &&
    ts.isStringLiteral(typeAttr.initializer.expression)
  ) {
    return typeAttr.initializer.expression.text.trim().toLowerCase();
  }
  return null;
}

/**
 * Pure AST analyzer exported for unit testing and CLI scanning.
 *
 * @param {string} sourceText
 * @param {string} [filePath='input.tsx']
 * @returns {Array<{ file: string; line: number; tag: string; type: string | null }>}
 */
export function findUnlabeledFormControls(sourceText, filePath = 'input.tsx') {
  const normalizedFile = normalizePath(filePath);
  if (PRIMITIVE_ALLOWLIST.has(normalizedFile)) {
    return [];
  }

  const sourceFile = ts.createSourceFile(
    normalizedFile,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );

  // Pass 1: collect all htmlFor targets from <label> / <Label> elements in this file.
  const labelForKeys = new Set();
  function collectLabels(node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = getTagName(node.tagName);
      if (LABEL_TAGS.has(tag)) {
        const htmlForAttr = getAttr(node.attributes, 'htmlFor');
        const key = getAttrValueKey(htmlForAttr, sourceFile);
        if (key) labelForKeys.add(key);
      }
    }
    ts.forEachChild(node, collectLabels);
  }
  collectLabels(sourceFile);

  // Pass 2: walk JSX tree tracking enclosing label / FormField / FormFieldControl ancestors.
  const findings = [];
  function visit(node, ctx) {
    if (ts.isJsxElement(node)) {
      const tag = getTagName(node.openingElement.tagName);
      if (CONTROL_TAGS.has(tag)) {
        checkControl(node.openingElement, tag, ctx);
      }
      const isFormField = tag === 'FormField';
      const nextCtx = {
        insideLabel: ctx.insideLabel || LABEL_TAGS.has(tag),
        insideFormField: ctx.insideFormField || isFormField,
        insideFormFieldControl:
          ctx.insideFormFieldControl || (ctx.insideFormField && tag === 'FormFieldControl'),
        isDirectChildOfFormField: isFormField,
      };
      for (const child of node.children) {
        visit(child, nextCtx);
      }
      return;
    }

    if (ts.isJsxSelfClosingElement(node)) {
      const tag = getTagName(node.tagName);
      if (CONTROL_TAGS.has(tag)) {
        checkControl(node, tag, ctx);
      }
      return;
    }

    ts.forEachChild(node, (child) =>
      visit(child, {
        ...ctx,
        isDirectChildOfFormField: false,
      })
    );
  }

  function checkControl(elementNode, tag, ctx) {
    const attrs = elementNode.attributes;
    const inputType = tag === 'input' || tag === 'Input' ? getInputType(attrs) : null;
    if (inputType === 'hidden') return;

    if (hasNonEmptyAriaAttr(attrs, sourceFile)) return;
    if (ctx.insideLabel) return;

    // UI Kit primitives consume FormFieldContext automatically.
    if (UI_CONTROL_TAGS.has(tag) && ctx.insideFormField) return;

    // Direct native children of <FormField> are auto-wired via Radix Slot,
    // and nested native children inside <FormFieldControl> receive context props.
    if (
      NATIVE_CONTROL_TAGS.has(tag) &&
      ((ctx.insideFormField && ctx.insideFormFieldControl) || ctx.isDirectChildOfFormField)
    ) {
      return;
    }

    // Explicit id matching <label htmlFor={...}> / <Label htmlFor={...}>
    const idAttr = getAttr(attrs, 'id');
    const idKey = getAttrValueKey(idAttr, sourceFile);
    if (idKey && labelForKeys.has(idKey)) return;

    const { line } = sourceFile.getLineAndCharacterOfPosition(elementNode.getStart(sourceFile));
    findings.push({
      file: normalizedFile,
      line: line + 1,
      tag,
      type: inputType,
    });
  }

  visit(sourceFile, {
    insideLabel: false,
    insideFormField: false,
    insideFormFieldControl: false,
    isDirectChildOfFormField: false,
  });

  return findings;
}

function walkTsxFiles(dirPath, rootDir, out = []) {
  if (!fs.existsSync(dirPath)) return out;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules' || entry.name === 'dist') {
        continue;
      }
      walkTsxFiles(fullPath, rootDir, out);
    } else if (entry.isFile() && entry.name.endsWith('.tsx')) {
      if (entry.name.includes('.test.') || entry.name.includes('.spec.')) {
        continue;
      }
      out.push(path.relative(rootDir, fullPath));
    }
  }
  return out;
}

/**
 * Scan all non-test TSX files under `<rootDir>/src`.
 *
 * @param {string} [rootDir=process.cwd()]
 * @returns {{ filesScanned: number; findings: Array<{ file: string; line: number; tag: string; type: string | null }> }}
 */
export function scanFormAccessibility(rootDir = process.cwd()) {
  const srcDir = path.join(rootDir, 'src');
  const relFiles = walkTsxFiles(srcDir, rootDir).sort();
  const findings = [];

  for (const relFile of relFiles) {
    const absPath = path.join(rootDir, relFile);
    const sourceText = fs.readFileSync(absPath, 'utf8');
    findings.push(...findUnlabeledFormControls(sourceText, relFile));
  }

  return { filesScanned: relFiles.length, findings };
}

function main() {
  const rootDir = process.cwd();
  const { filesScanned, findings } = scanFormAccessibility(rootDir);

  if (findings.length > 0) {
    console.error(
      `FAIL: Found ${findings.length} unlabeled form control(s) across ${filesScanned} TSX files:`
    );
    for (const f of findings) {
      const typeNote = f.type ? ` type="${f.type}"` : '';
      console.error(`  ${f.file}:${f.line} <${f.tag}${typeNote}>`);
    }
    console.error(
      'Remediate by wrapping with <FormField> (and <FormFieldControl> for native elements), associating <label htmlFor>/<Label htmlFor>, or providing a descriptive aria-label.'
    );
    process.exit(1);
  }

  console.log(`PASS: 0 unlabeled form controls across ${filesScanned} TSX files.`);
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  main();
}
