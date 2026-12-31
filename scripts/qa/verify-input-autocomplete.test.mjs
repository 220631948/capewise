/**
 * ============================================================
 * FILE: scripts/qa/verify-input-autocomplete.test.mjs
 * PURPOSE:
 *   Accessibility regression tests for the `Input` `purpose` prop in
 *   `src/components/ui/Input.tsx` and the custom ESLint rule
 *   `require-input-autocomplete` (`eslint-rules/require-input-autocomplete.cjs`).
 *
 * RESPONSIBILITIES:
 *   - Verify `Input` maps every supported `purpose` token (`email`, `name`,
 *     `organization`, `tel`, `street-address`, `current-password`, `new-password`)
 *     to its WCAG 2.2 Section 7 HTML `autoComplete` attribute and preserves
 *     explicit `autoComplete` overrides without leaking `purpose` to the DOM.
 *   - Verify `require-input-autocomplete` flags personal-data `<input>` and
 *     `<Input>` elements missing a valid `autoComplete` or `purpose` value.
 *   - Verify `require-input-autocomplete` rejects invalid `autoComplete`
 *     strings (WCAG 2.2 Failure F107) and invalid `purpose` values.
 *   - Verify `require-input-autocomplete` permits valid tokens, compound HTML
 *     autofill tokens (`section-*`, `billing`/`shipping`, contact modifiers),
 *     valid `<Input purpose="..." />`, explicit opt-outs (`autoComplete="off"`,
 *     `data-autocomplete-scope="other-user"`), and non-personal/search inputs.
 *   - Verify the four remediated user-data pages emit the expected `purpose`
 *     props and admin/third-party forms do not emit personal autofill tokens.
 *
 * ARCHITECTURE ROLE:
 *   Executed by `npm run test:quality` and `npm run test:discover` to prevent
 *   regressions against WCAG 2.2 SC 1.3.5 (Identify Input Purpose), H98, and F107.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Linter } from 'eslint';
import tsParser from '@typescript-eslint/parser';
import { Input, INPUT_PURPOSE_AUTOCOMPLETE } from '../../src/components/ui/Input.tsx';

const require = createRequire(import.meta.url);
const rule = require('../../eslint-rules/require-input-autocomplete.cjs');
const ROOT = path.resolve(import.meta.dirname, '../..');

function lintTsx(code) {
  const linter = new Linter({ configType: 'flat' });
  return linter.verify(
    code,
    [
      {
        files: ['**/*.tsx'],
        languageOptions: {
          parser: tsParser,
          parserOptions: {
            ecmaFeatures: { jsx: true },
          },
        },
        plugins: {
          'custom-rules': {
            rules: {
              'require-input-autocomplete': rule,
            },
          },
        },
        rules: {
          'custom-rules/require-input-autocomplete': 'error',
        },
      },
    ],
    'TestInput.tsx'
  );
}

test('Input maps every typed purpose token to a valid HTML autoComplete attribute', () => {
  const expectedPurposes = [
    'email',
    'name',
    'organization',
    'tel',
    'street-address',
    'current-password',
    'new-password',
  ];

  assert.deepEqual(Object.keys(INPUT_PURPOSE_AUTOCOMPLETE), expectedPurposes);

  for (const purpose of expectedPurposes) {
    const html = renderToStaticMarkup(
      React.createElement(Input, { id: `field-${purpose}`, purpose })
    );
    assert.match(
      html,
      new RegExp(`autoComplete="${purpose}"`, 'i'),
      `Expected purpose="${purpose}" to render autoComplete="${purpose}", got: ${html}`
    );
    assert.doesNotMatch(
      html,
      /\bpurpose=/,
      `Expected purpose prop not to leak onto DOM <input>, got: ${html}`
    );
  }
});

test('Input lets explicit autoComplete prop override purpose', () => {
  const overrideHtml = renderToStaticMarkup(
    React.createElement(Input, {
      id: 'override-email',
      purpose: 'email',
      autoComplete: 'off',
    })
  );
  assert.match(overrideHtml, /autocomplete="off"/i);

  const plainHtml = renderToStaticMarkup(
    React.createElement(Input, { id: 'plain-input', type: 'text' })
  );
  assert.doesNotMatch(plainHtml, /autocomplete=/i);
});

test('require-input-autocomplete flags personal-data inputs missing autoComplete or purpose', () => {
  const missingCases = [
    'const A = () => <input id="recovery-email" type="email" />;',
    'const B = () => <Input id="recovery-email" type="email" />;',
    'const C = () => <Input id="profile-display-name-input" name="profileDisplayName" />;',
    'const D = () => <input id="tenantName" name="tenantName" type="text" aria-label="Workspace Name" />;',
    'const E = () => <input id="tenant-org-name" name="tenantOrgName" type="text" />;',
    'const F = () => <input id="user-phone" type="tel" />;',
    'const G = () => <input id="user-pass" type="password" />;',
    'const H = () => <input id="street-address" name="streetAddress" type="text" />;',
    'const I = () => <Input id="email-on" type="email" autoComplete="on" />;',
    'const J = () => <Input id="email-undef" type="email" autoComplete={undefined} />;',
  ];

  for (const code of missingCases) {
    const messages = lintTsx(code);
    assert.equal(
      messages.length,
      1,
      `Expected 1 lint error for: ${code}, got ${JSON.stringify(messages)}`
    );
    assert.equal(messages[0].ruleId, 'custom-rules/require-input-autocomplete');
    assert.equal(messages[0].messageId, 'missingAutoComplete');
  }
});

