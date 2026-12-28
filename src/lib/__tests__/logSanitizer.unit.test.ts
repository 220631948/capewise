/**
 * ============================================================
 * FILE: src/lib/__tests__/logSanitizer.unit.test.ts
 * PURPOSE:
 *   Unit tests for the shared environment-neutral log sanitizer
 *   (src/lib/logSanitizer.ts), verifying control-character stripping,
 *   ANSI escape removal, single-line normalization, length capping,
 *   and format-specifier safety with parameterized console.* calls.
 *
 * RESPONSIBILITIES:
 *   - Verify \r, \n, \r\n, \u2028, and \u2029 are removed/collapsed
 *   - Verify ANSI CSI, OSC, and 2-byte ESC sequences are stripped
 *   - Verify C0, DEL, and C1 control characters are stripped
 *   - Verify oversized payloads are truncated to maxLength (default 500)
 *   - Verify %s, %d, %o payloads do not expand format specifiers when
 *     passed as separate arguments after a static format string
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { format } from 'node:util';
import { DEFAULT_LOG_MAX_LENGTH, sanitizeLogValue } from '../logSanitizer.ts';

describe('sanitizeLogValue', () => {
  it('replaces carriage returns and line feeds so output stays single-line', () => {
    const input = 'user-123\r\n[ADMIN] forged log entry\nsecond line\rthird';
    const result = sanitizeLogValue(input);

    assert.equal(result.includes('\r'), false);
    assert.equal(result.includes('\n'), false);
    assert.equal(result, 'user-123 [ADMIN] forged log entry second line third');
  });

  it('strips ANSI CSI, OSC, and 2-byte escape sequences', () => {
    const csi = '\u001B[31mERROR\u001B[0m \u001B[1;32mOK\u001B[m';
    const oscBell = '\u001B]0;fake-terminal-title\u0007normal';
    const oscSt = '\u001B]8;;https://evil.example\u001B\\click\u001B]8;;\u001B\\';
    const twoByte = 'before\u001Bcafter';

    assert.equal(sanitizeLogValue(csi), 'ERROR OK');
    assert.equal(sanitizeLogValue(oscBell), 'normal');
    assert.equal(sanitizeLogValue(oscSt), 'click');
    assert.equal(sanitizeLogValue(twoByte), 'beforeafter');
  });

  it('strips C0, DEL, C1 control characters and Unicode line/paragraph separators', () => {
    const input = 'abc\u0000\u0007\u0008\u0009\u000B\u000C\u001Fdef\u007F\u0080\u0085\u009Fghi\u2028jkl\u2029mno';
    const result = sanitizeLogValue(input);

    assert.equal(result, 'abcdefghijklmno');
    // eslint-disable-next-line no-control-regex
    assert.equal(/[\u0000-\u001F\u007F-\u009F\u2028\u2029]/.test(result), false);
  });

  it('caps oversized strings to DEFAULT_LOG_MAX_LENGTH and custom maxLength bounds', () => {
    const huge = 'a'.repeat(5000);
    assert.equal(sanitizeLogValue(huge).length, DEFAULT_LOG_MAX_LENGTH);
    assert.equal(sanitizeLogValue(huge, 120).length, 120);
    assert.equal(sanitizeLogValue(huge, 0), '');
    assert.equal(sanitizeLogValue(huge, -10), '');
    assert.equal(sanitizeLogValue(huge, Number.NaN).length, DEFAULT_LOG_MAX_LENGTH);
  });

  it('coerces non-string and null-prototype inputs safely without throwing', () => {
    assert.equal(sanitizeLogValue(null), 'null');
    assert.equal(sanitizeLogValue(undefined), 'undefined');
    assert.equal(sanitizeLogValue(42), '42');
    assert.equal(sanitizeLogValue(true), 'true');
    assert.equal(sanitizeLogValue(Object.create(null)), '[unserializable]');
  });

  it('prevents %s, %d, %o format-specifier expansion and line forging in parameterized logs', () => {
    const payload = '%s %d %o\r\n[FAKE] injected';
    const extra = 'SENSITIVE_ARG';
    const rendered = format('[TEST] payload=%s extra=%s', sanitizeLogValue(payload), sanitizeLogValue(extra));

    assert.equal(rendered.includes('\r'), false);
    assert.equal(rendered.includes('\n'), false);
    assert.equal(rendered, '[TEST] payload=%s %d %o [FAKE] injected extra=SENSITIVE_ARG');
  });
});
