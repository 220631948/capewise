/**
 * ============================================================
 * FILE: .docs-research/inventory-components.mjs
 * PURPOSE:
 *   Read-only static inventory of every file under src/components for
 *   documentation generation. Emits markdown + JSON describing LOC, exported
 *   names, Props fields, resolved consumers, and code markers.
 *
 * RESPONSIBILITIES:
 *   - Build an import graph across src/ by resolving import specifiers.
 *   - Report per-component facts derived only from source text.
 *   - Flag header-claim vs marker evidence so docs stay verifiable.
 *
 * ARCHITECTURE ROLE:
 *   Scratch tooling for the docs pass. Consumes src/, produces
 *   .docs-research/inventory-components.{md,json}. Nothing imports it.
 *
 * KEY ELEMENTS:
 *   - walk(), resolveSpec(), analyze()
 *
 * DEPENDENCIES:
 *   - node built-ins: fs, path
 *
 * DATA FLOW:
 *   Input: filesystem scan of src/
 *   Output: .docs-research/inventory-components.md and .json
 *
 * CHANGE NOTES:
 *   - Consumer counts use resolved import paths, not textual grep, so
 *     barrel re-exports are attributed to the real file.
 *   - "purpose" is taken from the FILE: header PURPOSE section and is a
 *     claim by that file, not verified behavior.
 *
 * AI AGENT NOTES:
 *   - Never writes into src/. Do not add side effects beyond the two outputs.
 * ============================================================
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SRC = path.join(ROOT, 'src');
const EXTS = ['.ts', '.tsx', '.js', '.jsx'];

function walk(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(abs, acc);
    else if (EXTS.includes(path.extname(entry.name))) acc.push(abs);
  }
  return acc;
}

const allFiles = walk(SRC);
const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
const files = new Map(allFiles.map((p) => [rel(p), p]));
const stripComments = (s) =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

// ---- import graph: spec -> resolved repo-relative file ----
function resolveSpec(spec, fromFile) {
  if (spec.startsWith('@/')) {
    const base = spec.slice(2);
    for (const e of EXTS) if (files.has(`src/${base}${e}`)) return `src/${base}${e}`;
    for (const e of EXTS) if (files.has(`src/${base}/index${e}`)) return `src/${base}/index${e}`;
    return null;
  }
  if (!spec.startsWith('.')) return null;
  const dir = path.dirname(path.join(ROOT, fromFile));
  const target = path.resolve(dir, spec);
  const r = rel(target);
  if (files.has(r)) return r;
  const abs = path.join(ROOT, r);
  if (fs.existsSync(abs)) {
    for (const e of EXTS) if (files.has(`${r}${e}`)) return `${r}${e}`;
    for (const e of EXTS) if (files.has(`${r}/index${e}`)) return `${r}/index${e}`;
  }
  return null;
}

const importsOf = new Map();
const externalSpecsOf = new Map();
for (const [r, abs] of files) {
  const code = stripComments(fs.readFileSync(abs, 'utf8'));
  const specs = [...code.matchAll(/(?:from|import)\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
  const resolved = new Set();
  const external = new Set();
  for (const s of specs) {
    const rr = resolveSpec(s, r);
    if (rr) resolved.add(rr);
    else external.add(s);
  }
  importsOf.set(r, resolved);
  externalSpecsOf.set(r, external);
}

const consumers = new Map();
for (const [r, set] of importsOf) {
  for (const dep of set) {
    if (!consumers.has(dep)) consumers.set(dep, new Set());
    consumers.get(dep).add(r);
  }
}

const MARK = {
  todo: /TODO|FIXME|XXX|HACK/,
  mock: /\bMOCK|mock|fake|dummy|synthetic|fixture|DEMO_|hardcoded/,
  stub: /not implemented|coming soon|placeholder|@deprecated|return null/,
  a11y: /aria-[a-z]+|role=|htmlFor|srOnly|sr-only/,
  responsive: /\b(sm|md|lg|xl|2xl):/,
  memo: /useMemo|useCallback|React\.memo|memo\(/,
  effects: /useEffect|useLayoutEffect/,
  handlers: /onClick|onChange|onSubmit|onKeyDown|onDrop|onDrag/,
  firestore: /collection\(|doc\(|getDocs\(|setDoc\(|updateDoc\(|deleteDoc\(|onSnapshot/,
  net: /fetch\(|\/api\/|algoliasearch|axios/,
};

function analyze(r) {
  const abs = path.join(ROOT, r);
  const raw = fs.readFileSync(abs, 'utf8');
  const code = stripComments(raw);
  const exports = [
    ...raw.matchAll(/export\s+(?:default\s+)?(?:async\s+)?(?:function|const|class|interface|type|enum)\s+([A-Za-z0-9_]+)/g),
  ].map((m) => m[1]);
  const propsIface = [
    ...raw.matchAll(/(?:interface|type)\s+([A-Za-z0-9_]*Props)\s*(?:=\s*)?\{([\s\S]{0,2500}?)\n\}/g),
  ].map((m) => ({
    name: m[1],
    fields: [...m[2].matchAll(/^\s*(?:readonly\s+)?(\w+)(\??):\s*/gm)].map((f) => f[1] + (f[2] === '?' ? '?' : '')),
  }));
  const headerPurpose = /PURPOSE:\n\s*((?:(?:\*| ).*){1,4})/.exec(raw);
  const lines = raw.split('\n');
  return {
    file: r,
    dir: path.posix.dirname(r).replace('src/components/', ''),
    loc: lines.length,
    exports,
    props: propsIface,
    consumers: [...(consumers.get(r) || [])].sort(),
    purpose: headerPurpose ? headerPurpose[1].replace(/\n\s*\*?\s*/g, ' ').trim().slice(0, 260) : null,
    externals: [...(externalSpecsOf.get(r) || [])].filter((s) => !s.startsWith('.')).sort(),
    markers: Object.fromEntries(
      Object.entries(MARK).map(([k, re]) => [k, re.test(code) ? (code.match(new RegExp(re.source, 'g')) || []).length : 0]),
    ),
  };
}

