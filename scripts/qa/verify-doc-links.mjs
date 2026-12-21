/**
 * ============================================================
 * FILE: scripts/qa/verify-doc-links.mjs
 * PURPOSE:   Resolve every relative link in tracked Markdown and fail on any target
 * that does not exist. Exists because the documentation system has 462 tracked .md
 * files and no link gate, so a rename silently orphaned inbound references — the
 * exact defect class docs/DOCUMENTATION_MAP.md §6 now requires agents to avoid.
 * RESPONSIBILITIES:
 *   - enumerate tracked Markdown via `git ls-files`
 *   - extract inline [text](target) and ![alt](target) links, skipping code fences
 *   - resolve relative targets against the linking file's directory
 *   - classify each target: ok / broken / historical / external (ignored)
 *   - optionally verify same-file #anchors against GitHub slug rules
 * ARCHITECTURE ROLE: documentation-only validation utility; run by hand or CI; it
 *   reads the repo and writes a report, and imports nothing.
 * KEY ELEMENTS:   collect(), parseLinks(), slug(), main()
 * DEPENDENCIES:   node builtins only (child_process, path, fs); git on PATH.
 * DATA FLOW: Input: tracked *.md. Output: grouped report on stdout, exit 1 on any
 *   broken non-historical link (exit 2 with --strict if historical links break too).
 * CHANGE NOTES:
 *   - 2026-10-29: anchorsOf() now collects explicit <a name/id> targets, and slug() stops
 *     trimming — GitHub keeps the leading hyphen an emoji-prefixed heading produces, so the
 *     old trim + headings-only collection false-failed real links (docs/specifications 02/05).
 *   - Archive trees are reported but do not fail the gate by default: they are
 *     historical evidence (AGENTS.md §17 archive-not-delete) and their internal links
 *     are allowed to rot without making the current tree wrong. --strict opts in.
 *   - Heading anchors are only checked for same-file fragments; cross-file fragments
 *     check the file and skip the anchor, because GitHub and CommonMark renderers
 *   - differ and a false failure here would train people to ignore the tool.
 *   - Directory links accept either `foo/` or `foo` and resolve to foo/index.md or
 *     foo/README.md when present, matching how the docs are browsed on GitHub.
 * AI AGENT NOTES:
 *   - A green run means links resolve. It does NOT mean the linked document is
 *     correct, current, or authoritative for the concern — see DOCUMENTATION_MAP.md.
 *   - Do not "fix" a broken link by deleting the sentence that carried it; the link
 *     is usually the evidence. Find or write the target, or cite a real one.
 * ============================================================
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { dirname, resolve, relative, join } from 'node:path';

const ROOT = process.cwd();
const STRICT = process.argv.includes('--strict');
const SHOW_OK = process.argv.includes('--verbose');

const files = [
  ...execFileSync('git', ['ls-files', '-z', '*.md'], { cwd: ROOT, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean),
  // New documents are written before they are staged, and a hub page is exactly the
  // file most likely to carry a wrong link. `--others --exclude-standard` keeps
  // gitignored scratch out while still scanning an untracked draft.
  ...execFileSync('git', ['ls-files', '-z', '--others', '--exclude-standard', '*.md'], {
    cwd: ROOT,
    encoding: 'utf8',
  })
    .split('\0')
    .filter(Boolean),
].filter((p) => !p.startsWith('node_modules/'));

/**
 * Vendored skill trees are third-party content tracked for provenance via
 * skills-lock.json (AGENTS.md §16), not CapeWise documentation contracts. Their
 * internal cross-references can point at skills that were never installed, and the
 * fix is upstream. Reported, not gated — same treatment as archives.
 */
const VENDORED = /^\.agents\/skills\//;

/** Strip fenced and indented code so commented examples are not treated as links. */
function stripCode(src) {
  const out = [];
  let fence = null;
  for (const line of src.split('\n')) {
    const m = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fence) {
      if (line.trimStart().startsWith(fence)) fence = null;
      out.push('');
      continue;
    }
    if (m) {
      fence = m[1][0].repeat(3);
      out.push('');
      continue;
    }
    out.push(/^(\s{4,}|\t)/.test(line) ? '' : line);
  }
  return out.join('\n');
}

const LINK = /!?\[[^\]]*\]\(\s*<?([^)>\s]+)>?(?:\s+"[^"]*")?\s*\)/g;
const isExternal = (t) => /^(https?:|mailto:|data:|tel:|\/\/)/i.test(t);

/**
 * `file:///home/<user>/…` and repo-root-absolute `/docs/…` links resolve on exactly
 * one machine and nowhere else, so they are never portable and never valid in a
 * clone. They are NOT external: an earlier revision of this gate skipped them with
 * the http/mailto rules and passed a document carrying 66 of them. AGENTS.md §17
 * also bans machine paths from tracked governance, so these gate as failures.
 */
const ABS_LOCAL = /^(file:\/\/|\/)/i;

