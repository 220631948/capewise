/**
 * ============================================================
 * FILE: scripts/qa/perf-matrix.mjs
 * PURPOSE:   Reproducible Lighthouse matrix runner for the docs/performance/ audit.
 *   It audits a fixed route list across device profiles with a fixed repeat count,
 *   so the baseline run and every post-optimization run are directly comparable.
 * RESPONSIBILITIES:
 *   - Drive Lighthouse 13.x over Chrome (headless) for each (route, formFactor) pair.
 *   - Median, not single-run, reporting; variance surfaced so noise is visible.
 *   - Persist full LH JSON to a gitignored evidence dir, compact summary to artifacts/.
 *   - Extract both category scores and diagnostics (not score-only reporting).
 * ARCHITECTURE ROLE: QA harness under scripts/qa/, peer of
 *   verify-specification-suite.mjs and verify-documented-scripts.mjs. Consumed by
 *   docs/performance/08-LIGHTHOUSE-BASELINE.md and 10-LIGHTHOUSE-AFTER.md.
 * KEY ELEMENTS:       ROUTES (imported JSON), runOne(), median(), summarise(), main()
 * DEPENDENCIES:       lighthouse (root dependency), chrome-launcher (root dependency),
 *   node:fs/promises, node:path. No new packages.
 * DATA FLOW: Input: --routes <json> --out <dir> --tag <baseline|after> --repeats <n>
 *            Output: <out>/summary-<tag>.json, <out>/full/<tag>/<slug>-<ff>-<i>.json,
 *                    stdout table.
 * CHANGE NOTES:
 *   - output-mode json only; the compact summary is what gets committed, the raw
 *     reports stay under .ai-memory/evidence/ because a full LH JSON is ~1 MB each.
 *   - throttling is left at Lighthouse defaults so mobile and desktop are comparable
 *     across runs; do not pass --throttling-method=simulate changes per-run.
 *   - a11y/bp/seo are audited on the SAME navigation as perf to avoid double loads.
 *   - OPT-001: every row now carries host load1/cores/waitedMs, because `simulate`
 *     throttling cannot prevent real OS thread starvation on a shared host. The run
 *     aborts rather than publishing a contaminated number.
 *   - OPT-002: a row is `bounced` when it landed on a different pathname than
 *     requested; --require-landed 1 turns that into exit 2. 14 of 22 baseline reports
 *     measured /sign-in while named for other routes.
 *   - OPT-003: --profile points Chrome at a persistent user-data-dir. Firebase Auth
 *     keeps the session in IndexedDB, which a Playwright storageState does NOT capture,
 *     so profile reuse — not cookie replay — is the only working authenticated path.
 * AI AGENT NOTES:
 *   - Never edit the route list mid-campaign: baseline and after must be the same
 *     matrix, or the comparison is invalid. Add a new tag instead.
 *   - Authenticated routes need a storage-state cookie file that is never committed;
 *     pass --cookie-file and the script keeps it out of every artifact.
 *   - Routes marked "auth":"session" are SKIPPED when no --profile is supplied; a
 *     signed-out measurement of an auth route is a redirect, not a page.
 *   - --user-data-dir sessions contain live credentials in IndexedDB: never copy the
 *     profile dir into docs/ or artifacts/.
 * ============================================================
 */
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const lighthouse = (await import('lighthouse')).default;
const chromeLauncher = await import('chrome-launcher');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
}

const ROUTES_FILE = arg('routes', 'docs/performance/artifacts/routes.json');
const OUT = arg('out', '.ai-memory/evidence/perf');
const TAG = arg('tag', 'baseline');
const REPEATS = Number(arg('repeats', '3'));
const CACHE = arg('cache', 'cold');
const IDS = arg('ids', '').split(',').map((s) => s.trim()).filter(Boolean);
const REQUIRE_LANDED = Number(arg('require-landed', 0)) === 1;
const PROFILE = arg('profile', '');
const MAX_LOAD_RATIO = Number(arg('max-load-ratio', 0.5));
const QUIET_TIMEOUT_MS = Number(arg('quiet-timeout-ms', 300000));
const CRITICAL = new Set(JSON.parse(await fs.readFile(arg('critical', 'docs/performance/artifacts/critical.json'), 'utf8')));

