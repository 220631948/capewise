/**
 * ============================================================
 * FILE: scripts/qa/firestore-rules-parser.mjs
 * PURPOSE:
 *   Zero-dependency brace-depth parser for `firestore.rules`.
 *   Strips line and block comments while preserving string literals,
 *   then extracts exact `match` and `function` blocks so static security
 *   rule tests cannot pass via whole-file `includes()`, commented-out
 *   rules, or truncated non-greedy regexes on nested `match` blocks.
 *
 * RESPONSIBILITIES:
 *   - Strip `//` and `/* ... *\/` comments safely outside string literals
 *   - Extract exact brace-matched `match <path> { ... }` blocks with both
 *     full `body` and `directBody` (nested `match` blocks removed)
 *   - Extract exact brace-matched `function <name>(...) { ... }` blocks
 *
 * ARCHITECTURE ROLE:
 *   Shared static-analysis utility imported by `scripts/billing-rules.test.ts`
 *   and `scripts/firestore_rules.static.test.ts`. Uses built-in Node/JS only
 *   so `npm run test:discover` and `npm run test:domain` stay fast and offline.
 *
 * KEY ELEMENTS:
 *   - stripRulesComments(source): removes comments outside string literals
 *   - extractMatchBlocks(source, targetPath): returns all matching blocks
 *   - extractMatchBlock(source, targetPath): returns the first matching block or null
 *   - extractFunctionBlock(source, fnName): returns the named function block or null
 *
 * DEPENDENCIES:
 *   - None (pure JavaScript, zero external dependencies)
 *
 * DATA FLOW:
 *   Input:  Raw `firestore.rules` text + target match path or function name
 *   Output: Comment-stripped `{ path, body, directBody, fullBlock }` or `{ name, body, fullBlock }`
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to replace whole-file `includes()` in
 *     `scripts/billing-rules.test.ts` and fragile non-greedy regexes in
 *     `scripts/firestore_rules.static.test.ts`.
 * ============================================================
 */

const IDENT_CHAR_RE = /[A-Za-z0-9_]/;
const WS_RE = /\s/;
const NESTED_MATCH_PATH_CHAR_RE = /[A-Za-z0-9_.*=/-]/;

/**
 * Advance past a single- or double-quoted string literal starting at `startIdx`.
 * Returns the index immediately after the closing quote (or `source.length`).
 */
function skipStringLiteral(source, startIdx) {
  const quote = source[startIdx];
  let i = startIdx + 1;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === quote) {
      return i + 1;
    }
    i += 1;
  }
  return source.length;
}

/**
 * Strip `//` line comments and `/* ... *\/` block comments from Firestore rules
 * source while preserving quoted string literals and newline structure.
 */