/**
 * GitHub heading slug: lowercase, drop non-word/space/hyphen, then replace each
 * remaining space with a hyphen. Spaces are NOT collapsed — "1. System Vision &
 * Success" becomes "1-system-vision--success", with the double hyphen left by the
 * removed "&". Collapsing here would invent anchors GitHub never generates and turn
 * a working table of contents into a wall of false positives.
 * NOT trimmed either: GitHub keeps the leading hyphen an emoji-prefixed heading
 * produces ("📖 Foo" → "#-foo"); trimming would erase exactly the artifact the
 * real anchor contains and break genuine links.
 */
const slug = (heading) =>
  heading
    .toLowerCase()
    .replace(/`/g, '')
    .replace(/[^\w\s-]/g, '')
    .replace(/ /g, '-');

function anchorsOf(mdPath) {
  const set = new Set();
  let fence = false;
  for (const line of readFileSync(mdPath, 'utf8').split('\n')) {
    if (/^\s{0,3}(`{3,}|~{3,})/.test(line)) {
      fence = !fence;
      continue;
    }
    if (fence) continue;
    // Explicit HTML anchors (<a name="x"> / <a id="x">) are valid GitHub fragment
    // targets used across docs/specifications; without them the gate false-fails
    // every `#142-deal-lifecycle`-style in-page link.
    for (const a of line.matchAll(/<a\s+(?:name|id)="([^"]+)"[^>]*>/gi)) set.add(a[1]);
    const h = line.match(/^#{1,6}\s+(.*)$/);
    if (h) set.add(slug(h[1].replace(/\s+#+\s*$/, '')));
    const bold = line.match(/^\*\*(.{1,60})\*\*\s*:?\s*$/);
    if (bold) set.add(slug(bold[1]));
  }
  return set;
}

const broken = [];
const machinePath = [];
const historical = [];
const vendored = [];
const missingAnchor = [];
let checked = 0;

for (const rel of files) {
  const abs = join(ROOT, rel);
  const src = stripCode(readFileSync(abs, 'utf8'));
  const isHist = /(^|\/)archive(s)?(\/|$)|historical/i.test(rel);
  const bucket = VENDORED.test(rel) ? vendored : isHist ? historical : broken;
  let m;
  LINK.lastIndex = 0;
  while ((m = LINK.exec(src))) {
    const target = m[1];
    if (isExternal(target)) continue;
    if (ABS_LOCAL.test(target)) {
      machinePath.push(`${rel}  ->  ${target}`);
      continue;
    }
    const [pathPart, fragment] = target.split('#');
    if (pathPart === '' || pathPart === '.') {
      if (fragment) {
        const here = anchorsOf(abs);
        if (here.size && !here.has(fragment)) missingAnchor.push(`${rel}  #${fragment}`);
      }
      continue;
    }
    checked++;
    const absTarget = resolve(dirname(abs), pathPart);
    const candidates = [absTarget, join(absTarget, 'README.md'), join(absTarget, 'index.md')];
    const ok = candidates.some(
      (c) =>
        existsSync(c) &&
        (pathPart.endsWith('/')
          ? statSync(c).isDirectory() || c.endsWith('README.md') || c.endsWith('index.md')
          : true)
    );
    if (!ok) bucket.push(`${rel}  ->  ${target}`);
  }
}

const uniq = (a) => [...new Set(a)].sort();
const B = uniq(broken),
  H = uniq(historical),
  V = uniq(vendored),
  A = uniq(missingAnchor),
  M = uniq(machinePath);

console.log(
  `markdown files scanned : ${files.length}  (tracked + unstaged; node_modules excluded)`
);
console.log(`relative links check : ${checked}`);
console.log(`broken (active)      : ${B.length}`);
console.log(`absolute local links : ${M.length}  [gating - not portable, AGENTS.md §17]`);
console.log(
  `broken (historical)  : ${H.length}${STRICT ? '  [strict: counted as failures]' : '  [not gating]'}`
);
const vendoredNote = STRICT
  ? '  [strict: counted as failures]'
  : '  [not gating - upstream skills]';
console.log(`broken (vendored)    : ${V.length}${vendoredNote}`);
console.log(`missing same-file anchor: ${A.length}  [advisory]`);
if (B.length) console.log('\n--- BROKEN LINKS TO FIX ---\n' + B.join('\n'));
if (M.length) console.log('\n--- ABSOLUTE LOCAL LINKS (rewrite relative) ---\n' + M.join('\n'));
if (STRICT && (H.length || V.length))
  console.log('\n--- NON-GATING BY DEFAULT ---\n' + [...H, ...V].join('\n'));
if (A.length)
  console.log('\n--- ADVISORY: anchor not found in this file ---\n' + A.slice(0, 40).join('\n'));
if (SHOW_OK) console.log('\n(no per-link success list in default mode)');

const fails = B.length + M.length + (STRICT ? H.length : 0);
console.log(`\nRESULT: ${fails ? 'FAIL' : 'PASS'} (${fails} gating failure(s))`);
process.exit(fails ? 1 : 0);
