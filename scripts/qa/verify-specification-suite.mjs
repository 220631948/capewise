#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/verify-specification-suite.mjs
 * PURPOSE:   Structural validator for the docs/specifications/ suite. It checks
 *   the failure modes that actually break rendering or traceability when no
 *   mermaid CLI is available offline: unknown diagram types, unbalanced
 *   subgraph/end and quotes/brackets, invalid flow arrows, malformed markdown
 *   table rows, broken relative links, and requirement-ID uniqueness.
 * RESPONSIBILITIES:
 *   - Parse every *.md at the target directory and its fenced blocks.
 *   - Enforce one strong definition per requirement ID (heading, bold label,
 *     bullet lead-in, or table first cell) and flag undefined references.
 *   - Resolve relative document links against the filesystem.
 *   - Exit non-zero with a FAIL line per problem so CI can gate the suite.
 * ARCHITECTURE ROLE: QA harness under scripts/qa/, sibling to
 *   verify-documented-scripts.mjs. Not wired to an npm script — invoke directly.
 * KEY ELEMENTS:       DIAGRAM_TYPES, FLOW_ARROWS, ID_RE, idDefs, weakDefs, fail()
 * DEPENDENCIES:       node:fs, node:path only. No network, no packages.
 * DATA FLOW:  Input: argv[2] (spec directory, default docs/specifications)
 *             Output: FAIL lines + summary tail; process.exit(1) on findings.
 * CHANGE NOTES:
 *   - Escaped pipes (\|) are neutralised before counting table cells, otherwise
 *     legitimate GFM pipes inside a cell report as a column-count mismatch.
 *   - Requirement IDs written as ranges (UX-001..014) register only their first
 *     member; the suite convention is one ID per row in the row's first cell.
 *   - A bold ID anywhere on a line counts as a definition, so prose emphasis on
 *     an already-defined ID reports as a duplicate. Cite such IDs unbolded.
 * AI AGENT NOTES:
 *   - Run it after ANY edit under docs/specifications/; an unrun check is not a pass.
 *   - Do not add an `npm run` alias here without also adding it to package.json —
 *     verify-documented-scripts.mjs fails governance docs that name phantom scripts.
 * ============================================================
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = process.argv[2] || 'docs/specifications';
const DIAGRAM_TYPES = [
  'flowchart',
  'graph',
  'sequencediagram',
  'statediagram-v2',
  'statediagram',
  'erdiagram',
  'journey',
  'gantt',
  'classdiagram',
  'pie',
  'timeline',
  'mindmap',
  'block-beta',
  'packet',
];
const FLOW_ARROWS = ['-->', '---', '-.->', '==>', '~~~', '--x', '--o', '<-->', '<--'];
const ID_RE =
  /\b((?:PRD-(?:GOAL|FR|NFR|US|BR|JTBD)|TRD-[A-Z]+|FLOW|UX|DB-(?:ENT|CON|IDX|REL)|IMP)-\d{3})\b/g;

let failures = 0;
const fail = (file, line, msg) => {
  console.log(`FAIL ${file}:${line} ${msg}`);
  failures++;
};

const files = fs
  .readdirSync(DIR)
  .filter((f) => f.endsWith('.md'))
  .sort();
if (!files.length) {
  console.log(`FAIL no markdown files in ${DIR}`);
  process.exit(1);
}

const idDefs = new Map(); // id -> [file:line] where it is strongly defined (heading/bold/bullet)
const weakDefs = new Map(); // id -> [file:line] first table cell, used only when no strong definition exists
const idUses = new Map(); // id -> count of mentions
const allText = [];

