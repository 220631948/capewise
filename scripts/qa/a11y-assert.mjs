#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/a11y-assert.mjs
 * PURPOSE:   Fail-closed axe assertion harness for the docs/performance/ audit.
 *   Lighthouse's accessibility score is weighted so that `target-size` and
 *   `label-content-name-mismatch` barely move it (03 §1), so a score cannot be
 *   the regression gate. This tool asserts on named rules and exits non-zero
 *   when any of them still has violating nodes.
 * RESPONSIBILITIES:
 *   - Load a route in Playwright Chromium at both audited viewports.
 *   - Run axe-core with WCAG 2.0/2.2 A+AA tags.
 *   - Exit 1 when a forbidden rule has >=1 node, 0 when clean, 2 on tooling error.
 *   - Persist per-viewport violation counts as machine-readable evidence.
 * ARCHITECTURE ROLE: QA harness under scripts/qa/, peer of perf-matrix.mjs and
 *   perf-extract.mjs. Consumed by Wave 1 of docs/performance/09 as the before/after
 *   gate for every OPT-010..OPT-018 task, and by 10/11 for the a11y regression check.
 * KEY ELEMENTS:       VIEWPORTS, unknownRules(), analyzeAt(), main()
 * DEPENDENCIES:       @playwright/test (devDep), @axe-core/playwright (devDep),
 *   node:fs. No new packages; Playwright chromium is already installed.
 * DATA FLOW: Input: --url --forbid [--profile|--storageState] [--only] [--settle]
 *                    [--theme light|dark]
 *            Output: docs/performance/artifacts/diagnostics/a11y-<slug>[-<theme>].json,
 *                    stdout counts per rule per viewport, process exit code.
 * CHANGE NOTES:
 *   - Unknown rule ids ABORT (exit 2) instead of reporting 0: axe 4.13 renamed
 *     `target-size` to `target-size-minimum`, and a silent zero is the failure mode
 *     that would let a real violation pass as fixed.
 *   - Both viewports are measured because the audit found failures that exist only
 *     at mobile size (/sources color-contrast: 10 nodes mobile vs 1 desktop).
 *   - `--settle` delay is required: the app mounts overlays and hydration-dependent
 *     nodes after first paint, so a DOMContentLoaded snapshot under-reports.
 *   - `--theme light|dark` seeds localStorage['vite-ui-theme'] in a Playwright init
 *     script, i.e. before any page script runs, so ThemeContext mounts already in the
 *     requested theme; the value is recorded in the result JSON and appended to the
 *     default output slug (a11y-<route>-<theme>.json). Omitting --theme leaves the
 *     previous behaviour (context default) unchanged. "system" is rejected: it
 *     resolves to the host OS preference and would not be reproducible evidence.
 *   - 2026-10-09: `--forbid label-content-name-mismatch` aborted on a route that
 *     genuinely violates it. Cause: @axe-core/playwright defaults `resultTypes` to
 *     `['violations']`, so `passes/incomplete/inapplicable` are always empty and a rule
 *     that ran CLEANLY was indistinguishable from a rule that never ran. The executed-set
 *     check is now a registry check (`axe.getRules()` in-page) and the bucket list is
 *     recorded separately as `executedRuleIds`. Do NOT "fix" this by adding
 *     `.options({ resultTypes: [...] })`: measured on a fixture, calling options() after
 *     withTags() drops the tag restriction and axe reverts to its default run, which
 *     excludes every `experimental`-tagged rule — the opposite of what is wanted.
 *   - Rules tagged `experimental` (in axe 4.13 that includes
 *     `label-content-name-mismatch`, i.e. WCAG 2.5.3 Label in Name) only run when
 *     `experimental` is in `--tags`. A gate without it silently cannot see those rules,
 *     which is why the 2026-10-08 "10/10 gates GREEN" pass did not contradict the
 *     Lighthouse reports that still listed label-content-name-mismatch.
 *   - 2026-12-21: Guarded CLI main() behind an entrypoint check and exported
 *     VIEWPORTS, WCAG_AA_TAGS, launchBrowser, and analyzeAt so
 *     scripts/qa/a11y-ci-audit.mjs can reuse the same browser/viewport/axe
 *     assertions across all 14 public & guest routes in CI.
 *   - 2026-12-28: Added optional `config.afterAnalyze(page)` hook to `analyzeAt`
 *     so callers can run post-axe DOM assertions (such as WCAG 1.4.12 text spacing
 *     and 200% resize clipping checks) inside the existing Playwright page lifecycle.
 * AI AGENT NOTES:
 *   - This proves the named rules only. It does NOT prove WCAG conformance and must
 *     never be quoted as a conformance statement (03 §1).
 *   - Never commit a --storageState or --profile path into a report; they hold sessions.
 * ============================================================
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';