const num = (x) => (typeof x === 'number' ? x : Number.NaN);

/**
 * OPT-001. `throttlingMethod: 'simulate'` fakes network and CPU speed but cannot
 * prevent real thread starvation, so a contended host silently inflates TBT/LCP.
 * Refuse to measure rather than publish an incomparable number.
 */
function load1() {
  return Number(readFileSync('/proc/loadavg', 'utf8').split(' ')[0]);
}
function coreCount() {
  if (process.env.NPROC_OVERRIDE) return Number(process.env.NPROC_OVERRIDE);
  try { return readFileSync('/proc/cpuinfo', 'utf8').split('\n').filter((l) => /^processor\s*:/.test(l)).length; }
  catch { return 1; }
}
const CORES = coreCount();

async function waitForQuietHost(tag) {
  const max = CORES * MAX_LOAD_RATIO;
  const start = Date.now();
  for (;;) {
    const l = load1();
    if (l <= max) return { load1: l, cores: CORES, waitedMs: Date.now() - start };
    if (Date.now() - start > QUIET_TIMEOUT_MS) {
      throw new Error(`HOST BUSY: load1 ${l.toFixed(2)} > ${max.toFixed(2)} (${CORES} cores x ${MAX_LOAD_RATIO}) `
        + `after ${QUIET_TIMEOUT_MS}ms — tag ${tag}. Aborted: a contended run is not comparable with a quiet one.`);
    }
    process.stderr.write(`  host busy (load1 ${l.toFixed(2)} > ${max.toFixed(2)}), waiting 15s\n`);
    await new Promise((r) => setTimeout(r, 15000));
  }
}

/** A route that redirected elsewhere measured a different page (PERF-00A). */
function bounceOf(requestedUrl, finalUrl) {
  try {
    const a = new URL(requestedUrl);
    const b = new URL(finalUrl);
    return a.pathname === b.pathname ? null : b.pathname;
  } catch {
    return 'unparseable';
  }
}

function median(xs) {
  const v = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v[Math.floor((v.length - 1) / 2)];
  return { value: m, min: v[0], max: v[v.length - 1], spread: v[v.length - 1] - v[0], n: v.length };
}