const compFiles = [...files.keys()].filter((r) => r.startsWith('src/components/')).sort();
const data = compFiles.map(analyze);
fs.writeFileSync('.docs-research/inventory-components.json', JSON.stringify(data, null, 2));

const byDir = new Map();
for (const d of data) {
  const k = d.dir === 'src/components' ? '(root)' : d.dir;
  if (!byDir.has(k)) byDir.set(k, []);
  byDir.get(k).push(d);
}

let md = `# Component inventory (mechanical, generated)\n\n`;
md += `Source of truth: filesystem scan of src/components. Consumers = files in src/ whose import specifier resolves to this file (barrel re-exports attributed to the real file). Counts for markers = regex hits in comment-stripped code; they are signal, not proof. purpose = verbatim claim from the file's own FILE: header (may be stale).\n\n`;
md += `Total component-layer files: ${data.length}\n\n`;
for (const [dir, items] of [...byDir].sort((a, b) => b[1].length - a[1].length)) {
  md += `## ${dir} (${items.length} files, ${items.reduce((s, i) => s + i.loc, 0)} LOC)\n\n`;
  md += `| file | LOC | exports | consumers | a11y | resp | memo | fx | handlers | firestore | net | mock/stub markers |\n`;
  md += `| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |\n`;
  for (const it of items) {
    const m = it.markers;
    md += `| ${it.file.split('/').pop()} | ${it.loc} | ${it.exports.join(', ') || '—'} | ${it.consumers.length} | ${m.a11y} | ${m.responsive} | ${m.memo} | ${m.effects} | ${m.handlers} | ${m.firestore} | ${m.net} | T${m.todo}/M${m.mock}/S${m.stub} |\n`;
  }
  md += `\n`;
}
md += `## Per-file detail (purpose claim, props fields, consumer paths)\n\n`;
for (const it of data) {
  md += `### ${it.file} — ${it.loc} LOC\n`;
  md += `- exports: ${it.exports.join(', ') || '(none matched)'}\n`;
  for (const p of it.props) md += `- ${p.name}: ${p.fields.join(', ') || '(empty)'}\n`;
  if (it.purpose) md += `- header-purpose claim: ${it.purpose}\n`;
  if (it.externals.length) md += `- external imports: ${it.externals.join(', ')}\n`;
  if (it.consumers.length) md += `- consumed by: ${it.consumers.join(', ')}\n`;
  else md += `- consumed by: NO IMPORTERS FOUND IN src/\n`;
  md += `\n`;
}
fs.writeFileSync('.docs-research/inventory-components.md', md);
console.log(`files=${data.length} md_lines=${md.split('\n').length}`);