export const WCAG_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
}
function hasFlag(name) {
  return process.argv.includes(`--${name}`);
}

const URL_ = arg('url', 'http://127.0.0.1:4173/');
const FORBID_RAW = arg('forbid', '');
const SETTLE_MS = Number(arg('settle', 2500));
const THEME = arg('theme', '');
if (THEME && !['light', 'dark'].includes(THEME)) {
  console.error(`ERROR: --theme must be "light" or "dark" (got "${THEME}"). ` +
    '"system" is rejected because it resolves to the host OS preference, which is not reproducible evidence.');
  process.exit(2);
}
const SLUG = (new URL(URL_).pathname.replace(/^\/|\/$/g, '').replace(/\W+/g, '-') || 'root');
const OUT = arg('out', path.join(
  'docs/performance/artifacts/diagnostics',
  `a11y-${SLUG}${THEME ? `-${THEME}` : ''}.json`,
));
const ONLY = arg('only', 'mobile,desktop').split(',');
// best-practice is included on purpose: `region`, `label-content-name-mismatch` and
// `nested-interactive` — three of the audit's A11Y findings — are best-practice rules
// in axe 4.13 and would be invisible under a WCAG-tags-only run.
const TAGS = arg('tags', 'wcag2a,wcag2aa,wcag21a,wcag21aa,wcag22aa,best-practice').split(',');

/**
 * Playwright 1.63 on this host expects a browser build that is not installed
 * (chromium_headless_shell-1243 vs the installed -1208). Driving the system Chrome
 * instead is not a workaround for its own sake: perf-matrix.mjs audits through
 * chrome-launcher, i.e. the very same binary, so a11y and perf evidence come from one
 * engine and stay comparable.
 */
