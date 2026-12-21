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
 *            --form-factor <both|mobile|desktop> (default both)
 *            Output: <out>/summary-<tag>.json, <out>/full/<tag>/<slug>-<ff>-<i>.json,
 *                    stdout table.
 * CHANGE NOTES:
 *   - output-mode json only; the compact summary is what gets committed, the raw
 *     reports stay under .ai-memory/evidence/ because a full LH JSON is ~1 MB each.
 *   - PRESET (2026-11-02): desktop rows run under Lighthouse's `desktopConfig`
 *     (desktopDense4G, 1x CPU, desktop UA). Before this the script passed only
 *     `formFactor: 'desktop'` with no config, so Lighthouse kept its DEFAULT
 *     mobileSlow4G preset (4x CPU + Android UA) for desktop rows: the subject was
 *     mislabelled, not merely noisy. Throttling is never overridden per run.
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
 *   - OPT-004 (2026-10-08, later the same day, after the first completed 16-row matrix):
 *     (a) `reliability` per row — the 25 % stability test now runs PER METRIC (spread relative to the
 *     median), because rejecting whole rows discarded a 1 %-spread 53-second TBT median merely for sharing
 *     a row with a 644 %-spread FCP. A median of 0 is `na`, never `stable`. (b) `expectLanding: false` on a
 *     route exempts it from `--require-landed`; the deliberate unmatched-route probe bounces to `/` BY
 *     DESIGN (that is the soft-404 finding) and could never satisfy the guard, so a complete matrix exited 2.
 *     (c) `requestsByHost` is now carried into the summary row (from the run whose request count is closest
 *     to the median) instead of surviving only in the per-run files. (d) `shiftElements` reads Lighthouse
 *     13.x's `layout-shifts` audit — the old `layout-shift-elements` id returns nothing, which is why a row
 *     with CLS 0.096 reported an empty shift list.
 *     matrix. The awaited chain has always had a try/catch and a 2-try retry, but the
 *     `checkForQuiet` poll rejects a promise NOBODY awaits, so it reached Node's
 *     default handler and terminated the process mid-run (see 08 §7). Three guards now:
 *     a process-level `unhandledRejection` recorder, a wall-clock `--run-timeout-ms`
 *     cap per run (a rejected-but-never-awaited chain can otherwise hang forever), and
 *     `failedRuns` + `wantedRuns` on every row so a median built from fewer runs than
 *     asked for is visible instead of implied.
 * AI AGENT NOTES:
 *   - Read `measurement` in every per-run artifact before comparing numbers. A
 *     "desktop" row with cpuSlowdownMultiplier 4, or a gpuRenderer containing
 *     SwiftShader, measures a different machine than the plan's hardware-GPU row.
 *   - The --routes file decides WHICH SUBJECT you are measuring, and the default
 *     (routes.json) is the LOCAL preview on 127.0.0.1:4173. The published baseline in
 *     docs/performance/08 §2 is the DEPLOYED host, whose matrix is routes-deployed.json.
 *     Passing no --routes therefore re-baselines the wrong subject (this happened; see
 *     08 §7.2). Before any run, echo the origin of the file you are using and match it to
 *     the table you intend to compare against.
 *   - Never edit the route list mid-campaign: baseline and after must be the same
 *     matrix, or the comparison is invalid. Add a new tag instead.
 *   - The `unhandledRejection` handler records, it does not hide: every capture is
 *     written to the summary and counted in the `errored` rows. Do not extend it to
 *     swallow errors silently.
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

