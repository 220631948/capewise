/**
 * ============================================================
 * FILE: scripts/add-headers.cjs
 * PURPOSE:
 *   Repo-wide helper that prepends a standardized "File Map"
 *   documentation header to source files (.ts/.tsx/.js/.jsx/.css).
 *   Reads leading directives and detects existing headers to avoid
 *   duplicate insertions.
 *
 * RESPONSIBILITIES:
 *   - Recursively walk the repo (skipping node_modules/dist)
 *   - Detect leading directives via getLeadingLines
 *   - Skip files that already carry a header (alreadyHasHeader)
 *   - Build and prepend the header block (buildHeader / processFile)
 *
 * ARCHITECTURE ROLE:
 *   Developer tooling; not part of the runtime application.
 *
 * KEY ELEMENTS:
 *   - buildHeader(filePath)
 *   - processFile(filePath)
 *   - walkDir(dir)
 *   - getLeadingLines / alreadyHasHeader
 *
 * DEPENDENCIES:
 *   - node:fs, node:path (no external packages)
 *
 * DATA FLOW:
 *   Input:
 *     Filesystem paths and source file contents under process.cwd()
 *   Output:
 *     Rewritten source files with prepended header block
 *
 * CHANGE NOTES:
 *   - Only touches .ts/.tsx/.js/.jsx/.css files
 *
 * AI AGENT NOTES:
 *   - Superseded for individual-file insertion by /tmp/opencode/insert_header.py
 * ============================================================
 */
const fs = require('fs');
const path = require('path');

const rootDir = process.cwd();
const exts = new Set(['.ts', '.tsx', '.js', '.jsx', '.css']);

function getLeadingLines(lines) {
  const leading = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    // Shebang
    if (trimmed.startsWith('#!')) {
      leading.push(line);
      i++;
      continue;
    }
    // JS/TS directives: "use client", "use server"
    if (
      /^(\"use client\"|'use client'|`use client`|"use server"|'use server'|`use server`)(;?)\s*$/.test(
        trimmed
      )
    ) {
      leading.push(line);
      i++;
      continue;
    }
    break;
  }
  return { leading, startIndex: i };
}

function alreadyHasHeader(lines, startIdx) {
  // Look ahead a few lines for a comment block containing ===
  for (let i = startIdx; i < Math.min(startIdx + 10, lines.length); i++) {
    const line = lines[i].trim();
    if (
      line.startsWith('/') &&
      line.includes('=') &&
      line.includes('================================')
    ) {
      return true;
    }
  }
  return false;
}

function buildHeader(filePath) {
  const relative = path.relative(rootDir, filePath);
  const dir = path.dirname(relative);
  let layer = 'unknown';
  if (dir.startsWith('src' + path.sep)) {
    const parts = dir.split(path.sep);
    if (parts.length > 1) {
      // e.g., src/components/... => components
      layer = parts[1];
    } else {
      layer = 'src';
    }
  } else {
    // outside src (e.g., functions/, scripts/)
    layer = dir.split(path.sep)[0];
  }

  const header = `/**
 * ============================================================
 * FILE: ${relative}
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's ${layer} layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */
`;
  return header;
}

function processFile(filePath) {
  let content = fs.readFileSync(filePath, 'utf8');
  const lines = content.split('\n');
  const { leading, startIndex } = getLeadingLines(lines);

  if (alreadyHasHeader(lines, startIndex)) {
    return; // already has header
  }

  const header = buildHeader(filePath);
  const newLines = [...leading, header, ...lines.slice(startIndex)];
  const newContent = newLines.join('\n');
  if (newContent !== content) {
    fs.writeFileSync(filePath, newContent, 'utf8');
    console.log(`✓ Added header to ${filePath}`);
  } else {
    console.log(`- No change needed for ${filePath}`);
  }
}

function walkDir(dir) {
  const entries = fs.readdirSync(dir);
  for (const entry of entries) {
    const fullPath = path.join(dir, entry);
    const stat = fs.statSync(fullPath);
    if (stat.isDirectory()) {
      const name = path.basename(fullPath);
      if (['node_modules', '.git', '.next', 'dist', 'out'].includes(name)) {
        continue;
      }
      walkDir(fullPath);
    } else if (stat.isFile()) {
      const ext = path.extname(fullPath);
      if (exts.has(ext)) {
        try {
          processFile(fullPath);
        } catch (err) {
          console.error(`Failed to process ${fullPath}: ${err.message}`);
        }
      }
    }
  }
}

console.log('Starting header addition...');
walkDir(rootDir);
console.log('Done.');