function systemChrome() {
  for (const p of ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium', '/usr/bin/chromium-browser']) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}
const EXECUTABLE = arg('executablePath', '') || process.env.QA_CHROME_PATH || systemChrome();

export async function launchBrowser() {
  try {
    return await chromium.launch({
      executablePath: EXECUTABLE || undefined,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
  } catch (e) {
    console.error(`ERROR: cannot launch a browser (${EXECUTABLE || 'playwright bundled chromium'}). ` +
      `Install one with \`npx playwright install chromium\` or pass --executablePath. Detail: ${e.message.split('\n')[0]}`);
    process.exit(2);
  }
}


// Must match the screenEmulation used by scripts/qa/perf-matrix.mjs, or the a11y
// "after" numbers are not comparable with the Lighthouse "after" numbers.
export const VIEWPORTS = {
  mobile: { viewport: { width: 412, height: 915 }, deviceScaleFactor: 1.75, isMobile: true, hasTouch: true },
  desktop: { viewport: { width: 1350, height: 900 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
};

function contextOptions() {
  const state = arg('storageState', '');
  if (state && fs.existsSync(state)) return { storageState: path.resolve(state) };
  return {};
}

/**
 * @param {string[]} candidateIds rule names the caller asked to forbid
 * @param {string[]} liveIds      rule ids axe actually loaded
 * @returns {string[]} unknown ids
 */
export function unknownRules(candidateIds, liveIds) {
  return candidateIds.filter((id) => !liveIds.includes(id));
}

export async function analyzeAt(browser, opts, viewportName, config = {}) {
  const targetUrl = config.url ?? URL_;
  const settleMs = config.settleMs ?? SETTLE_MS;
  const theme = config.theme ?? THEME;
  const tags = config.tags ?? TAGS;
  const extraRules = config.extraRules ?? [];
  const ctx = await browser.newContext({ ...opts, ...VIEWPORTS[viewportName] });
  const page = await ctx.newPage();
  let landed = null;
  try {
    if (theme) {
      // Init scripts run before any page script on every navigation, so
      // ThemeContext's mount-time read (localStorage['vite-ui-theme']) sees the value.
      await page.addInitScript((t) => {
        try { localStorage.setItem('vite-ui-theme', t); } catch { /* storage disabled: theme stays default */ }
      }, theme);
    }
    // 'load' + a fixed settle, NOT 'networkidle': /app/map and /sources keep live
    // connections open (SSE, tile streams) and never go idle, so networkidle times out
    // and the harness would report nothing for the busiest pages in the audit.
    await page.goto(targetUrl, { waitUntil: 'load', timeout: 45000 })
      .catch(() => page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 20000 }));
    await page.waitForTimeout(settleMs);
    landed = page.url();
    const builder = new AxeBuilder({ page }).withTags(tags);
    const res = await builder.analyze();
    const formatViolation = (v) => ({
      id: v.id,
      impact: v.impact,
      wcag: (v.tags || []).filter((t) => /^wcag|^best-practice/.test(t)).sort(),
      nodes: v.nodes.map((n) => ({
        target: (n.target || []).join(' '),
        html: (n.html || '').replace(/\s+/g, ' ').slice(0, 180),
      })),
      nodeCount: v.nodes.length,
    });
    const violationsById = new Map();
    for (const v of res.violations) {
      violationsById.set(v.id, formatViolation(v));
    }
    // The rules axe actually executed this run, taken from the result buckets. With the
    // builder's default `resultTypes: ['violations']` this list contains ONLY violating
    // rules, so it proves "something is wrong" but cannot prove "the rule ran and was
    // clean" — see the CHANGE NOTES entry above.
    const ruleIdsSet = new Set(['passes', 'violations', 'incomplete', 'inapplicable']
      .flatMap((k) => (res[k] || []).map((r) => r.id))
      .filter(Boolean));
    // Two different questions, both must be answerable before a zero means anything:
    //   allRules  — does this rule id exist in this axe version at all?  (typo detection)
    //   eligible  — will axe actually evaluate it under the requested --tags?
    // axe.getRules(tags) matches on tags ONLY, so it happily returns rules that the run
    // then drops: measured on .qa/a11y-map/control-fixtures.html, label-content-name-mismatch
    // is absent from every result bucket with the default tags and fires 3 nodes once
    // "experimental" is added, yet getRules(['wcag21a',…]) lists it either way. The
    // exclusion is a run-time filter on the rule's own tags, so eligibility is derived here.
    const ruleRegistry = await page.evaluate((activeTags) => {
      try {
        if (typeof window.axe === 'undefined' || typeof window.axe.getRules !== 'function') return null;
        const all = window.axe.getRules();
        const META_EXCLUDED = ['experimental', 'deprecated'];
        return {
          all: all.map((r) => r.ruleId).filter(Boolean),
          eligible: all
            .filter((r) => {
              const rt = r.tags || [];
              if (!rt.some((t) => activeTags.includes(t))) return false;
              return rt.every((t) => !META_EXCLUDED.includes(t) || activeTags.includes(t));
            })
            .map((r) => r.ruleId)
            .filter(Boolean),
        };
      } catch {
        return null;
      }
    }, tags);
    if (extraRules.length > 0 && ruleRegistry) {
      const validExtraRules = extraRules.filter((id) => ruleRegistry.all.includes(id));
      if (validExtraRules.length > 0) {
        const extraRes = await new AxeBuilder({ page }).withRules(validExtraRules).analyze();
        for (const v of extraRes.violations) {
          violationsById.set(v.id, formatViolation(v));
        }
        for (const k of ['passes', 'violations', 'incomplete', 'inapplicable']) {
          for (const r of extraRes[k] || []) {
            if (r.id) ruleIdsSet.add(r.id);
          }
        }
        for (const id of validExtraRules) {
          if (!ruleRegistry.eligible.includes(id)) {
            ruleRegistry.eligible.push(id);
          }
        }
      }
    }
    const ids = [...violationsById.values()];
    const ruleIds = [...ruleIdsSet];
    // DOM sanity: "0 violations" on a route whose controls never mounted is not a pass.
    // Recorded so a clean reading can be told apart from an under-rendered one.
    const rendered = await page.evaluate(() => ({
      buttons: document.querySelectorAll('button, a[href], input, select, textarea').length,
      nodes: document.querySelectorAll('*').length,
      title: document.title,
      // Proof the --seed actually took: ThemeContext toggles these root classes
      // (src/contexts/ThemeContext.tsx). Without this, a no-op seed would let a
      // light-theme run masquerade as dark evidence in the result JSON.
      appliedTheme: document.documentElement.classList.contains('dark') ? 'dark'
        : document.documentElement.classList.contains('light') ? 'light' : 'none',
    }));
    const afterAnalyzeResult = typeof config.afterAnalyze === 'function'
      ? await config.afterAnalyze(page)
      : null;
    return {
      landed,
      violations: ids,
      ruleIds,
      ruleRegistry,
      rendered,
      axeVersion: res.testEngine?.version ?? null,
      afterAnalyzeResult,
    };
  } finally {
    await ctx.close();
  }
}

async function main() {
  if (!FORBID_RAW) {
    console.error('ERROR: --forbid is required (comma-separated axe rule ids, or "all"). ' +
      'A gate with no rules cannot fail, so it cannot prove a fix.');
    process.exit(2);
  }
  // Preflight: a target that never answered must abort. Falling through would print
  // "0 forbidden hits" and a caller would read a dead server as an accessibility pass.
  try {
    await fetch(URL_, { method: 'GET' });
  } catch (e) {
    console.error(`ERROR: ${URL_} is not reachable (${e.message}). Start a preview server — ` +
      'an unreachable target is never evidence of zero violations.');
    process.exit(2);
  }
  const browser = await launchBrowser();
  const opts = contextOptions();
  const result = { url: URL_, at: new Date().toISOString(), settleMs: SETTLE_MS, tags: TAGS, theme: THEME || 'unset', viewports: {} };
  const forbid = FORBID_RAW.split(',').map((s) => s.trim()).filter(Boolean);
  let totalHits = 0;

  for (const name of ONLY) {
    if (!VIEWPORTS[name]) { console.error(`ERROR: unknown --only value "${name}" (mobile|desktop)`); process.exit(2); }
    const r = await analyzeAt(browser, opts, name);
    result.viewports[name] = {
      landed: r.landed,
      axeVersion: r.axeVersion,
      violationRules: r.violations.length,
      violationNodes: r.violations.reduce((a, v) => a + v.nodeCount, 0),
      byRule: r.violations.map(({ id, impact, nodeCount, wcag, nodes }) => ({ id, impact, nodeCount, wcag, nodes: nodes.slice(0, 12) })),
      // Render-sanity evidence: a clean violation count on a route whose controls
      // never mounted is not a pass. Previously computed in analyzeAt() and then
      // dropped here, which made an under-rendered run indistinguishable from a
      // real one. Always cross-check buttons/nodes against the expected page shape.
      renderSanity: { buttons: r.rendered.buttons, nodes: r.rendered.nodes, title: r.rendered.title },
      appliedTheme: r.rendered.appliedTheme,
    };
    if (THEME && r.rendered.appliedTheme !== THEME) {
      console.error(`ERROR: --theme ${THEME} but ${name} mounted as "${r.rendered.appliedTheme}" — ` +
        'the seed did not take. Aborting fail-closed rather than recording another theme\'s result.');
      process.exitCode = 2;
      continue;
    }
    if (!r.ruleRegistry || !r.ruleRegistry.all.length) {
      console.error(`ERROR: could not read axe's rule registry at ${name} — cannot validate --forbid ids. ` +
        'Aborting fail-closed rather than reporting zero.');
      process.exitCode = 2;
      continue;
    }
    result.viewports[name].eligibleRuleCount = r.ruleRegistry.eligible.length;
    const wanted = forbid.filter((f) => f !== 'all');
    // Two distinct failures, both fatal: a rule that does not exist (typo, or renamed
    // between axe versions) and a rule that exists but no tag in this run selects.
    const missing = unknownRules(wanted, r.ruleRegistry.all);
    const ineligible = unknownRules(wanted, r.ruleRegistry.eligible);
    if (missing.length) {
      console.error(`ERROR: rule id(s) do not exist in axe ${r.axeVersion}: ${missing.join(', ')}. ` +
        'Reporting zero would be a false pass — aborting.');
      process.exitCode = 2;
      continue;
    }
    if (ineligible.length) {
      console.error(`ERROR: rule(s) exist but no tag in --tags ${TAGS.join(',')} selects them: ` +
        `${ineligible.join(', ')}. Add the rule's tag (e.g. "experimental" for ` +
        'label-content-name-mismatch) to --tags. A gate that cannot run a rule can only ' +
        'report a meaningless zero — aborting.');
      process.exitCode = 2;
      continue;
    }
    const hits = r.violations.filter((v) => forbid.includes('all') || forbid.includes(v.id));
    const nodes = hits.reduce((a, h) => a + h.nodeCount, 0);
    totalHits += nodes;
    result.viewports[name].forbiddenHits = nodes;
    result.viewports[name].forbiddenRules = hits.map((h) => h.id);
    console.log(`${URL_} [${name}]${THEME ? ` theme=${THEME}` : ''} landed=${new URL(r.landed).pathname} ` +
      `axe ${r.axeVersion}: ${result.viewports[name].violationRules} rules / ` +
      `${result.viewports[name].violationNodes} nodes violating; forbidden hits: ${nodes}`);
    for (const h of hits) console.log(`    ${h.id} (${h.impact}) x${h.nodeCount} — ${h.nodes[0]?.target}`);
  }

  await browser.close();
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(result, null, 1));
  console.log(`wrote ${OUT}`);
  if (process.exitCode === 2) return;
  console.log(totalHits ? `FAIL: ${totalHits} forbidden node(s) remain` : `PASS: no forbidden rule violated`);
  process.exit(totalHits ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
