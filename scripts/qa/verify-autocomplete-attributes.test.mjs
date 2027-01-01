/**
 * ============================================================
 * FILE: scripts/qa/verify-autocomplete-attributes.test.mjs
 * PURPOSE:
 *   Static accessibility regression test verifying WCAG 2.2 SC 1.3.5
 *   (Identify Input Purpose, Level AA) HTML `autoComplete` tokens on
 *   user-data inputs and ensuring admin/third-party forms do not
 *   receive personal autofill tokens.
 *
 * RESPONSIBILITIES:
 *   - Parse JSX ASTs of the four remediated user-data form pages and
 *     assert the exact WCAG 2.2 Technique H98 `autoComplete` tokens
 *     on #recovery-email, #profile-display-name-input, #tenantName,
 *     and #tenant-org-name.
 *   - Assert non-personal settings inputs (#tenant-primary-domain,
 *     #profile-avatar-file-input) do not receive personal autofill tokens.
 *   - Parse JSX ASTs of the five audited admin/third-party form files
 *     and assert none of their inputs carry personal autofill tokens.
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover` (CI 4-shard test matrix)
 *   to prevent regressions against WCAG 2.2 SC 1.3.5 and Failure F107.
 *
 * KEY ELEMENTS:
 *   - findJsxInputs(): AST extractor for `<input>` and `<Input>` props
 *   - PERSONAL_AUTOFILL_TOKENS: disallowed tokens on admin/third-party inputs
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @typescript-eslint/parser
 *
 * DATA FLOW:
 *   Input:  TSX source files under src/
 *   Output: TAP test assertions on JSX `autoComplete` attributes
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created to lock WCAG 2.2 SC 1.3.5 autoComplete fixes
 *     across SignInPage, ProfilePage, RegisterTenantPage, and
 *     TenantSettingsPage while guarding admin/third-party forms.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parse } from '@typescript-eslint/parser';

const REPO_ROOT = process.cwd();

const PERSONAL_AUTOFILL_TOKENS = new Set([
  'email',
  'name',
  'given-name',
  'additional-name',
  'family-name',
  'nickname',
  'username',
  'current-password',
  'new-password',
  'organization',
  'organization-title',
  'street-address',
  'tel',
  'tel-national',
]);

/**
 * Extract a static string literal value from a JSXAttribute node, if present.
 */
function getStaticStringAttr(attr) {
  if (!attr || !attr.value) return undefined;
  if (attr.value.type === 'Literal' && typeof attr.value.value === 'string') {
    return attr.value.value;
  }
  if (
    attr.value.type === 'JSXExpressionContainer' &&
    attr.value.expression?.type === 'Literal' &&
    typeof attr.value.expression.value === 'string'
  ) {
    return attr.value.expression.value;
  }
  return undefined;
}

/**
 * Walk a parsed AST and collect all `<input>` and `<Input>` opening elements
 * with their static string attributes (`id`, `name`, `type`, `autoComplete`).
 */
function findJsxInputs(relativePath) {
  const fullPath = path.resolve(REPO_ROOT, relativePath);
  const code = fs.readFileSync(fullPath, 'utf8');
  const ast = parse(code, {
    ecmaVersion: 'latest',
    sourceType: 'module',
    ecmaFeatures: { jsx: true },
    loc: true,
    filePath: fullPath,
  });

  const inputs = [];
  const stack = [ast];

  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;

    if (
      node.type === 'JSXOpeningElement' &&
      node.name?.type === 'JSXIdentifier' &&
      (node.name.name === 'input' || node.name.name === 'Input')
    ) {
      const attrs = {};
      for (const attr of node.attributes ?? []) {
        if (attr.type === 'JSXAttribute' && attr.name?.type === 'JSXIdentifier') {
          const val = getStaticStringAttr(attr);
          if (val !== undefined) {
            attrs[attr.name.name] = val;
          }
        }
      }
      inputs.push({
        tag: node.name.name,
        line: node.loc?.start?.line ?? 0,
        attrs,
      });
    }

    for (const key of Object.keys(node)) {
      if (key === 'parent' || key === 'loc' || key === 'range') continue;
      const value = node[key];
      if (Array.isArray(value)) {
        for (let i = value.length - 1; i >= 0; i -= 1) {
          if (value[i] && typeof value[i] === 'object') {
            stack.push(value[i]);
          }
        }
      } else if (value && typeof value === 'object' && typeof value.type === 'string') {
        stack.push(value);
      }
    }
  }

  return inputs;
}