test('require-input-autocomplete rejects invalid autoComplete tokens (WCAG 2.2 F107) and invalid purpose values', () => {
  const invalidAutoCompleteCases = [
    'const A = () => <input type="email" autoComplete="" />;',
    'const B = () => <input type="email" autoComplete="   " />;',
    'const C = () => <input type="email" autoComplete="false" />;',
    'const D = () => <input type="tel" autoComplete="phone" />;',
    'const E = () => <Input id="display-name" autoComplete="full-name" />;',
    'const F = () => <input id="org" autoComplete="company" />;',
    'const G = () => <input type="password" autoComplete="password" />;',
    'const H = () => <input type="text" autoComplete="home name" />;',
    'const I = () => <input type="text" autoComplete="section- email" />;',
  ];

  for (const code of invalidAutoCompleteCases) {
    const messages = lintTsx(code);
    assert.equal(
      messages.length,
      1,
      `Expected 1 lint error for: ${code}, got ${JSON.stringify(messages)}`
    );
    assert.equal(messages[0].messageId, 'invalidAutoComplete');
  }

  const invalidPurposeCases = [
    'const A = () => <Input id="email" purpose="phone" />;',
    'const B = () => <Input id="name" purpose="" />;',
  ];

  for (const code of invalidPurposeCases) {
    const messages = lintTsx(code);
    assert.equal(
      messages.length,
      1,
      `Expected 1 lint error for: ${code}, got ${JSON.stringify(messages)}`
    );
    assert.equal(messages[0].messageId, 'invalidPurpose');
  }
});

test('require-input-autocomplete permits valid tokens, Input purpose, explicit opt-outs, and non-personal inputs', () => {
  const validCases = [
    'const A = () => <Input id="recovery-email" type="email" purpose="email" />;',
    'const B = () => <Input id="profile-display-name-input" purpose="name" />;',
    'const C = () => <Input id="tenantName" purpose="organization" />;',
    'const D = () => <input id="email" type="email" autoComplete="email" />;',
    'const E = () => <input id="work-tel" type="tel" autoComplete="section-contact work tel" />;',
    'const F = () => <input id="billing-street" type="text" autoComplete="billing street-address" />;',
    'const G = () => <input id="passkey-user" type="text" autoComplete="username webauthn" />;',
    'const H = () => <input id="create-user-email" type="email" autoComplete="off" />;',
    'const I = () => <input id="crm-contact-email" type="email" data-autocomplete-scope="other-user" />;',
    'const J = () => <input id="tenant-primary-domain" name="tenantPrimaryDomain" type="text" />;',
    'const K = () => <input id="profile-avatar-file-input" type="file" />;',
    'const L = () => <input id="team-search" type="text" placeholder="Search team by name or email..." />;',
    'const M = () => <Input id="watchlist-name" name="watchlistName" placeholder="e.g. Camps Bay Luxury" />;',
  ];

  for (const code of validCases) {
    const messages = lintTsx(code);
    assert.equal(
      messages.length,
      0,
      `Expected 0 lint errors for: ${code}, got ${JSON.stringify(messages)}`
    );
  }
});

test('remediated user-data pages use Input purpose tokens and admin/third-party forms use explicit opt-out', () => {
  const signInSrc = fs.readFileSync(path.join(ROOT, 'src/pages/SignInPage.tsx'), 'utf8');
  assert.match(signInSrc, /id="recovery-email"[^>]*purpose="email"/);

  const profileSrc = fs.readFileSync(path.join(ROOT, 'src/pages/app/ProfilePage.tsx'), 'utf8');
  assert.match(profileSrc, /id="profile-display-name-input"[\s\S]*?purpose="name"/);

  const registerTenantSrc = fs.readFileSync(
    path.join(ROOT, 'src/pages/RegisterTenantPage.tsx'),
    'utf8'
  );
  assert.match(registerTenantSrc, /<Input[\s\S]*?id="tenantName"[\s\S]*?purpose="organization"/);

  const tenantSettingsSrc = fs.readFileSync(
    path.join(ROOT, 'src/pages/app/TenantSettingsPage.tsx'),
    'utf8'
  );
  assert.match(
    tenantSettingsSrc,
    /<Input[\s\S]*?id="tenant-org-name"[\s\S]*?purpose="organization"/
  );

  // Confirm admin/third-party forms never emit personal autofill tokens
  const outOfScopeFiles = [
    'src/components/admin/CreateUserModal.tsx',
    'src/pages/app/TenantAddUserPage.tsx',
    'src/components/admin/TenantInviteManager.tsx',
    'src/pages/app/TenantsPage.tsx',
    'src/components/workspace/PropertyWorkspacePanel.tsx',
  ];
  for (const relPath of outOfScopeFiles) {
    const src = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
    assert.doesNotMatch(
      src,
      /autoComplete="(email|name|organization|current-password|new-password|tel|street-address)"/,
      `Unexpected personal autoComplete token in out-of-scope file: ${relPath}`
    );
    assert.doesNotMatch(
      src,
      /\bpurpose="(email|name|organization|current-password|new-password|tel|street-address)"/,
      `Unexpected personal purpose prop in out-of-scope file: ${relPath}`
    );
  }
});