const lighthouseModule = await import('lighthouse');
const lighthouse = lighthouseModule.default;
// desktopConfig carries desktopDense4G throttling + the desktop user agent. Passing
// only `formFactor: 'desktop'` leaves the default mobileSlow4G preset in force.
const desktopConfig = lighthouseModule.desktopConfig;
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
const IDS = arg('ids', '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
// Acceptance is stated per form factor (mobile never mounts the map), so a desktop-only
// median should not require five throwaway mobile runs.
const FORM_FACTOR = arg('form-factor', 'both');
const FORM_FACTORS =
  FORM_FACTOR === 'both'
    ? ['mobile', 'desktop']
    : FORM_FACTOR.split(',')
        .map((s) => s.trim())
        .filter((f) => f === 'mobile' || f === 'desktop');
if (!FORM_FACTORS.length) {
  console.error('ERROR: --form-factor must be mobile, desktop, or both.');
  process.exit(2);
}
const REQUIRE_LANDED = Number(arg('require-landed', 0)) === 1;
const PROFILE = arg('profile', '');
const MAX_LOAD_RATIO = Number(arg('max-load-ratio', 0.5));
const QUIET_TIMEOUT_MS = Number(arg('quiet-timeout-ms', 300000));
// OPT-004: generous on purpose — 25s is the navigation budget, not the whole audit.
const RUN_TIMEOUT_MS = Number(arg('run-timeout-ms', 180000));
const CRITICAL = new Set(
  JSON.parse(await fs.readFile(arg('critical', 'docs/performance/artifacts/critical.json'), 'utf8'))
);

const num = (x) => (typeof x === 'number' ? x : Number.NaN);

/**
 * OPT-004. Lighthouse rejects some internal promises (the `checkForQuiet` poll among
 * them) without those promises being part of the awaited chain, so a per-run try/catch
 * never sees them and Node's default handler terminates the whole matrix mid-run.
 * Record each one and keep going: the run it belonged to is already accounted for by
 * the wall-clock timeout below, so nothing is silently lost — every capture lands in
 * the summary and is counted on stderr at the end.
 */
const detachedErrors = [];
process.on('unhandledRejection', (reason) => {
  const e = reason instanceof Error ? reason : new Error(String(reason));
  const record = {
    at: new Date().toISOString(),
    message: e.message,
    protocolMethod: e.protocolMethod ?? null,
    stack: (e.stack || '').split('\n').slice(0, 6).join('\n'),
  };
  detachedErrors.push(record);
  process.stderr.write(
    `  ~ unhandled rejection recorded (${detachedErrors.length}): ${record.message.slice(0, 100)}\n`
  );
});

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
  try {
    return readFileSync('/proc/cpuinfo', 'utf8')
      .split('\n')
      .filter((l) => /^processor\s*:/.test(l)).length;
  } catch {
    return 1;
  }
}
const CORES = coreCount();