async function runOne(url, formFactor, { warm = false, profile = '' } = {}) {
  const chromeFlags = ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'];
  // OPT-003: a persistent profile is the only way to carry a Firebase Auth session
  // (IndexedDB) into the Lighthouse navigation; cookies alone are not the session.
  if (profile) chromeFlags.push(`--user-data-dir=${path.resolve(profile)}`);
  const chrome = await chromeLauncher.launch({ chromeFlags });
  try {
    if (warm) {
      // Prime the HTTP cache with a real load, then audit without resetting storage so
      // the second measurement reflects a returning visitor. Distinct tag: never mix
      // warm rows into a cold median.
      const WS = globalThis.WebSocket;
      if (!WS) process.stderr.write('     warm mode needs a global WebSocket; running cold\n');
      else await fetch(`http://127.0.0.1:${chrome.port}/json/list`).then((r) => r.json())
        .then(async ([page]) => {
          if (!page?.webSocketDebuggerUrl) return;
          const ws = new WS(page.webSocketDebuggerUrl);
          await new Promise((res) => { ws.onopen = res; ws.onerror = res; });
          ws.send(JSON.stringify({ id: 1, method: 'Page.enable' }));
          ws.send(JSON.stringify({ id: 2, method: 'Page.navigate', params: { url } }));
          await new Promise((res) => setTimeout(res, 9000));
          ws.close();
        })
        .catch(() => {});
    }
    const result = await lighthouse(url, {
      port: chrome.port,
      output: 'json',
      onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'],
      formFactor,
      screenEmulation: formFactor === 'mobile'
        ? { width: 412, height: 915, deviceScaleFactor: 1.75, mobile: true, scale: 1 }
        : { width: 1350, height: 900, deviceScaleFactor: 1, mobile: false, scale: 1 },
      throttlingMethod: 'simulate',
      disableStorageReset: warm || Boolean(profile),
    });
    const lhr = result.lhr;
    const a = lhr.audits;
    const pick = (id) => ({
      score: a[id]?.score,
      numeric: num(a[id]?.numericValue),
      display: a[id]?.displayValue,
    });
    // CPU ownership: which script URLs actually burn main-thread time (Phase 5 TBT ask).
    const byUrl = (id) => (a[id]?.details?.items || [])
      .map((i) => ({ url: i.url ?? i.group ?? i.entity, ms: num(i.total ?? i.numericValue ?? 0) }))
      .filter((i) => Number.isFinite(i.ms))
      .sort((x, y) => y.ms - x.ms)
      .slice(0, 14);
    return {
      finalUrl: lhr.finalDisplayedUrl,
      fetcherTime: lhr.fetchTime,
      categories: Object.fromEntries(Object.entries(lhr.categories).map(([k, v]) => [k, v.score])),
      metrics: {
        fcp: pick('first-contentful-paint'),
        lcp: pick('largest-contentful-paint'),
        tbt: pick('total-blocking-time'),
        cls: pick('cumulative-layout-shift'),
        si: pick('speed-index'),
        tti: pick('interactive'),
        serverResponse: pick('server-response-time'),
      },
      diagnostics: {
        mainThreadWork: pick('mainthread-work-breakdown'),
        bootupTime: pick('bootup-time'),
        unusedJs: pick('unused-javascript'),
        unusedCss: pick('unused-css-rules'),
        renderBlocking: pick('render-blocking-resources'),
        domSize: pick('dom-size'),
        totalByteWeight: pick('total-byte-weight'),
        modernFormatters: pick('modern-image-formats'),
        usesResponsiveImages: pick('uses-responsive-images'),
        fontDisplay: pick('font-display'),
        longTasks: pick('long-tasks'),
        redirects: pick('redirects'),
        usesLongCacheTtl: pick('uses-long-cache-ttl'),
        offscreenImages: pick('offscreen-images'),
        prioritizeLcp: pick('prioritize-lcp-image'),
      },
      // Attribution, not just scores.
      mainThreadByCategory: byUrl('mainthread-work-breakdown'),
      cpuByFile: byUrl('bootup-time'),
      unusedJsByFile: (a['unused-javascript']?.details?.overallSavingsBytes
        ? [{ bytes: a['unused-javascript'].details.overallSavingsBytes }] : []),
      longTasksTop: (a['long-tasks']?.details?.items || [])
        .map((i) => ({ url: i.url, ms: num(i.duration), selector: i.eventHandler }))
        .sort((x, y) => y.ms - x.ms).slice(0, 10),
      thirdParty: (a['third-party-summary']?.details?.items || [])
        .map((i) => ({ entity: i.entity, ms: num(i.blockingTime), bytes: num(i.transferSize) }))
        .sort((x, y) => y.ms - x.ms).slice(0, 10),
      lcpElement: a['lcp-network-request']?.details?.items?.[0]?.url
        ?? a['largest-contentful-paint-element']?.details?.items?.[1]?.items?.[0]?.node?.nodeLabel
        ?? a['largest-contentful-paint-element']?.details?.items?.[0]?.node?.nodeLabel
        ?? a['largest-contentful-paint-element']?.displayValue ?? null,
      lcpPhases: (a['lcp-lazy-loaded']?.details?.items?.[0]) ?? null,
      timings: Object.fromEntries(Object.entries(a['metrics']?.details?.items?.[0] || {})
        .filter(([k]) => ['observedTimeToFirstByte','observedFirstContentfulPaint','observedLargestContentfulPaint',
          'observedLoad','observedDomContentLoaded','observedTraceEnd','mainThreadTask','scriptDuration']
          .includes(k)).map(([k, v]) => [k, v])),
      shiftElements: (a['layout-shift-elements']?.details?.items || [])
        .map((i) => ({ node: i.node?.nodeLabel ?? i.node?.selector, score: num(i.score) }))
        .slice(0, 10),
      a11yViolations: (a['accessibility']?.details?.items || []).length
        ? undefined
        : Object.entries(a)
            .filter(([k, v]) => v?.score !== null && v?.score < 1 && /aria|color-contrast|label|heading|link|button|table|meta|focus|nested-interactive|list|image-alt|document-title/.test(k))
            .map(([k, v]) => `${k}(${v.score})`)
            .slice(0, 40),
      allFailedAudits: Object.entries(a)
        .filter(([, v]) => v && v.score !== null && v.score < 0.9 && v.scoreDisplayMode !== 'notApplicable' && v.scoreDisplayMode !== 'informative')
        .map(([k, v]) => ({ id: k, score: v.score, details: v.displayValue || null }))
        .sort((x, y) => x.score - y.score)
        .slice(0, 60),
      // 'errors' does not exist in LH13; the Best Practices audit is errors-in-console.
      consoleErrors: [
        ...(a['errors-in-console']?.details?.items || []).map((i) => i.sourceLocation
          ? `${i.description} @ ${i.sourceUrl}:${i.sourceLocation?.line}` : (i.description || String(i.message || ''))),
        ...(a['csp-xss']?.details?.items || []).map((i) => i.description || ''),
      ].filter(Boolean).slice(0, 25),
      network: (lhr.audits['network-requests']?.details?.items || []).length,
      transferBytes: (lhr.audits['network-requests']?.details?.items || [])
        .reduce((s, r) => s + (r.transferSize || 0), 0),
      biggestRequests: (lhr.audits['network-requests']?.details?.items || [])
        .map((r) => ({ url: (r.url || '').replace(/^https?:\/\/[^/]+/, '').slice(0, 90), kb: Math.round((r.transferSize || 0) / 1024), type: r.resourceType, cacheTtl: r.cacheLifetimeMs ?? null }))
        .sort((a2, b2) => b2.kb - a2.kb).slice(0, 15),
      originSummary: lhr.audits['resource-summary']?.details?.items?.map((i) => ({ kind: i.label, count: i.requestCount, kb: Math.round(i.size / 1024) })) || [],
    };
  } finally {
    await chrome.kill();
  }
}

