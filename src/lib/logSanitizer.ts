/**
 * ============================================================
 * FILE: src/lib/logSanitizer.ts
 * PURPOSE:
 *   Environment-neutral log-sanitization helper shared across backend
 *   Express routes, proxy handlers, database operations, and browser/server
 *   fetch utilities. Prevents log-injection (CWE-117) and control-character
 *   forging when logging untrusted request or upstream values.
 *
 * RESPONSIBILITIES:
 *   - Coerce unknown values safely to strings without throwing
 *   - Strip ANSI escape sequences (CSI, OSC, and 2-byte ESC sequences)
 *   - Replace carriage returns and line feeds so logs remain single-line
 *   - Strip C0, DEL, C1 control characters and Unicode line/paragraph separators
 *   - Cap output length to a bounded maximum (default 500 characters)
 *
 * ARCHITECTURE ROLE:
 *   Pure, framework-free utility using only standard JavaScript string
 *   primitives (zero Node-only imports) so it can be imported safely by both
 *   browser-bundled code (e.g. src/lib/robustFetch.ts) and Node server code
 *   (e.g. server.ts, src/server/**, src/db/**).
 *
 * KEY ELEMENTS:
 *   - DEFAULT_LOG_MAX_LENGTH
 *   - sanitizeLogValue(value, maxLength?)
 *
 * DEPENDENCIES:
 *   - None (standard JavaScript String primitives only)
 *
 * DATA FLOW:
 *   Input:  untrusted value (unknown) and optional maxLength (number)
 *   Output: single-line, control-character-free, length-bounded string
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to remediate CodeQL js/log-injection and
 *     js/tainted-format-string alerts without altering sanitizeAgentText.ts
 *     (which preserves CR/LF for pdf-lib rendering).
 *
 * AI AGENT NOTES:
 *   - Always pass untrusted values through sanitizeLogValue() as separate
 *     arguments after a static format string in console.* calls.
 *   - Never add Node-only imports (node:*, fs, path, etc.) to this file.
 * ============================================================
 */

export const DEFAULT_LOG_MAX_LENGTH = 500;

// Linear-time, disjoint-branch ANSI escape sequence matcher:
// - CSI: ESC [ <params> <intermediates> <final>
// - OSC: ESC ] <payload> (BEL | ST)
// - 2-byte ESC sequences (Fe/Fs): ESC [@-Z\^_a-z]
// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE_REGEX = /\u001B(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001B]*(?:\u0007|\u001B\\)|[@-Z\\^_a-z])/g;

// Remaining C0 (U+0000-U+001F), DEL (U+007F), C1 (U+0080-U+009F),
// and Unicode line/paragraph separators (U+2028, U+2029).
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F-\u009F\u2028\u2029]/g;

/**
 * Coerces an untrusted value to a single-line, control-character-free string
 * bounded to `maxLength` characters, suitable for parameterized `console.*`
 * log arguments.
 */
export function sanitizeLogValue(value: unknown, maxLength: number = DEFAULT_LOG_MAX_LENGTH): string {
  const limit = Number.isFinite(maxLength) ? Math.max(0, Math.floor(maxLength)) : DEFAULT_LOG_MAX_LENGTH;
  if (limit === 0) {
    return '';
  }

  let raw: string;
  try {
    raw = String(value);
  } catch {
    raw = '[unserializable]';
  }

  // Bound input work before regex scanning to avoid CPU spikes on huge payloads.
  const preBound = Math.max(limit * 4, 4096);
  const bounded = raw.length > preBound ? raw.slice(0, preBound) : raw;

  return bounded
    .replace(ANSI_ESCAPE_REGEX, '')
    .replace(/[\r\n]+/g, ' ')
    .replace(CONTROL_CHAR_REGEX, '')
    .slice(0, limit);
}
