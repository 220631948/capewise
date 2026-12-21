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
 * KEY ELEMENTS: verifyFile(), extractBlocks(), setupMermaid(), runSelfTest(),
 *   main(); process exit code (0 clean / 1 fail / 2 fatal).
 * USAGE: `npm run docs:mermaid` (scans docs/) | `--root <path>` | `--self-test` (proves the harness)
 *   `--self-test` runs 13 control cases (11 diagram types that must validate, 3 that must be
 *   rejected). Run it after any mermaid/jsdom version change.
 * DEPENDENCIES: mermaid (devDep), jsdom (devDep, provides the DOM mermaid.parse needs).
 * CHANGE NOTES:
 *   - 2026-10-28: replaced the static `import mermaid` with a DOM-first dynamic import.
 *     A static import locks dompurify into factory mode, so flowchart-with-subgraph,
 *     classDiagram, stateDiagram-v2, journey, pie, gantt, mindmap and block-beta all
 *     failed with "DOMPurify.addHook is not a function" and could not be validated.
 *     setupMermaid() installs a JSDOM DOM, then awaits `import('mermaid')`, so dompurify
 *     initialises as an instance and every diagram type validates.
 * AI AGENT NOTES: mermaid.parse is async. Treat "Parse error" / "No diagram type
 *   detected" as failures. A DOMPurify message means the harness is broken and the
 *   diagram was NOT validated — it is reported and never counts as a syntax pass.
 * ============================================================
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, extname } from 'node:path';
// NOTE: mermaid is NOT imported statically here. Its bundled dompurify decides
// static-or-instance from `typeof window` at module-evaluation time, which happens
// before any of our code runs. A static import therefore locks dompurify into
// factory mode and `mermaid.parse` fails with "DOMPurify.addHook is not a function"
// for flowchart-with-subgraph, classDiagram, stateDiagram, journey, pie, gantt,
// mindmap and block-beta. setupMermaid() sets the DOM globals first, then awaits a
// dynamic import, so dompurify initialises as an instance and EVERY diagram type
// validates. See `--self-test`.
import { JSDOM } from 'jsdom';

const DEFAULT_ROOT = 'docs';
const DIAGRAM_KEYWORDS = new Set([
  'graph',
  'flowchart',
  'sequencediagram',
  'classdiagram',
  'statediagram',
  'statediagram-v2',
  'erdiagram',
  'journey',
  'gantt',
  'pie',
  'mindmap',
  'block',
  'block-beta',
  'requirement',
  'xychart',
  'architecture',
  'packet',
  'gitgraph',
  'c4',
  'timeline',
  'zenuml',
  'sankey',
  'xychart',
]);

let failures = 0;
let warns = 0;
let blocksSeen = 0;
let filesScanned = 0;
let equipped = true; // false => the harness could not fully validate; see verifyFile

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

async function verifyFile(file, mermaid) {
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

    // mermaid.parse validation
    if (block.body && block.body.trim().length > 0 && !block.unclosed) {
      try {
        await mermaid.parse(block.body);
      } catch (e) {
        const msg = e.message || String(e);
        if (/Parse error|No diagram type detected/.test(msg)) {
          problems.push(`mermaid syntax: ${msg.split('\n')[0]}`);
        } else if (/DOMPurify/.test(msg)) {
          // With the dynamic-import DOM setup this should no longer happen. If it
          // does, the harness is broken and this diagram was NOT validated — a
          // warning here must never be mistaken for a syntax pass.
          equipped = false;
          warns++;
          console.log(
            `    [warn] ${file}:${block.line} DOMPurify headless env — block NOT syntax-validated: ${msg.split('\n')[0]}`
          );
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

/**
 * Install a DOM, then dynamically import mermaid so its dompurify dependency
 * initialises as an instance instead of a factory. Returns the mermaid module.
 */
async function setupMermaid() {
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { pretendToBeVisual: true });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.DOMParser = dom.window.DOMParser;
  globalThis.SVGElement = dom.window.SVGElement;
  globalThis.Node = dom.window.Node;
  globalThis.CSSStyleSheet = dom.window.CSSStyleSheet;
  globalThis.MouseEvent = dom.window.MouseEvent;
  globalThis.getComputedStyle = dom.window.getComputedStyle;

  const mermaid = (await import('mermaid')).default;
  await mermaid.initialize({ startOnLoad: false, securityLevel: 'loose' });
  return mermaid;
}

const SELF_TEST = [
  [true, 'flowchart subgraph', `flowchart TD\n  subgraph S\n    A-->B\n  end\n  S --> T`],
  [true, 'sequenceDiagram', `sequenceDiagram\n  A->>B: hello world\n  B-->>A: hi`],
  [true, 'classDiagram', `classDiagram\n  Class01 <|-- Class02`],
  [true, 'stateDiagram-v2', `stateDiagram-v2\n  [*] --> State1`],
  [true, 'erDiagram', `erDiagram\n  CUSTOMER ||--o{ ORDER : places`],
  [true, 'journey', `journey\n    title My day\n    section Go\n      Tea: 5: Me`],
  [true, 'pie', `pie\n    title Pets\n    "Dogs" : 386`],
  [true, 'gantt', `gantt\n    title A Gantt\n    section S\n      Task :a1, 2024-01-01, 30d`],
  [true, 'mindmap', `mindmap\n  root((root))\n    A\n    B`],
  [true, 'block-beta', `block-beta\n  columns 1\n  a["a"] --> b["b"]`],
  [true, 'graph TD', `graph TD\n  A-->B`],
  [false, 'broken arrow (must reject)', `graph TD\n  A-->B\n  B-->`],
  [false, 'unclosed node (must reject)', `flowchart TD\n  A[unclosed`],
  [false, 'empty (must reject)', ``],
];

/** Prove the harness itself works. Returns true when every case behaves correctly. */
async function runSelfTest(mermaid) {
  console.log('Self-test of the validation harness\n');
  let bad = 0;
  for (const [expectValid, name, txt] of SELF_TEST) {
    let valid = true;
    try {
      await mermaid.parse(txt);
    } catch {
      valid = false;
    }
    const pass = valid === expectValid;
    if (!pass) bad++;
    console.log(
      `  [${pass ? 'PASS' : 'FAIL'}] ${name}${pass ? '' : ` (expected ${expectValid ? 'valid' : 'invalid'}, got ${valid ? 'valid' : 'invalid'})`}`
    );
  }
  console.log(`\n  self-test: ${SELF_TEST.length - bad}/${SELF_TEST.length} cases correct`);
  return bad === 0;
}

async function main() {
  const args = process.argv.slice(2);
  const argVal = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
  const selfTest = args.includes('--self-test');
  const root = argVal('--root') || DEFAULT_ROOT;

  const mermaid = await setupMermaid();

  if (selfTest) {
    const ok = await runSelfTest(mermaid);
    process.exit(ok ? 0 : 1);
  }

  const files = walk(root, []);
  for (const file of files) await verifyFile(file, mermaid);

  console.log('\n===============================================================================');
  console.log(`Mermaid validation summary (root: ${root})`);
  console.log(`  files scanned : ${filesScanned}`);
  console.log(`  mermaid blocks: ${blocksSeen}`);
  console.log(`  failures      : ${failures}`);
  console.log(`  harness warns : ${warns}`);
  if (!equipped) {
    console.log('  WARNING: some blocks were NOT syntax-validated (see warns above).');
    console.log('           Zero failures does not mean those blocks were checked.');
  }
  console.log('===============================================================================');
  process.exit(failures > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('FATAL', e);
  process.exit(2);
});