test('remediated user-data inputs declare valid WCAG 2.2 H98 autoComplete tokens', () => {
  const expectedInputs = [
    {
      file: 'src/pages/SignInPage.tsx',
      id: 'email',
      expectedAutoComplete: 'email',
    },
    {
      file: 'src/pages/SignInPage.tsx',
      id: 'recovery-email',
      expectedAutoComplete: 'email',
    },
    {
      file: 'src/pages/app/ProfilePage.tsx',
      id: 'profile-display-name-input',
      expectedAutoComplete: 'name',
    },
    {
      file: 'src/pages/RegisterTenantPage.tsx',
      id: 'tenantName',
      expectedAutoComplete: 'organization',
    },
    {
      file: 'src/pages/app/TenantSettingsPage.tsx',
      id: 'tenant-org-name',
      expectedAutoComplete: 'organization',
    },
  ];

  for (const { file, id, expectedAutoComplete } of expectedInputs) {
    const inputs = findJsxInputs(file);
    const match = inputs.find((item) => item.attrs.id === id);
    assert.ok(match, `Expected input with id="${id}" in ${file}`);
    const resolvedAutoComplete =
      match.attrs.autoComplete ?? (match.tag === 'Input' ? match.attrs.purpose : undefined);
    assert.equal(
      resolvedAutoComplete,
      expectedAutoComplete,
      `Expected ${file}:${match.line} (#${id}) to resolve autoComplete="${expectedAutoComplete}" (via autoComplete or Input purpose), got ${JSON.stringify(resolvedAutoComplete)}`
    );
  }
});

test('non-personal settings inputs do not declare personal autofill tokens', () => {
  const nonPersonalInputs = [
    { file: 'src/pages/app/TenantSettingsPage.tsx', id: 'tenant-primary-domain' },
    { file: 'src/pages/app/ProfilePage.tsx', id: 'profile-avatar-file-input' },
  ];

  for (const { file, id } of nonPersonalInputs) {
    const inputs = findJsxInputs(file);
    const match = inputs.find((item) => item.attrs.id === id);
    assert.ok(match, `Expected input with id="${id}" in ${file}`);
    const token =
      match.attrs.autoComplete ?? (match.tag === 'Input' ? match.attrs.purpose : undefined);
    assert.equal(
      PERSONAL_AUTOFILL_TOKENS.has(token),
      false,
      `Expected non-personal input ${file}:${match.line} (#${id}) not to use personal autoComplete token ${JSON.stringify(token)}`
    );
  }
});

test('audited admin and third-party forms do not declare personal autofill tokens', () => {
  const adminAndThirdPartyFiles = [
    'src/components/admin/CreateUserModal.tsx',
    'src/pages/app/TenantAddUserPage.tsx',
    'src/components/admin/TenantInviteManager.tsx',
    'src/pages/app/TenantsPage.tsx',
    'src/components/workspace/PropertyWorkspacePanel.tsx',
  ];

  let totalAuditedInputs = 0;

  for (const file of adminAndThirdPartyFiles) {
    const inputs = findJsxInputs(file);
    assert.ok(inputs.length > 0, `Expected at least one input in ${file}`);
    totalAuditedInputs += inputs.length;

    for (const input of inputs) {
      for (const rawToken of [input.attrs.autoComplete, input.attrs.purpose]) {
        if (!rawToken) continue;
        const tokens = rawToken.trim().toLowerCase().split(/\s+/);
        for (const token of tokens) {
          assert.equal(
            PERSONAL_AUTOFILL_TOKENS.has(token),
            false,
            `Admin/third-party input ${file}:${input.line} (id=${JSON.stringify(input.attrs.id ?? '')}) must not declare personal autofill token "${token}"`
          );
        }
      }
    }
  }

  assert.ok(
    totalAuditedInputs >= 15,
    `Expected at least 15 inputs across audited admin/third-party files, found ${totalAuditedInputs}`
  );
});