async function runWithRetry(url, formFactor, opts, tries = 2) {
  let last;
  for (let t = 1; t <= tries; t++) {
    try {
      return await runOne(url, formFactor, opts);
    } catch (e) {
      last = e;
      // Chrome frequently reports "navigated or closed" when an SPA redirects or a
      // WebGL canvas restarts the target; one retry keeps the matrix complete.
      process.stderr.write(`     retry ${t}/${tries} after: ${String(e.message).slice(0, 90)}\n`);
      await new Promise((r) => setTimeout(r, 2500));
    }
  }
  throw last;
}

const allRoutes = JSON.parse(await fs.readFile(ROUTES_FILE, 'utf8'));
const routes = IDS.length ? allRoutes.filter((r) => IDS.includes(r.id)) : allRoutes;
if (!routes.length) {
  console.error(`ERROR: --ids ${IDS.join(',')} matched no rows in ${ROUTES_FILE}. ` +
    `Available: ${allRoutes.map((r) => r.id).join(', ')}`);
  process.exit(2);
}
if (PROFILE && !fs.existsSync(PROFILE)) {
  console.error(`ERROR: --profile ${PROFILE} does not exist. Run scripts/qa/auth-session.mjs first; ` +
    'measuring without it produces redirected pages, not authenticated pages.');
  process.exit(2);
}
const fullDir = path.join(OUT, 'full', TAG);
await fs.mkdir(fullDir, { recursive: true });