for (const f of files) {
  const p = path.join(DIR, f);
  const raw = fs.readFileSync(p, 'utf8');
  allText.push({ f, raw });
  const lines = raw.split('\n');

  // --- fenced blocks ---
  let inFence = false,
    fenceLang = '',
    fenceStart = 0,
    depth = 0,
    quoteParity = 0;
  let tableCols = null;
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    const n = i + 1;
    const m = ln.match(/^\s*```\s*([A-Za-z0-9_-]*)\s*```?/);
    if (m && !inFence) {
      inFence = true;
      fenceLang = (m[1] || '').toLowerCase();
      fenceStart = n;
      depth = 0;
      quoteParity = 0;
      if (fenceLang.startsWith('mermaid')) {
        const first = (lines[i + 1] || '').trim().toLowerCase();
        const base = first.split(/\s+/)[0];
        if (
          !DIAGRAM_TYPES.includes(base) &&
          !(base || '').startsWith('flowchart') &&
          !(base || '').startsWith('graph')
        )
          fail(f, i + 2, `mermaid block must start with a known diagram type, got "${first}"`);
      } else if (
        fenceLang &&
        !['bash', 'sh', 'json', 'ts', 'tsx', 'sql', 'text', 'plain', 'yaml', ''].includes(fenceLang)
      ) {
        fail(f, n, `unexpected fence language "${fenceLang}"`);
      }
      continue;
    }
    if (inFence && /^\s*```\s*$/.test(ln)) {
      inFence = false;
      if (fenceLang.startsWith('mermaid')) {
        if (depth !== 0)
          fail(f, fenceStart, `mermaid subgraph/end imbalance (depth ${depth} at close)`);
        if (quoteParity % 2 !== 0) fail(f, fenceStart, `mermaid unbalanced double quotes in block`);
      }
      continue;
    }
    if (!inFence) {
      // --- tables: every row must match the header column count ---
      if (/^\s*\|/.test(ln)) {
        // escaped pipes (\|) are literal cell content in GFM, not delimiters
        const cols = ln
          .replace(/\\\|/g, '\u0000')
          .replace(/^\s*\|/, '')
          .replace(/\|\s*$/, '')
          .split('|').length;
        if (tableCols === null) tableCols = cols;
        else if (cols !== tableCols && !/^\s*\|[\s:|-]+\|\s*$/.test(ln))
          fail(f, n, `table row has ${cols} cells, header had ${tableCols}`);
        continue;
      }
      tableCols = null;
      // --- relative links ---
      for (const lm of ln.matchAll(/\]\((?!https?:|mailto:|#)([^)\s]+)\)/g)) {
        const target = lm[1].split('#')[0];
        if (!target) continue;
        const resolved = path.normalize(path.join(path.dirname(p), target));
        if (!fs.existsSync(resolved)) fail(f, n, `broken relative link "${target}" -> ${resolved}`);
      }
    } else if (fenceLang.startsWith('mermaid')) {
      for (const c of ln) {
        if (c === '"') quoteParity++;
      }
      for (const c of ln) {
        if (c === '{' || c === '[' || c === '(') depth++;
        if (c === '}' || c === ']' || c === ')') depth--;
      }
      if (/\bsubgraph\b/.test(ln)) depth++;
      if (/^\s*end\s*$/.test(ln)) depth--;
      if (/\bgraph\b|\bflowchart\b/.test(ln) && ln.includes('->')) {
        if (
          !FLOW_ARROWS.some((a) => ln.includes(a)) &&
          !/^\s*(%%|%)/.test(ln) &&
          !/\[\s*$/.test(ln) &&
          /->/.test(ln) &&
          !/-->|-.->|==>|~~~|--x|--o|<-->|<--|---/.test(ln)
        )
          fail(
            f,
            n,
            `suspicious arrow "${ln.trim().slice(0, 60)}" (not a valid mermaid flow arrow)`
          );
      }
    }
  }
  if (inFence) fail(f, fenceStart, `unclosed code fence (lang "${fenceLang}")`);

  // --- ID definitions: heading or bold label containing the ID ---
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    for (const mm of ln.matchAll(ID_RE)) {
      const id = mm[1];
      const strong =
        /^#{2,6}\s/.test(ln) ||
        new RegExp(`\\*\\*${id}\\*\\*`).test(ln) ||
        new RegExp(`^\\s*-\\s*\\*\\*${id}`).test(ln);
      const weak = new RegExp(`^\\s*\\|\\s*\`?${id}\`?\\s*(\\||\\s*[—-])`).test(ln);
      idUses.set(id, (idUses.get(id) || 0) + 1);
      const key = `${f}:${i + 1}`;
      if (strong) {
        const list = idDefs.get(id) || [];
        if (!list.includes(key)) list.push(key);
        idDefs.set(id, list);
      } else if (weak) {
        const list = weakDefs.get(id) || [];
        if (!list.includes(key)) list.push(key);
        weakDefs.set(id, list);
      }
    }
  }
}

// --- fall back to a first table-cell occurrence when an ID has no strong definition ---
for (const [id, where] of weakDefs) if (!idDefs.has(id)) idDefs.set(id, [where[0]]);

// --- duplicate definitions of the same ID across the suite ---
for (const [id, where] of idDefs)
  if (where.length > 1)
    fail(DIR, 0, `ID ${id} defined in ${where.length} places: ${where.join(', ')}`);
// --- references to IDs that are never defined ---
for (const [id, count] of idUses)
  if (!idDefs.has(id))
    fail(DIR, 0, `ID ${id} used (${count}x) but never defined by a heading/bold/table cell`);

console.log(`\nfiles: ${files.join(', ')}`);
console.log(
  `diagrams+tables+links checked; ids: ${idDefs.size} defined, ${idUses.size} distinct referenced`
);
console.log(failures ? `\n${failures} PROBLEM(S)` : '\nOK');
process.exit(failures ? 1 : 0);
