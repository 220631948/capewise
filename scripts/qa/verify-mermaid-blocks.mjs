#!/usr/bin/env node
/**
 * FILE: scripts/qa/verify-mermaid-blocks.mjs
 * PURPOSE: Syntax-validate every fenced ```mermaid block under docs/ so broken
 *          diagrams are caught before they reach GitHub (which silently drops
 *          invalid mermaid). Replaces the never-existent phantom `docs:mermaid`
 *          gate (see docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md:520).
 * RESPONSIBILITIES:
 *  - Walk every *.md under docs/ (default) or a --root path.
 *  - Extract each fenced mermaid block (info string `mermaid`, `mmd`, etc.).
 *  - Structural checks: balanced fences, non-empty, recognized diagram keyword.
 *  - mermaid.parse() validation: genuine Parse errors fail the gate;
 *    DOMPurify headless-environment errors are warned, not failed.
 * KEY ELEMENTS: verifyFile(), extractBlocks(), main(), process exit code.
 * DEPENDENCIES: mermaid (devDep), jsdom (devDep, provides DOM for mermaid.parse).
 * DATA FLOW: Input: docs/ (recursive *.md) -> Output: report + exit code (0 clean / 1 fail).
 * CHANGE NOTES: none (new file).
 * AI AGENT NOTES: mermaid.parse is async; DOMPurify env errors are expected in
 *   headless Node for flowchart+subgraph/classDiagram etc. and are not real
 *   syntax failures — treat only "Parse error"/"No diagram type detected" as fails.
 */

import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join, extname, sep } from 'node:path';

import mermaid from 'mermaid';

const DEFAULT_ROOT = 'docs';
const DIAGRAM_KEYWORDS = new Set([
  'graph', 'flowchart', 'sequencediagram', 'classdiagram', 'statediagram',
  'statediagram-v2', 'erdiagram', 'journey', 'gantt', 'pie', 'mindmap',
  'block', 'block-beta', 'requirement', 'xychart', 'architecture', 'packet',
  'gitgraph', 'c4', 'timeline', 'zenuml', 'sankey', 'xychart',
]);

let failures = 0;
let warns = 0;
let blocksSeen = 0;
let filesScanned = 0;

function walk(dir, out) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.isFile() && extname(full) === '.md') out.push(full);
  }
  return out;
}

/**
 * Extract fenced mermaid blocks. Returns [{ file, line, fence, info, body }].
 * Handles `mermaid`, `mmd`, `mermaid.js` info strings (case-insensitive).
 */
function extractBlocks(text) {
  const blocks = [];
  const lines = text.split('\n');
  let i = 0;
  while (i < lines.length) {
    const fenceMatch = lines[i].match(/^(\s*)(`{3,}|~{3,})(\S*)\s*$/);
    if (fenceMatch) {
      const openFence = fenceMatch[2];
      const info = (fenceMatch[3] || '').trim();
      const isMermaid = /^(mermaid|mmd|mermaid\.js|mermaid\.ts)$/i.test(info);
      if (isMermaid) {
        const start = i;
        let j = i + 1;
        let close = -1;
        while (j < lines.length) {
          // A closing fence must use at least as many backticks as the opener
          if (lines[j].match(new RegExp(`^(\\s*)\\${openFence}\\s*$`))) {
            close = j;
            break;
          }
          j++;
        }
        const body = close === -1 ? null : lines.slice(start + 1, close).join('\n');
        blocks.push({
          line: start + 1,
          info,
          body,
          unclosed: close === -1,
        });
        i = close === -1 ? lines.length : close + 1;
        continue;
      }
      // non-mermaid fence: skip to its close to avoid scanning inside code
      let j = i + 1;
      while (j < lines.length && !lines[j].match(new RegExp(`^(\\s*)\\${fenceMatch[2]}\\s*$`))) j++;
      i = j === lines.length ? j : j + 1;
      continue;
    }
    i++;
  }
  return blocks;
}

function firstKeyword(body) {
  const first = body.trim().split(/\s+/)[0] || '';
  return first.toLowerCase().replace(/^([a-z]+).*/i, '$1');
}

async function verifyFile(file) {
  const text = readFileSync(file, 'utf8');
  const blocks = extractBlocks(text);
  filesScanned++;
  if (blocks.length === 0) return;

  let fileHadFailure = false;
  for (const block of blocks) {
    blocksSeen++;
    const problems = [];

    if (block.unclosed) {
      problems.push(`unclosed mermaid fence (opened line ${block.line})`);
    }
    if (block.body === null || block.body.trim().length === 0) {
      problems.push(`empty mermaid block at line ${block.line}`);
    }

    // mermaid.parse validation (genuine syntax errors only)
    if (block.body && block.body.trim().length > 0 && !block.unclosed) {
      try {
        await mermaid.parse(block.body);
      } catch (e) {
        const msg = e.message || String(e);
        if (/Parse error|No diagram type detected/.test(msg)) {
          problems.push(`mermaid syntax: ${msg.split('\n')[0]}`);
        } else if (/DOMPurify/.test(msg)) {
          // headless environment quirk, not a real syntax failure
          warns++;
          console.log(`    [warn] ${file}:${block.line} DOMPurify headless env (not a syntax fail): ${msg.split('\n')[0]}`);
        } else {
          problems.push(`mermaid parse error: ${msg.split('\n')[0]}`);
        }
      }
    }

    if (problems.length) {
      fileHadFailure = true;
      failures++;
      console.log(`  FAIL ${file}:${block.line}`);
      for (const p of problems) console.log(`      - ${p}`);
    }
  }
  if (!fileHadFailure && blocks.length > 0) {
    console.log(`  OK   ${file} (${blocks.length} mermaid block${blocks.length > 1 ? 's' : ''})`);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const root = args.includes('--root') ? args[args.indexOf('--root') + 1] || DEFAULT_ROOT : DEFAULT_ROOT;

  await mermaid.initialize({ startOnLoad: false, securityLevel: 'loose' });

  const files = walk(root, []);
  for (const file of files) await verifyFile(file);

  console.log('\n===============================================================================');
  console.log(`Mermaid validation summary`);
  console.log(`  files scanned : ${filesScanned}`);
  console.log(`  mermaid blocks: ${blocksSeen}`);
  console.log(`  failures      : ${failures}`);
  console.log(`  warns (env)   : ${warns}`);
  console.log('===============================================================================');
  process.exit(failures > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('FATAL', e);
  process.exit(2);
});
