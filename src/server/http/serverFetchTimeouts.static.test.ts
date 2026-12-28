/**
 * ============================================================
 * FILE: src/server/http/serverFetchTimeouts.static.test.ts
 * PURPOSE:
 *   Static CI guardrail ensuring every outbound fetch() call in
 *   server.ts and non-test files under src/server/ attaches an
 *   explicit timeout signal or delegates to fetchWithTimeout().
 *
 * RESPONSIBILITIES:
 *   - Walk server.ts and src/server/** (excluding tests and fetchWithTimeout.ts)
 *   - Parse each file with TypeScript's AST parser to inspect direct fetch() calls
 *   - Fail if any fetch() call omits a signal property in its RequestInit argument
 *   - Self-test the detector against synthetic unbounded and bounded snippets
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

interface UnboundedFetchViolation {
  file: string;
  line: number;
  snippet: string;
}

const REPO_ROOT = process.cwd();
const ALLOWLISTED_FILES = new Set([
  path.normalize('src/server/http/fetchWithTimeout.ts'),
]);

function isTestFile(filePath: string): boolean {
  const base = path.basename(filePath);
  return (
    base.includes('.test.') ||
    base.includes('.spec.') ||
    filePath.includes(`${path.sep}__tests__${path.sep}`)
  );
}

function collectServerFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectServerFiles(fullPath));
    } else if (
      entry.isFile() &&
      /\.(ts|tsx|js|mjs|cjs)$/.test(entry.name) &&
      !isTestFile(fullPath)
    ) {
      results.push(fullPath);
    }
  }
  return results;
}

function hasSignalProperty(arg: ts.Expression | undefined): boolean {
  if (!arg) return false;
  if (ts.isObjectLiteralExpression(arg)) {
    for (const prop of arg.properties) {
      if (ts.isPropertyAssignment(prop)) {
        const name = ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)
          ? prop.name.text
          : '';
        if (name === 'signal') return true;
      } else if (ts.isShorthandPropertyAssignment(prop)) {
        if (prop.name.text === 'signal') return true;
      }
    }
  }
  return false;
}

export function findUnboundedFetchCalls(sourceText: string, fileLabel: string): UnboundedFetchViolation[] {
  const sourceFile = ts.createSourceFile(fileLabel, sourceText, ts.ScriptTarget.Latest, true);
  const violations: UnboundedFetchViolation[] = [];

  function visit(node: ts.Node): void {
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      const isGlobalFetch =
        (ts.isIdentifier(expr) && expr.text === 'fetch') ||
        (ts.isPropertyAccessExpression(expr) &&
          ts.isIdentifier(expr.expression) &&
          expr.expression.text === 'globalThis' &&
          expr.name.text === 'fetch');

      if (isGlobalFetch) {
        const initArg = node.arguments[1];
        if (!hasSignalProperty(initArg)) {
          const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
          violations.push({
            file: fileLabel,
            line: line + 1,
            snippet: node.getText(sourceFile).replace(/\s+/g, ' ').slice(0, 120),
          });
        }
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return violations;
}

describe('server fetch timeout static CI guardrail', () => {
  it('flags synthetic unbounded fetch() calls and allows bounded ones', () => {
    const unbounded = findUnboundedFetchCalls(
      `async function bad() { return fetch('https://example.com/api'); }`,
      'synthetic-bad.ts'
    );
    assert.strictEqual(unbounded.length, 1);
    assert.strictEqual(unbounded[0].line, 1);

    const unboundedWithOpts = findUnboundedFetchCalls(
      `async function bad2() { return fetch('https://example.com/api', { method: 'POST', body: '{}' }); }`,
      'synthetic-bad2.ts'
    );
    assert.strictEqual(unboundedWithOpts.length, 1);

    const bounded = findUnboundedFetchCalls(
      `async function good() {
        await fetch('https://example.com/a', { signal: AbortSignal.timeout(8000) });
        await fetchWithTimeout('https://example.com/b', { provider: 'google_maps' });
      }`,
      'synthetic-good.ts'
    );
    assert.strictEqual(bounded.length, 0);
  });

  it('verifies zero unbounded fetch() calls remain in server.ts and src/server/**', () => {
    const files = [
      path.join(REPO_ROOT, 'server.ts'),
      ...collectServerFiles(path.join(REPO_ROOT, 'src', 'server')),
    ];

    const allViolations: UnboundedFetchViolation[] = [];
    for (const absPath of files) {
      const relPath = path.normalize(path.relative(REPO_ROOT, absPath));
      if (ALLOWLISTED_FILES.has(relPath)) continue;
      const content = fs.readFileSync(absPath, 'utf8');
      allViolations.push(...findUnboundedFetchCalls(content, relPath));
    }

    assert.deepStrictEqual(
      allViolations,
      [],
      `Found unbounded server fetch() calls without explicit timeout signal or fetchWithTimeout():\n${allViolations
        .map((v) => `  - ${v.file}:${v.line}: ${v.snippet}`)
        .join('\n')}`
    );
  });
});