async function waitForQuietHost(tag) {
  const max = CORES * MAX_LOAD_RATIO;
  const start = Date.now();
  for (;;) {
    const l = load1();
    if (l <= max) return { load1: l, cores: CORES, waitedMs: Date.now() - start };
    if (Date.now() - start > QUIET_TIMEOUT_MS) {
      throw new Error(
        `HOST BUSY: load1 ${l.toFixed(2)} > ${max.toFixed(2)} (${CORES} cores x ${MAX_LOAD_RATIO}) ` +
          `after ${QUIET_TIMEOUT_MS}ms — tag ${tag}. Aborted: a contended run is not comparable with a quiet one.`
      );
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

/**
 * OPT-004 amendment (2026-10-08): the 25 % stability test is a property of a METRIC, not of a row.
 * Rejecting whole rows discarded stable 1 %-spread TBT medians because an unstable FCP shared the row.
 * Spread is relative to the median; a metric whose median is 0 is reported `na`, never `stable`,
 * because "0 ± 0" is an absence of the thing measured, not a reliable measurement of it.
 */
function reliabilityOf(row) {
  const keys = [
    'perf',
    'fcp',
    'lcp',
    'tbt',
    'cls',
    'si',
    'tti',
    'ttfb',
    'mainThread',
    'bootup',
    'unusedJs',
    'requests',
    'transfer',
    'domNodes',
  ];
  const out = {};
  for (const k of keys) {
    const m = row[k];
    if (!m || !Number.isFinite(m.value)) {
      out[k] = { verdict: 'na', spreadPct: null };
      continue;
    }
    if (m.value === 0) {
      out[k] = { verdict: 'na', spreadPct: null };
      continue;
    }
    const pct = (m.max - m.min) / Math.abs(m.value);
    out[k] = {
      verdict: pct <= 0.25 ? 'stable' : 'rejected',
      spreadPct: Math.round(pct * 1000) / 10,
    };
  }
  return out;
}

/**
 * Count requests per host. `resource-summary` (saved as originSummary) buckets by ENTITY KIND, so it can
 * say "743 third-party requests" but cannot say how many came from one host — the split OPT-023/OPT-024
 * need to claim a request-count benefit at all (docs/performance/08 §7.3).
 */
function requestsByHost(items, pageUrl) {
  let pageHost = null;
  try {
    pageHost = new URL(pageUrl).host;
  } catch {
    pageHost = null;
  }
  const byHost = new Map();
  for (const r of items || []) {
    let host = null;
    try {
      host = new URL(r.url).host || null;
    } catch {
      host = null;
    }
    const key = host || '(non-host)';
    const row = byHost.get(key) || {
      host: key,
      count: 0,
      kb: 0,
      firstParty: pageHost !== null && host === pageHost,
    };
    row.count += 1;
    row.kb += (r.transferSize || 0) / 1024;
    byHost.set(key, row);
  }
  return [...byHost.values()]
    .map((row) => ({ ...row, kb: Math.round(row.kb) }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 15);
}

// Which renderer actually drew the page? A SwiftShader string means the run is a
// software-raster measurement regardless of what the flags asked for, and /app/map's
// TBT is then dominated by WebGL frames rather than application script.
async function readGpuRenderer(port) {
  const WS = globalThis.WebSocket;
  if (!WS) return null;
  try {
    const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
    const page = targets.find((t) => t.type === 'page');
    if (!page?.webSocketDebuggerUrl) return null;
    const ws = new WS(page.webSocketDebuggerUrl);
    await new Promise((res, rej) => {
      ws.onopen = res;
      ws.onerror = rej;
    });
    const expression =
      "(()=>{const c=document.createElement('canvas');" +
      "const gl=c.getContext('webgl2')||c.getContext('webgl');if(!gl)return null;" +
      "const e=gl.getExtension('WEBGL_debug_renderer_info');" +
      'return e?gl.getParameter(e.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER);})()';
    const value = await new Promise((res) => {
      const timer = setTimeout(() => res(null), 5000);
      ws.onmessage = (ev) => {
        try {
          const m = JSON.parse(ev.data);
          if (m.id === 1) {
            clearTimeout(timer);
            res(m.result?.result?.value ?? null);
          }
        } catch {
          /* non-JSON frame */
        }
      };
      ws.send(
        JSON.stringify({
          id: 1,
          method: 'Runtime.evaluate',
          params: { expression, returnByValue: true },
        })
      );
    });
    ws.close();
    return value;
  } catch {
    return null;
  }
}

async function runOne(url, formFactor, { warm = false, profile = '' } = {}, handles = []) {
  // --enable-gpu, not --disable-gpu: headless Chrome falls back to SwiftShader unless
  // the GPU is requested, which makes WebGL frame time the dominant desktop TBT cost.
  const chromeFlags = ['--headless=new', '--no-sandbox', '--enable-gpu', '--disable-dev-shm-usage'];
  // OPT-003: a persistent profile is the only way to carry a Firebase Auth session
  // (IndexedDB) into the Lighthouse navigation; cookies alone are not the session.
  if (profile) chromeFlags.push(`--user-data-dir=${path.resolve(profile)}`);
  const chrome = await chromeLauncher.launch({ chromeFlags });
  // OPT-004: publish the handle so the timeout path can kill Chrome even though this
  // function's own `finally` will not run until the abandoned await settles.
  handles.push(chrome);
  try {
    if (warm) {
      // Prime the HTTP cache with a real load, then audit without resetting storage so
      // the second measurement reflects a returning visitor. Distinct tag: never mix
      // warm rows into a cold median.
      const WS = globalThis.WebSocket;
      if (!WS) process.stderr.write('     warm mode needs a global WebSocket; running cold\n');
      else
        await fetch(`http://127.0.0.1:${chrome.port}/json/list`)
          .then((r) => r.json())
          .then(async ([page]) => {
            if (!page?.webSocketDebuggerUrl) return;
            const ws = new WS(page.webSocketDebuggerUrl);
            await new Promise((res) => {
              ws.onopen = res;
              ws.onerror = res;
            });
            ws.send(JSON.stringify({ id: 1, method: 'Page.enable' }));
            ws.send(JSON.stringify({ id: 2, method: 'Page.navigate', params: { url } }));
            await new Promise((res) => setTimeout(res, 9000));
            ws.close();
          })
          .catch(() => {});
    }
    const result = await lighthouse(
      url,
      {
        port: chrome.port,
        output: 'json',
        onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'],
        formFactor,
        screenEmulation:
          formFactor === 'mobile'
            ? { width: 412, height: 915, deviceScaleFactor: 1.75, mobile: true, scale: 1 }
            : { width: 1350, height: 900, deviceScaleFactor: 1, mobile: false, scale: 1 },
        throttlingMethod: 'simulate',
        disableStorageReset: warm || Boolean(profile),
      },
      formFactor === 'desktop' ? desktopConfig : undefined
    );
    const lhr = result.lhr;
    const a = lhr.audits;
    const pick = (id) => ({
      score: a[id]?.score,
      numeric: num(a[id]?.numericValue),
      display: a[id]?.displayValue,
    });
    // CPU ownership: which script URLs actually burn main-thread time (Phase 5 TBT ask).
    const byUrl = (id) =>
      (a[id]?.details?.items || [])
        .map((i) => ({
          url: i.url ?? i.group ?? i.entity,
          ms: num(i.total ?? i.numericValue ?? 0),
        }))
        .filter((i) => Number.isFinite(i.ms))
        .sort((x, y) => y.ms - x.ms)
        .slice(0, 14);
    return {
      finalUrl: lhr.finalDisplayedUrl,
      fetcherTime: lhr.fetchTime,
      // Provenance of the measurement (not of the page): a row whose throttling or
      // renderer is wrong is void even when every metric in it looks plausible.
      measurement: {
        formFactor: lhr.configSettings.formFactor,
        throttling: lhr.configSettings.throttling,
        emulatedUserAgent: lhr.configSettings.emulatedUserAgent,
        gpuRenderer: await readGpuRenderer(chrome.port),
        chromeFlags: chromeFlags.filter((f) => !f.startsWith('--user-data-dir')),
      },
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
      unusedJsByFile: a['unused-javascript']?.details?.overallSavingsBytes
        ? [{ bytes: a['unused-javascript'].details.overallSavingsBytes }]
        : [],
      longTasksTop: (a['long-tasks']?.details?.items || [])
        .map((i) => ({ url: i.url, ms: num(i.duration), selector: i.eventHandler }))
        .sort((x, y) => y.ms - x.ms)
        .slice(0, 10),
      thirdParty: (a['third-party-summary']?.details?.items || [])
        .map((i) => ({ entity: i.entity, ms: num(i.blockingTime), bytes: num(i.transferSize) }))
        .sort((x, y) => y.ms - x.ms)
        .slice(0, 10),
      lcpElement:
        a['lcp-network-request']?.details?.items?.[0]?.url ??
        a['largest-contentful-paint-element']?.details?.items?.[1]?.items?.[0]?.node?.nodeLabel ??
        a['largest-contentful-paint-element']?.details?.items?.[0]?.node?.nodeLabel ??
        a['largest-contentful-paint-element']?.displayValue ??
        null,
      lcpPhases: a['lcp-lazy-loaded']?.details?.items?.[0] ?? null,
      timings: Object.fromEntries(
        Object.entries(a['metrics']?.details?.items?.[0] || {})
          .filter(([k]) =>
            [
              'observedTimeToFirstByte',
              'observedFirstContentfulPaint',
              'observedLargestContentfulPaint',
              'observedLoad',
              'observedDomContentLoaded',
              'observedTraceEnd',
              'mainThreadTask',
              'scriptDuration',
            ].includes(k)
          )
          .map(([k, v]) => [k, v])
      ),
      // Lighthouse 13.x renamed this audit to `layout-shifts`; the old id returns nothing, which
      // is why PAGE-007 reported an empty shift list despite CLS 0.096 (docs/performance/08 §7.4).
      shiftElements: (
        a['layout-shifts']?.details?.items ??
        a['layout-shift-elements']?.details?.items ??
        []
      )
        .map((i) => ({
          node: i.node?.nodeLabel ?? i.node?.selector ?? i.selector,
          score: num(i.score ?? i.value),
        }))
        .filter((i) => i.node != null)
        .slice(0, 10),
      a11yViolations: (a['accessibility']?.details?.items || []).length
        ? undefined
        : Object.entries(a)
            .filter(
              ([k, v]) =>
                v?.score !== null &&
                v?.score < 1 &&
                /aria|color-contrast|label|heading|link|button|table|meta|focus|nested-interactive|list|image-alt|document-title/.test(
                  k
                )
            )
            .map(([k, v]) => `${k}(${v.score})`)
            .slice(0, 40),
      allFailedAudits: Object.entries(a)
        .filter(
          ([, v]) =>
            v &&
            v.score !== null &&
            v.score < 0.9 &&
            v.scoreDisplayMode !== 'notApplicable' &&
            v.scoreDisplayMode !== 'informative'
        )
        .map(([k, v]) => ({ id: k, score: v.score, details: v.displayValue || null }))
        .sort((x, y) => x.score - y.score)
        .slice(0, 60),
      // 'errors' does not exist in LH13; the Best Practices audit is errors-in-console.
      consoleErrors: [
        ...(a['errors-in-console']?.details?.items || []).map((i) =>
          i.sourceLocation
            ? `${i.description} @ ${i.sourceUrl}:${i.sourceLocation?.line}`
            : i.description || String(i.message || '')
        ),
        ...(a['csp-xss']?.details?.items || []).map((i) => i.description || ''),
      ]
        .filter(Boolean)
        .slice(0, 25),
      network: (lhr.audits['network-requests']?.details?.items || []).length,
      transferBytes: (lhr.audits['network-requests']?.details?.items || []).reduce(
        (s, r) => s + (r.transferSize || 0),
        0
      ),
      biggestRequests: (lhr.audits['network-requests']?.details?.items || [])
        .map((r) => ({
          url: (r.url || '').replace(/^https?:\/\/[^/]+/, '').slice(0, 90),
          kb: Math.round((r.transferSize || 0) / 1024),
          type: r.resourceType,
          cacheTtl: r.cacheLifetimeMs ?? null,
        }))
        .sort((a2, b2) => b2.kb - a2.kb)
        .slice(0, 15),
      originSummary:
        lhr.audits['resource-summary']?.details?.items?.map((i) => ({
          kind: i.label,
          count: i.requestCount,
          kb: Math.round(i.size / 1024),
        })) || [],
      requestsByHost: requestsByHost(
        lhr.audits['network-requests']?.details?.items || [],
        lhr.finalDisplayedUrl
      ),
    };
  } finally {
    await chrome.kill();
  }
}

async function runWithRetry(url, formFactor, opts, tries = 2) {
  let last;
  for (let t = 1; t <= tries; t++) {
    const handles = [];
    let timer;
    try {
      // OPT-004: wall-clock cap. A run whose awaited chain never settles (Chrome gone,
      // poll promise rejected out-of-band) would otherwise hang the matrix forever.
      // Losing the race does not cancel the work, so `handles` is killed explicitly here.
      const guard = new Promise((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error(
                `RUN TIMEOUT after ${RUN_TIMEOUT_MS}ms — page never settled; recorded as errored, NOT as slow`
              )
            ),
          RUN_TIMEOUT_MS
        );
      });
      return await Promise.race([runOne(url, formFactor, opts, handles), guard]);
    } catch (e) {
      last = e;
      // Chrome frequently reports "navigated or closed" when an SPA redirects or a
      // WebGL canvas restarts the target; one retry keeps the matrix complete.
      process.stderr.write(`     retry ${t}/${tries} after: ${String(e.message).slice(0, 90)}\n`);
      await new Promise((r) => setTimeout(r, 2500));
    } finally {
      clearTimeout(timer);
      for (const c of handles) {
        await Promise.resolve(c.kill()).catch(() => {});
      }
    }
  }
  throw last;
}

const allRoutes = JSON.parse(await fs.readFile(ROUTES_FILE, 'utf8'));
const routes = IDS.length ? allRoutes.filter((r) => IDS.includes(r.id)) : allRoutes;
if (!routes.length) {
  console.error(
    `ERROR: --ids ${IDS.join(',')} matched no rows in ${ROUTES_FILE}. ` +
      `Available: ${allRoutes.map((r) => r.id).join(', ')}`
  );
  process.exit(2);
}
if (PROFILE && !fs.existsSync(PROFILE)) {
  console.error(
    `ERROR: --profile ${PROFILE} does not exist. Run scripts/qa/auth-session.mjs first; ` +
      'measuring without it produces redirected pages, not authenticated pages.'
  );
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
  for (const formFactor of FORM_FACTORS) {
    const runs = [];
    const failedRuns = [];
    const wanted = CRITICAL.has(route.id) ? REPEATS : Math.min(2, REPEATS);
    for (let i = 1; i <= wanted; i++) {
      process.stderr.write(`  ${route.id} ${formFactor} run ${i}/${wanted}\n`);
      let host;
      try {
        host = await waitForQuietHost(`${TAG}/${route.id}/${formFactor}/${i}`);
      } catch (e) {
        process.stderr.write(`  !! ${route.id} ${formFactor} run ${i} aborted: ${e.message}\n`);
        failedRuns.push({ run: i, stage: 'host-gate', message: e.message, host: null });
        continue;
      }
      try {
        const r = await runWithRetry(route.url, formFactor, {
          warm: CACHE === 'warm',
          profile: PROFILE,
        });
        runs.push({ ...r, host });
        await fs.writeFile(
          path.join(fullDir, `${route.id}-${formFactor}-${i}.json`),
          JSON.stringify({ ...r, host, requestedUrl: route.url })
        );
      } catch (e) {
        process.stderr.write(`  !! ${route.id} ${formFactor} run ${i} failed: ${e.message}\n`);
        failedRuns.push({ run: i, stage: 'lighthouse', message: e.message, host });
      }
    }
    if (!runs.length) {
      rows.push({
        ...route,
        formFactor,
        wantedRuns: wanted,
        runs: 0,
        failedRuns,
        error: 'all runs failed or host never went quiet',
      });
      continue;
    }
    const landed = [...new Set(runs.map((r) => bounceOf(route.url, r.finalUrl)).filter(Boolean))];
    const med = (get) => median(runs.map(get));
    rows.push({
      id: route.id,
      route: route.route,
      label: route.label,
      auth: route.auth,
      formFactor,
      runs: runs.length,
      wantedRuns: wanted,
      failedRuns,
      // A median from fewer runs than the row asked for is a different claim from one
      // built from the full set; say so in the data instead of in a footnote.
      short: runs.length < wanted,
      requested: new URL(route.url).pathname,
      landed: landed.length ? landed.join(',') : new URL(runs[0].finalUrl).pathname,
      bounced: landed.length > 0,
      // Same-throttle-and-renderer evidence at row level; the per-run files carry the full record.
      preset: runs[0].measurement
        ? {
            formFactor: runs[0].measurement.formFactor,
            cpuSlowdownMultiplier: runs[0].measurement.throttling?.cpuSlowdownMultiplier ?? null,
            gpuRenderer: runs[0].measurement.gpuRenderer ?? null,
          }
        : null,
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
      failingAudits: [
        ...new Set(runs.flatMap((r) => (r.allFailedAudits || []).map((a) => a.id))),
      ].slice(0, 30),
      // A deliberate non-landing probe (the unmatched-route row) can never satisfy --require-landed;
      // record the expectation in the row so the guard exempts it instead of failing the whole matrix.
      expectLanding: route.expectLanding !== false,
    });
    const last = rows.at(-1);
    last.reliability = reliabilityOf(last);
    // Carry the per-host split into the summary, from the run whose request count is closest to the
    // median. Without this the summary silently dropped the field and `02` §4's host census stayed open.
    const repRun = runs.reduce((a, b) =>
      Math.abs((a.network ?? 0) - (last.requests?.value ?? 0)) <=
      Math.abs((b.network ?? 0) - (last.requests?.value ?? 0))
        ? a
        : b
    );
    last.requestsByHost = repRun.requestsByHost ?? [];
    console.log(
      `${route.id} ${formFactor}: perf=${last.perf?.value ?? '-'} lcp=${Math.round(last.lcp?.value ?? 0)}ms ` +
        `tbt=${Math.round(last.tbt?.value ?? 0)}ms cls=${last.cls?.value ?? '-'}` +
        `${last.bounced ? ` BOUNCED→${last.landed}` : ''} load1=${last.hostLoad1.toFixed(1)}` +
        `${last.short ? ` [SHORT ${last.runs}/${last.wantedRuns}]` : ''}`
    );
  }
}

const summaryDir = 'docs/performance/artifacts';
await fs.mkdir(summaryDir, { recursive: true });
const bouncedRows = rows.filter((r) => r.bounced);
const skipped = rows.filter((r) => r.formFactor === 'skipped');
const errored = rows.filter((r) => r.runs === 0);
const shortRows = rows.filter((r) => r.short);
const summary = {
  tag: TAG,
  generated: new Date().toISOString(),
  repeats: REPEATS,
  cache: CACHE,
  runTimeoutMs: RUN_TIMEOUT_MS,
  profile: PROFILE ? '<persistent user-data-dir, not recorded>' : null,
  routes: routes.length,
  maxLoadRatio: MAX_LOAD_RATIO,
  cores: CORES,
  // OPT-004: rejections that never reached an await are part of the record, not noise.
  detachedErrors,
  rows,
};
await fs.writeFile(
  path.join(summaryDir, `lighthouse-${TAG}.json`),
  JSON.stringify(summary, null, 1)
);
console.log(`\nwrote ${summaryDir}/lighthouse-${TAG}.json (${rows.length} route/device rows)`);
if (skipped.length)
  console.log(`skipped ${skipped.length} row(s): auth=session routes need --profile`);
if (errored.length)
  console.warn(`ERRORED ${errored.length} row(s) have zero usable runs — never table these`);
if (shortRows.length) {
  console.warn(
    `SHORT ${shortRows.length} row(s) mediate fewer runs than wanted: ` +
      shortRows.map((r) => `${r.id}/${r.formFactor} ${r.runs}/${r.wantedRuns}`).join(', ')
  );
}
if (detachedErrors.length) {
  console.warn(
    `DETACHED ${detachedErrors.length} unhandled rejection(s) survived without aborting the matrix`
  );
}
if (bouncedRows.length) {
  console.warn(
    `WARN ${bouncedRows.length} row(s) landed elsewhere: ` +
      bouncedRows.map((r) => `${r.id}/${r.formFactor} ${r.requested} → ${r.landed}`).join(', ')
  );
}
if (REQUIRE_LANDED && bouncedRows.filter((r) => r.expectLanding !== false).length) {
  const offenders = bouncedRows.filter((r) => r.expectLanding !== false);
  console.error(
    `EXIT 2: --require-landed 1 and ${offenders.length} row(s) measured a different route ` +
      `(${offenders.map((r) => `${r.id}/${r.formFactor}`).join(', ')}). These numbers cannot go in any table.`
  );
  process.exit(2);
}
if (errored.length) process.exitCode = 3;
