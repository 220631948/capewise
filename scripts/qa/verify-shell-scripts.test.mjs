/**
 * ============================================================
 * FILE: scripts/qa/verify-shell-scripts.test.mjs
 * PURPOSE:
 *   Unit and integration tests for `scripts/qa/verify-shell-scripts.mjs`.
 *   Verifies path matching, git discovery, exit codes (0 pass, 1 findings,
 *   2 missing tool / git failure, 3 no staged shell scripts), and real
 *   `bash -n` / `shellcheck -S warning` execution on temporary scripts.
 *
 * RESPONSIBILITIES:
 *   - Assert `isShellScriptPath` matches `*.sh` and `.githooks/*` only
 *   - Assert fail-closed exit code 2 when `bash`, `shellcheck`, or `git` fails
 *   - Assert exit code 3 when `--staged` matches zero shell scripts
 *   - Assert exit code 1 on `bash -n` syntax errors and `shellcheck` warnings
 *   - Assert exit code 0 when all scripts pass both tools
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered by `npm run test:discover`; guards `npm run qa:shell`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:os, node:path, node:child_process
 *   - ./verify-shell-scripts.mjs
 *
 * DATA FLOW:
 *   Input:  mocked spawn results and temporary shell script fixtures
 *   Output: pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created alongside `scripts/qa/verify-shell-scripts.mjs`.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  EXIT_FINDINGS,
  EXIT_NO_STAGED_FILES,
  EXIT_PASS,
  EXIT_TOOL_ERROR,
  checkRequiredTools,
  discoverShellScripts,
  isShellScriptPath,
  verifyShellScripts,
} from './verify-shell-scripts.mjs';

test('isShellScriptPath matches .sh scripts and .githooks/* files only', () => {
  assert.equal(isShellScriptPath('scripts/deploy-azure.sh'), true);
  assert.equal(isShellScriptPath('.agents/skills/nodejs-express-server/scripts/security-checklist.sh'), true);
  assert.equal(isShellScriptPath('.githooks/pre-commit'), true);
  assert.equal(isShellScriptPath('.githooks/pre-push'), true);

  assert.equal(isShellScriptPath('src/App.tsx'), false);
  assert.equal(isShellScriptPath('AGENTS.md'), false);
  assert.equal(isShellScriptPath('scripts/qa/verify-shell-scripts.mjs'), false);
  assert.equal(isShellScriptPath(''), false);
});

test('discoverShellScripts filters staged files to shell scripts and skips missing files', () => {
  const mockSpawn = (cmd, args) => {
    assert.equal(cmd, 'git');
    assert.deepEqual(args, ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']);
    return {
      status: 0,
      stdout: 'README.md\0scripts/b.sh\0.githooks/pre-commit\0scripts/deleted.sh\0src/index.ts\0',
      stderr: '',
    };
  };

  const result = discoverShellScripts({
    staged: true,
    spawn: mockSpawn,
    isFile: (_root, rel) => rel !== 'scripts/deleted.sh',
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.files, ['.githooks/pre-commit', 'scripts/b.sh']);
});

test('discoverShellScripts uses git ls-files in full mode', () => {
  const mockSpawn = (cmd, args) => {
    assert.equal(cmd, 'git');
    assert.deepEqual(args, ['ls-files', '-z', '--', '*.sh', '.githooks/*']);
    return {
      status: 0,
      stdout: 'scripts/a.sh\0.githooks/pre-push\0',
      stderr: '',
    };
  };

  const result = discoverShellScripts({
    staged: false,
    spawn: mockSpawn,
    isFile: () => true,
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.files, ['.githooks/pre-push', 'scripts/a.sh']);
});

test('verifyShellScripts returns exit code 3 when --staged matches zero shell scripts', () => {
  const calls = [];
  const mockSpawn = (cmd, args) => {
    calls.push([cmd, args]);
    if (cmd === 'git') {
      return { status: 0, stdout: 'src/App.tsx\0AGENTS.md\0', stderr: '' };
    }
    throw new Error(`Unexpected command: ${cmd}`);
  };

  const result = verifyShellScripts({
    staged: true,
    spawn: mockSpawn,
    isFile: () => true,
  });

  assert.equal(result.exitCode, EXIT_NO_STAGED_FILES);
  assert.deepEqual(result.files, []);
  assert.equal(calls.length, 1);
});

test('verifyShellScripts returns exit code 2 when shellcheck is unavailable', () => {
  const mockSpawn = (cmd, args) => {
    if (cmd === 'git') {
      return { status: 0, stdout: 'scripts/a.sh\0', stderr: '' };
    }
    if (cmd === 'bash' && args[0] === '--version') {
      return { status: 0, stdout: 'GNU bash', stderr: '' };
    }
    if (cmd === 'shellcheck' && args[0] === '--version') {
      return { error: Object.assign(new Error('spawn shellcheck ENOENT'), { code: 'ENOENT' }), status: null };
    }
    throw new Error(`Unexpected command: ${cmd} ${args.join(' ')}`);
  };

  const result = verifyShellScripts({
    staged: false,
    spawn: mockSpawn,
    isFile: () => true,
  });

  assert.equal(result.exitCode, EXIT_TOOL_ERROR);
  assert.match(result.error, /shellcheck/);
});

test('verifyShellScripts returns exit code 2 when bash is unavailable', () => {
  const mockSpawn = (cmd, args) => {
    if (cmd === 'bash' && args[0] === '--version') {
      return { error: Object.assign(new Error('spawn bash ENOENT'), { code: 'ENOENT' }), status: null };
    }
    if (cmd === 'shellcheck' && args[0] === '--version') {
      return { status: 0, stdout: 'ShellCheck', stderr: '' };
    }
    throw new Error(`Unexpected command: ${cmd} ${args.join(' ')}`);
  };

  const result = verifyShellScripts({
    files: ['scripts/a.sh'],
    spawn: mockSpawn,
  });

  assert.equal(result.exitCode, EXIT_TOOL_ERROR);
  assert.match(result.error, /bash/);
});

test('verifyShellScripts returns exit code 2 when git discovery fails', () => {
  const mockSpawn = (cmd) => {
    if (cmd === 'git') {
      return { status: 128, stdout: '', stderr: 'fatal: not a git repository' };
    }
    throw new Error(`Unexpected command: ${cmd}`);
  };

  const result = verifyShellScripts({
    staged: false,
    spawn: mockSpawn,
  });

  assert.equal(result.exitCode, EXIT_TOOL_ERROR);
  assert.match(result.error, /git/);
});

test('verifyShellScripts returns exit code 0 when all scripts pass bash -n and shellcheck', () => {
  const calls = [];
  const mockSpawn = (cmd, args) => {
    calls.push([cmd, ...args]);
    return { status: 0, stdout: '', stderr: '' };
  };

  const result = verifyShellScripts({
    files: ['.githooks/pre-commit', 'scripts/deploy-azure.sh'],
    spawn: mockSpawn,
  });

  assert.equal(result.exitCode, EXIT_PASS);
  assert.deepEqual(result.failures, []);
  assert.deepEqual(calls, [
    ['bash', '--version'],
    ['shellcheck', '--version'],
    ['bash', '-n', '.githooks/pre-commit'],
    ['shellcheck', '-S', 'warning', '.githooks/pre-commit'],
    ['bash', '-n', 'scripts/deploy-azure.sh'],
    ['shellcheck', '-S', 'warning', 'scripts/deploy-azure.sh'],
  ]);
});

test('verifyShellScripts returns exit code 1 and collects both bash -n and shellcheck findings', () => {
  const mockSpawn = (cmd, args) => {
    if (args[0] === '--version') {
      return { status: 0, stdout: 'ok', stderr: '' };
    }
    if (cmd === 'bash' && args[0] === '-n' && args[1] === 'scripts/bad-syntax.sh') {
      return { status: 2, stdout: '', stderr: 'scripts/bad-syntax.sh: line 2: unexpected EOF' };
    }
    if (cmd === 'shellcheck' && args[2] === 'scripts/bad-lint.sh') {
      return { status: 1, stdout: 'In scripts/bad-lint.sh line 3: SC2034 warning', stderr: '' };
    }
    return { status: 0, stdout: '', stderr: '' };
  };

  const result = verifyShellScripts({
    files: ['scripts/bad-syntax.sh', 'scripts/bad-lint.sh'],
    spawn: mockSpawn,
  });

  assert.equal(result.exitCode, EXIT_FINDINGS);
  assert.equal(result.failures.length, 2);
  assert.equal(result.failures[0].tool, 'bash -n');
  assert.equal(result.failures[0].file, 'scripts/bad-syntax.sh');
  assert.equal(result.failures[1].tool, 'shellcheck -S warning');
  assert.equal(result.failures[1].file, 'scripts/bad-lint.sh');
});

test('verifyShellScripts runs real bash -n and shellcheck -S warning against temp fixtures when available', (t) => {
  const tools = checkRequiredTools();
  if (!tools.ok) {
    t.skip(`Skipping live binary fixture test; missing: ${tools.missing.join(', ')}`);
    return;
  }

  const dir = mkdtempSync(join(tmpdir(), 'qa-shell-test-'));
  try {
    writeFileSync(
      join(dir, 'good.sh'),
      '#!/usr/bin/env bash\nset -euo pipefail\necho "hello"\n',
      'utf8',
    );
    writeFileSync(
      join(dir, 'bad-syntax.sh'),
      '#!/usr/bin/env bash\nif [ "a" = "a" ]; then\n  echo "unterminated"\n',
      'utf8',
    );
    writeFileSync(
      join(dir, 'bad-warning.sh'),
      '#!/usr/bin/env bash\nset -euo pipefail\nUNUSED_VAR="value"\necho "ok"\n',
      'utf8',
    );

    const passRes = verifyShellScripts({ files: ['good.sh'], repoRoot: dir });
    assert.equal(passRes.exitCode, EXIT_PASS);

    const syntaxRes = verifyShellScripts({ files: ['bad-syntax.sh'], repoRoot: dir });
    assert.equal(syntaxRes.exitCode, EXIT_FINDINGS);
    assert.ok(syntaxRes.failures.some((f) => f.tool === 'bash -n'));

    const warnRes = verifyShellScripts({ files: ['bad-warning.sh'], repoRoot: dir });
    assert.equal(warnRes.exitCode, EXIT_FINDINGS);
    assert.ok(warnRes.failures.some((f) => f.tool === 'shellcheck -S warning'));

    // Also verify the CLI rejects unknown flags fail-closed with exit 2.
    const cliRes = spawnSync(
      process.execPath,
      [join(process.cwd(), 'scripts/qa/verify-shell-scripts.mjs'), '--bogus'],
      { encoding: 'utf8' },
    );
    assert.equal(cliRes.status, EXIT_TOOL_ERROR);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
