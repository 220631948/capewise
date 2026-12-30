#!/usr/bin/env node
/* ============================================================
 * FILE: .github/scripts/match-labeler-rules.mjs
 * PURPOSE:
 *   Zero-dependency evaluator for .github/labeler.yml (actions/labeler v5
 *   changed-files glob rules) used by pr-labeler.yml during workflow_dispatch
 *   backfill and scheduled drift-recovery sweeps.
 *
 * RESPONSIBILITIES:
 *   - Parse label-to-glob rules from .github/labeler.yml
 *   - Read newline-separated changed file paths from stdin
 *   - Match paths using minimatch-compatible glob semantics (**, *, ?, dotfiles)
 *   - Emit sorted, deduplicated matching label names to stdout
 *   - Fail closed (exit 2) when the config file is unreadable or has zero rules
 *
 * DEPENDENCIES:
 *   - Node.js built-ins only (node:fs, node:path, node:url)
 *
 * CHANGE NOTES:
 *   - 2026-12-29: created so pr-labeler.yml workflow_dispatch and schedule
 *     sweeps apply missing area:* labels in addition to risk labels.
 * ============================================================ */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_CONFIG_PATH = path.resolve(__dirname, '../labeler.yml');

/**
 * Strip inline comments outside single/double quotes.
 * @param {string} line
 * @returns {string}
 */
function stripInlineComment(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
    } else if (ch === '#' && !inSingle && !inDouble) {
      if (i === 0 || /\s/.test(line[i - 1])) {
        return line.slice(0, i);
      }
    }
  }
  return line;
}

/**
 * Unquote a YAML scalar string token.
 * @param {string} raw
 * @returns {string}
 */
function unquote(raw) {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/**
 * Parse a YAML inline flow array such as `['a/**', "b.ts"]`.
 * @param {string} text
 * @returns {string[]}
 */
function parseFlowArray(text) {
  const trimmed = text.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) {
    return [unquote(trimmed)].filter(Boolean);
  }
  const inner = trimmed.slice(1, -1);
  const items = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      current += ch;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      current += ch;
    } else if (ch === ',' && !inSingle && !inDouble) {
      const val = unquote(current);
      if (val) items.push(val);
      current = '';
    } else {
      current += ch;
    }
  }
  const last = unquote(current);
  if (last) items.push(last);
  return items;
}

/**
 * Parse `.github/labeler.yml` (actions/labeler v5 `changed-files` syntax).
 * Returns a Map<string, Array<{ mode: string, globs: string[] }>>.
 * @param {string} yamlContent
 * @returns {Map<string, Array<{ mode: string, globs: string[] }>>}
 */
export function parseLabelerConfig(yamlContent) {
  const rules = new Map();
  const lines = yamlContent.split(/\r?\n/);

  let currentLabel = null;
  let pendingBlockRule = null;
  let pendingBlockIndent = -1;

  for (const rawLine of lines) {
    const cleaned = stripInlineComment(rawLine).replace(/\s+$/, '');
    if (!cleaned.trim()) continue;

    const indent = cleaned.length - cleaned.trimStart().length;
    const trimmed = cleaned.trim();

    if (pendingBlockRule && indent <= pendingBlockIndent && !trimmed.startsWith('- ')) {
      pendingBlockRule = null;
      pendingBlockIndent = -1;
    }

    // Top-level label key (e.g., `area:frontend:`)
    if (indent === 0 && !trimmed.startsWith('-') && trimmed.endsWith(':')) {
      currentLabel = unquote(trimmed.slice(0, -1));
      if (!rules.has(currentLabel)) {
        rules.set(currentLabel, []);
      }
      pendingBlockRule = null;
      pendingBlockIndent = -1;
      continue;
    }

    if (!currentLabel) continue;

    // Match actions/labeler v5 changed-files matcher keys
    const matcherMatch = trimmed.match(
      /^(?:-\s+)?(any-glob-to-any-file|all-globs-to-any-file|any-glob-to-all-files|all-globs-to-all-files):\s*(.*)$/,
    );
    if (matcherMatch) {
      const mode = matcherMatch[1];
      const rhs = matcherMatch[2].trim();
      const ruleObj = { mode, globs: [] };
      rules.get(currentLabel).push(ruleObj);

      if (rhs) {
        ruleObj.globs.push(...parseFlowArray(rhs));
        pendingBlockRule = null;
        pendingBlockIndent = -1;
      } else {
        pendingBlockRule = ruleObj;
        pendingBlockIndent = indent;
      }
      continue;
    }

    // Block list item under a matcher key
    if (pendingBlockRule && indent > pendingBlockIndent && trimmed.startsWith('- ')) {
      const val = unquote(trimmed.slice(2));
      if (val) pendingBlockRule.globs.push(val);
    }
  }

  return rules;
}