export function stripRulesComments(source) {
  let out = '';
  let i = 0;

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (ch === '\'' || ch === '"') {
      const end = skipStringLiteral(source, i);
      out += source.slice(i, end);
      i = end;
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') {
        i += 1;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length) {
        if (source[i] === '*' && source[i + 1] === '/') {
          i += 2;
          break;
        }
        if (source[i] === '\n') {
          out += '\n';
        }
        i += 1;
      }
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

/**
 * Find the closing `}` matching the opening `{` at `openBraceIdx` in
 * comment-stripped Firestore rules text, ignoring braces inside string literals.
 * Returns -1 if braces are unbalanced.
 */
function findMatchingBrace(cleaned, openBraceIdx) {
  if (cleaned[openBraceIdx] !== '{') return -1;
  let depth = 0;
  let i = openBraceIdx;

  while (i < cleaned.length) {
    const ch = cleaned[i];
    if (ch === '\'' || ch === '"') {
      i = skipStringLiteral(cleaned, i);
      continue;
    }
    if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
    i += 1;
  }

  return -1;
}

/**
 * Check whether `keyword` appears at `idx` as a standalone word boundary.
 */
function isKeywordAt(text, idx, keyword) {
  if (!text.startsWith(keyword, idx)) return false;
  const prev = idx > 0 ? text[idx - 1] : '';
  const after = text[idx + keyword.length] ?? '';
  return !IDENT_CHAR_RE.test(prev) && !IDENT_CHAR_RE.test(after);
}

/**
 * Skip whitespace starting at `idx`.
 */
function skipWhitespace(text, idx) {
  let i = idx;
  while (i < text.length && WS_RE.test(text[i])) {
    i += 1;
  }
  return i;
}

/**
 * Parse a Firestore match path starting at `startIdx` (e.g. `/rows/{chunkId}`,
 * `/tenants/{tenantId}/users/{uid}`). Returns the index immediately after the
 * path, or -1 if `startIdx` does not begin a valid match path.
 */
function scanMatchPathEnd(cleaned, startIdx) {
  if (cleaned[startIdx] !== '/') return -1;
  let i = startIdx;

  while (i < cleaned.length) {
    const ch = cleaned[i];
    if (ch === '{') {
      // Wildcard path segment like `{docId}` or `{document=**}`
      const close = cleaned.indexOf('}', i + 1);
      if (close === -1) return -1;
      const inner = cleaned.slice(i + 1, close);
      if (!/^[A-Za-z0-9_]+(?:=\*\*)?$/.test(inner)) {
        // Not a wildcard segment — this `{` is the block opener
        break;
      }
      i = close + 1;
      continue;
    }
    if (NESTED_MATCH_PATH_CHAR_RE.test(ch)) {
      i += 1;
      continue;
    }
    break;
  }

  return i > startIdx ? i : -1;
}

/**
 * Remove any nested `match <path> { ... }` blocks from a comment-stripped
 * block body so callers can assert rules belonging strictly to the target block.
 */
function stripNestedMatchBlocks(cleanedBody) {
  let out = '';
  let i = 0;

  while (i < cleanedBody.length) {
    const ch = cleanedBody[i];
    if (ch === '\'' || ch === '"') {
      const end = skipStringLiteral(cleanedBody, i);
      out += cleanedBody.slice(i, end);
      i = end;
      continue;
    }

    if (isKeywordAt(cleanedBody, i, 'match')) {
      const pathStart = skipWhitespace(cleanedBody, i + 'match'.length);
      const pathEnd = scanMatchPathEnd(cleanedBody, pathStart);
      if (pathEnd !== -1) {
        const braceIdx = skipWhitespace(cleanedBody, pathEnd);
        if (cleanedBody[braceIdx] === '{') {
          const closeIdx = findMatchingBrace(cleanedBody, braceIdx);
          if (closeIdx !== -1) {
            i = closeIdx + 1;
            continue;
          }
        }
      }
    }

    out += ch;
    i += 1;
  }

  return out;
}

/**
 * Extract all `match <targetPath> { ... }` blocks from `source` using
 * brace-depth matching on comment-stripped text.
 *
 * Each returned entry contains:
 * - `path`: exact target path string
 * - `body`: comment-stripped inner text (including any nested `match` blocks)
 * - `directBody`: comment-stripped inner text with nested `match` blocks removed
 * - `fullBlock`: full comment-stripped `match <targetPath> { ... }` text
 */
export function extractMatchBlocks(source, targetPath) {
  const cleaned = stripRulesComments(source);
  const results = [];
  let i = 0;

  while (i < cleaned.length) {
    const ch = cleaned[i];
    if (ch === '\'' || ch === '"') {
      i = skipStringLiteral(cleaned, i);
      continue;
    }

    if (isKeywordAt(cleaned, i, 'match')) {
      const pathStart = skipWhitespace(cleaned, i + 'match'.length);
      if (cleaned.startsWith(targetPath, pathStart)) {
        const afterPathIdx = pathStart + targetPath.length;
        const afterChar = cleaned[afterPathIdx] ?? '';
        if (afterChar === '{' || WS_RE.test(afterChar)) {
          const openBraceIdx = skipWhitespace(cleaned, afterPathIdx);
          if (cleaned[openBraceIdx] === '{') {
            const closeBraceIdx = findMatchingBrace(cleaned, openBraceIdx);
            if (closeBraceIdx !== -1) {
              const body = cleaned.slice(openBraceIdx + 1, closeBraceIdx);
              results.push({
                path: targetPath,
                body,
                directBody: stripNestedMatchBlocks(body),
                fullBlock: cleaned.slice(i, closeBraceIdx + 1),
              });
              // Continue scanning inside the block so nested match blocks can also be found
              i = openBraceIdx + 1;
              continue;
            }
          }
        }
      }
    }

    i += 1;
  }

  return results;
}

/**
 * Extract the first `match <targetPath> { ... }` block, or `null` if absent.
 */
export function extractMatchBlock(source, targetPath) {
  return extractMatchBlocks(source, targetPath)[0] ?? null;
}

/**
 * Extract a named `function <fnName>(...) { ... }` block from `source` using
 * brace-depth matching on comment-stripped text.
 */
export function extractFunctionBlock(source, fnName) {
  const cleaned = stripRulesComments(source);
  let i = 0;

  while (i < cleaned.length) {
    const ch = cleaned[i];
    if (ch === '\'' || ch === '"') {
      i = skipStringLiteral(cleaned, i);
      continue;
    }

    if (isKeywordAt(cleaned, i, 'function')) {
      const nameStart = skipWhitespace(cleaned, i + 'function'.length);
      if (isKeywordAt(cleaned, nameStart, fnName)) {
        const parenStart = skipWhitespace(cleaned, nameStart + fnName.length);
        if (cleaned[parenStart] === '(') {
          const parenEnd = cleaned.indexOf(')', parenStart + 1);
          if (parenEnd !== -1) {
            const openBraceIdx = skipWhitespace(cleaned, parenEnd + 1);
            if (cleaned[openBraceIdx] === '{') {
              const closeBraceIdx = findMatchingBrace(cleaned, openBraceIdx);
              if (closeBraceIdx !== -1) {
                return {
                  name: fnName,
                  body: cleaned.slice(openBraceIdx + 1, closeBraceIdx),
                  fullBlock: cleaned.slice(i, closeBraceIdx + 1),
                };
              }
            }
          }
        }
      }
    }

    i += 1;
  }

  return null;
}