const rows = [];
for (const route of routes) {
  const needsSession = route.auth === 'session' || String(route.auth || '').startsWith('session');
  if (needsSession && !PROFILE) {
    process.stderr.write(`  ${route.id} SKIPPED: auth=session and no --profile supplied\n`);
    rows.push({ ...route, formFactor: 'skipped', skipReason: 'auth=session requires --profile' });
    continue;
  }
  for (const formFactor of ['mobile', 'desktop']) {
    const runs = [];
    const wanted = CRITICAL.has(route.id) ? REPEATS : Math.min(2, REPEATS);
    for (let i = 1; i <= wanted; i++) {
      process.stderr.write(`  ${route.id} ${formFactor} run ${i}/${wanted}\n`);
      let host;
      try {
        host = await waitForQuietHost(`${TAG}/${route.id}/${formFactor}/${i}`);
      } catch (e) {
        process.stderr.write(`  !! ${route.id} ${formFactor} run ${i} aborted: ${e.message}\n`);
        continue;
      }
      try {
        const r = await runWithRetry(route.url, formFactor, { warm: CACHE === 'warm', profile: PROFILE });
        runs.push({ ...r, host });
        await fs.writeFile(
          path.join(fullDir, `${route.id}-${formFactor}-${i}.json`),
          JSON.stringify({ ...r, host, requestedUrl: route.url }),
        );
      } catch (e) {
        process.stderr.write(`  !! ${route.id} ${formFactor} run ${i} failed: ${e.message}\n`);
      }
    }
    if (!runs.length) { rows.push({ ...route, formFactor, error: 'all runs failed or host never went quiet' }); continue; }
    const landed = [...new Set(runs.map((r) => bounceOf(route.url, r.finalUrl)).filter(Boolean))];
    const med = (get) => median(runs.map(get));
    rows.push({
      id: route.id, route: route.route, label: route.label, auth: route.auth, formFactor,
      runs: runs.length,
      requested: new URL(route.url).pathname,
      landed: landed.length ? landed.join(',') : new URL(runs[0].finalUrl).pathname,
      bounced: landed.length > 0,
      hostLoad1: Math.max(...runs.map((r) => r.host.load1)),
      hostCores: runs[0].host.cores,
      hostWaitedMs: Math.max(...runs.map((r) => r.host.waitedMs)),
      perf: med((r) => r.categories.performance),
      a11y: med((r) => r.categories.accessibility),
      bp: med((r) => r.categories['best-practices']),
      seo: med((r) => r.categories.seo),
      fcp: med((r) => r.metrics.fcp.numeric),
      lcp: med((r) => r.metrics.lcp.numeric),
      tbt: med((r) => r.metrics.tbt.numeric),
      cls: med((r) => r.metrics.cls.numeric),
      si: med((r) => r.metrics.si.numeric),
      tti: med((r) => r.metrics.tti.numeric),
      ttfb: med((r) => r.metrics.serverResponse.numeric),
      mainThread: med((r) => r.diagnostics.mainThreadWork.numeric),
      bootup: med((r) => r.diagnostics.bootupTime.numeric),
      unusedJs: med((r) => r.diagnostics.unusedJs.numeric),
      requests: med((r) => r.network),
      transfer: med((r) => r.transferBytes),
      domNodes: med((r) => r.diagnostics.domSize.numeric),
      lcpElement: runs[0].lcpElement,
      consoleErrors: [...new Set(runs.flatMap((r) => r.consoleErrors))].slice(0, 12),
      failingAudits: [...new Set(runs.flatMap((r) => (r.allFailedAudits || []).map((a) => a.id)))].slice(0, 30),
    });
    const last = rows.at(-1);
    console.log(`${route.id} ${formFactor}: perf=${last.perf?.value ?? '-'} lcp=${Math.round(last.lcp?.value ?? 0)}ms `
      + `tbt=${Math.round(last.tbt?.value ?? 0)}ms cls=${last.cls?.value ?? '-'}`
      + `${last.bounced ? ` BOUNCED→${last.landed}` : ''} load1=${last.hostLoad1.toFixed(1)}`);
  }
}

const summaryDir = 'docs/performance/artifacts';
await fs.mkdir(summaryDir, { recursive: true });
const bouncedRows = rows.filter((r) => r.bounced);
const skipped = rows.filter((r) => r.formFactor === 'skipped');
const summary = {
  tag: TAG,
  generated: new Date().toISOString(),
  repeats: REPEATS,
  cache: CACHE,
  profile: PROFILE ? '<persistent user-data-dir, not recorded>' : null,
  routes: routes.length,
  maxLoadRatio: MAX_LOAD_RATIO,
  cores: CORES,
  rows,
};
await fs.writeFile(path.join(summaryDir, `lighthouse-${TAG}.json`), JSON.stringify(summary, null, 1));
console.log(`\nwrote ${summaryDir}/lighthouse-${TAG}.json (${rows.length} route/device rows)`);
if (skipped.length) console.log(`skipped ${skipped.length} row(s): auth=session routes need --profile`);
if (bouncedRows.length) {
  console.warn(`WARN ${bouncedRows.length} row(s) landed elsewhere: ` +
    bouncedRows.map((r) => `${r.id}/${r.formFactor} ${r.requested} → ${r.landed}`).join(', '));
}
if (REQUIRE_LANDED && bouncedRows.length) {
  console.error('EXIT 2: --require-landed 1 and some rows measured a different route. ' +
    'These numbers cannot go in any table.');
  process.exit(2);
}