/**
 * Convert a minimatch-style glob pattern to a RegExp (dot: true).
 * Supports `**`, `*`, `?`, and literal regex metacharacters.
 * @param {string} glob
 * @returns {RegExp}
 */
export function globToRegExp(glob) {
  let normalized = glob.replace(/^\.\//, '');
  let regexStr = '^';
  let i = 0;

  while (i < normalized.length) {
    const ch = normalized[i];
    if (ch === '*') {
      if (normalized[i + 1] === '*') {
        // Consume consecutive stars
        while (normalized[i] === '*') i += 1;
        if (normalized[i] === '/') {
          // `**/` matches zero or more directory segments
          regexStr += '(?:.*/)?';
          i += 1;
        } else {
          // `**` at end or mid-segment matches anything including `/`
          regexStr += '.*';
        }
      } else {
        regexStr += '[^/]*';
        i += 1;
      }
    } else if (ch === '?') {
      regexStr += '[^/]';
      i += 1;
    } else if (ch === '/' && normalized.slice(i, i + 3) === '/**' && i + 3 === normalized.length) {
      // Trailing `/**` matches `/` followed by anything
      regexStr += '/.*';
      i += 3;
    } else if ('\\^$.|+()[]{}'.includes(ch)) {
      regexStr += `\\${ch}`;
      i += 1;
    } else {
      regexStr += ch;
      i += 1;
    }
  }

  regexStr += '$';
  return new RegExp(regexStr);
}

/**
 * Evaluate parsed labeler rules against a list of changed file paths.
 * @param {Map<string, Array<{ mode: string, globs: string[] }>>} rules
 * @param {string[]} files
 * @returns {string[]}
 */
export function matchLabels(rules, files) {
  const normalizedFiles = files
    .map((f) => f.trim().replace(/^\.\//, ''))
    .filter(Boolean);

  if (normalizedFiles.length === 0) {
    return [];
  }

  const matched = [];

  for (const [label, matchers] of rules.entries()) {
    let labelMatched = false;

    for (const { mode, globs } of matchers) {
      if (!globs.length) continue;
      const compiled = globs.map((g) => ({
        negated: g.startsWith('!'),
        regex: globToRegExp(g.startsWith('!') ? g.slice(1) : g),
      }));

      const matchesSingleGlob = (file, item) =>
        item.negated ? !item.regex.test(file) : item.regex.test(file);

      let ruleHit = false;
      if (mode === 'any-glob-to-any-file') {
        ruleHit = normalizedFiles.some((file) =>
          compiled.some((item) => matchesSingleGlob(file, item)),
        );
      } else if (mode === 'all-globs-to-any-file') {
        ruleHit = compiled.every((item) =>
          normalizedFiles.some((file) => matchesSingleGlob(file, item)),
        );
      } else if (mode === 'any-glob-to-all-files') {
        ruleHit = normalizedFiles.every((file) =>
          compiled.some((item) => matchesSingleGlob(file, item)),
        );
      } else if (mode === 'all-globs-to-all-files') {
        ruleHit = normalizedFiles.every((file) =>
          compiled.every((item) => matchesSingleGlob(file, item)),
        );
      }

      if (ruleHit) {
        labelMatched = true;
        break;
      }
    }

    if (labelMatched) {
      matched.push(label);
    }
  }

  return matched.sort();
}

function main() {
  const args = process.argv.slice(2);
  let configPath = DEFAULT_CONFIG_PATH;

  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--config') {
      if (i + 1 >= args.length || !args[i + 1]) {
        process.stderr.write('ERROR: --config requires a file path\n');
        process.exit(2);
      }
      configPath = args[i + 1];
      i += 1;
    } else {
      process.stderr.write(`ERROR: Unknown argument: ${args[i]}\n`);
      process.exit(2);
    }
  }

  if (!fs.existsSync(configPath)) {
    process.stderr.write(`ERROR: Labeler config not found: ${configPath}\n`);
    process.exit(2);
  }

  const yamlContent = fs.readFileSync(configPath, 'utf8');
  const rules = parseLabelerConfig(yamlContent);

  let totalMatchers = 0;
  for (const matchers of rules.values()) {
    totalMatchers += matchers.filter((m) => m.globs.length > 0).length;
  }

  if (rules.size === 0 || totalMatchers === 0) {
    process.stderr.write(`ERROR: No labeler glob rules parsed from: ${configPath}\n`);
    process.exit(2);
  }

  const stdin = fs.readFileSync(0, 'utf8');
  const files = stdin.split(/\r?\n/);
  const matchedLabels = matchLabels(rules, files);

  if (matchedLabels.length > 0) {
    process.stdout.write(`${matchedLabels.join('\n')}\n`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
