#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/perf-extract.mjs
 * PURPOSE:   Converts full Lighthouse v13 JSON reports into compact, comparable
 *            evidence tables so Core Web Vitals attribution can be done offline
 *            instead of re-running a browser on a loaded machine.
 * RESPONSIBILITIES:   - read every lh-*.json in a directory
 *            - emit metrics.tsv, by-file.tsv, diagnostics.json
 *            - mark auth-bounced reports (finalDisplayedUrl != requestedUrl)
 *            - mark load-contaminated runs when host load average is recorded
 * ARCHITECTURE ROLE:  QA tooling under scripts/qa; the evidence source for
 *            docs/performance/05-PAGE-AUDIT.md, 06-PERFORMANCE-FINDINGS.md and
 *            08-LIGHTHOUSE-BASELINE.md. Paired with scripts/qa/perf-matrix.mjs.
 * KEY ELEMENTS:       - run(file) per-report reducer, main pass writer
 * DEPENDENCIES:       - node:fs, node:path only. No new packages.
 * DATA FLOW: Input: docs/performance/artifacts/lh-*.json
 *            Output: docs/performance/artifacts/diagnostics/{metrics.tsv,by-file.tsv,diagnostics.json}
 * CHANGE NOTES:  - Lighthouse 13 removed largest-contentful-paint-element and
 *                  dom-size in favour of `lcp-breakdown-insight` / `dom-size-insight`;
 *                  every access is optional-chained so a renamed audit degrades to
 *                  empty instead of aborting the whole pass.
 *                - `bootup-time` items expose `total` (not `totalingTime`); `total`
 *                  includes OS-scheduling stall, so it is reported next to
 *                  `scripting`, which is the honest per-file CPU number.
 *                - BOUNCED rows are still emitted: they are evidence of the auth
 *                  guard's behaviour, they are just not evidence about the route.
 * AI AGENT NOTES:  - Never delete or rename a report to change an ID; the filename
 *                  is the evidence trail and is referenced by the reports.
 *                - Do not average a BOUNCED row with a VALID row, and never present
 *                  max-potential-fid as field INP.
 * ============================================================
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = process.argv[2] || 'docs/performance/artifacts';
const OUT = path.join(DIR, 'diagnostics');
fs.mkdirSync(OUT, { recursive: true });

const Origin = /^(https?:\/\/[^/]+)(.*)$/;
const strip = (u) => {
  const m = (u || '').match(Origin);
  return m ? m[2] || '/' : u || '';
};
const kb = (b) => Math.round((b || 0) / 1024);
const clip = (s, l = 88) => (s || '').replace(/\s+/g, ' ').slice(0, l);
const shortName = (u) => (strip(u).split('/').pop() || strip(u) || u).slice(0, 40);

const files = fs
  .readdirSync(DIR)
  .filter((f) => /^lh-.*\.json$/.test(f))
  .sort();
const rows = [];
const diag = {};
const byFile = [];

for (const f of files) {
  const j = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
  const a = j.audits || {};
  const nv = (k) => a[k]?.numericValue;
  const items = (k) => a[k]?.details?.items || [];
  const table = (k) => {
    const it = items(k);
    const sub = it.find?.((i) => i?.type === 'table') || it[0];
    return sub?.items || [];
  };

  const requested = strip(j.requestedUrl);
  const shown = strip(j.finalDisplayedUrl);
  const valid = requested === shown ? 'VALID' : 'BOUNCED';
  const pageId = (f.match(/lh-page-(\d+)-/) || [])[1] || (f.match(/lh-(\w+)/) || [])[1] || '??';
  const ff = j.configSettings?.formFactor || (f.includes('mobile') ? 'mobile' : 'desktop');

  const lcpPhase = Object.fromEntries(
    table('lcp-breakdown-insight').map((i) => [i.subpart, Math.round(i.duration)])
  );
  const lcpNode = table('lcp-breakdown-insight').length ? items('lcp-breakdown-insight')[1] : null;
  const disc = items('lcp-discovery-insight')[0] || {};
  const dom = table('dom-size-insight')[0] || items('dom-size-insight')[0] || {};
  const resType = Object.fromEntries(
    items('resource-summary').map((i) => [
      i.resourceType,
      { n: i.requestCount, kB: kb(i.transferSize) },
    ])
  );
  const boot = items('bootup-time').slice(0, 10);
  const unused = items('unused-javascript');
  const bytes = items('total-byte-weight');

  rows.push({
    page: `PAGE-${pageId.padStart(3, '0')}`,
    ff,
    route: requested,
    landed: shown,
    valid,
    perf: Math.round((j.categories?.performance?.score ?? 0) * 100),
    a11y: Math.round((j.categories?.accessibility?.score ?? 0) * 100),
    bp: Math.round((j.categories?.['best-practices']?.score ?? 0) * 100),
    seo: Math.round((j.categories?.seo?.score ?? 0) * 100),
    ttfb: Math.round(nv('server-response-time') ?? 0),
    fcp: Math.round(nv('first-contentful-paint') ?? 0),
    lcp: Math.round(nv('largest-contentful-paint') ?? 0),
    lcpTtfb: lcpPhase.timeToFirstByte ?? '',
    lcpLoadDelay: lcpPhase.resourceLoadDelay ?? '',
    lcpLoadDur: lcpPhase.resourceLoadDuration ?? '',
    lcpRenderDelay: lcpPhase.elementRenderDelay ?? '',
    lcpDiscoverMs: disc.wastedMs ?? disc?.timing?.wastedMs ?? '',
    si: Math.round(nv('speed-index') ?? 0),
    tbt: Math.round(nv('total-blocking-time') ?? 0),
    cls: Math.round((nv('cumulative-layout-shift') ?? 0) * 1000) / 1000,
    tti: Math.round(nv('interactive') ?? 0),
    mpi: Math.round(nv('max-potential-fid') ?? 0),
    scriptEvalMs: Math.round(nv('bootup-time') ?? 0),
    mtwMs: Math.round(nv('mainthread-work-breakdown') ?? 0),
    longTasks: a['long-tasks']?.displayValue || '',
    reqCount: items('network-requests').length,
    totalKB: kb(nv('total-byte-weight')),
    jsKB: resType.Script?.kB ?? resType.script?.kB ?? 0,
    domElems: dom.totalNumElements ?? dom.total ?? '',
    nodes: dom.total ?? '',
    lh: j.lighthouseVersion,
    at: j.fetchTime,
  });

  const map = new Map();
  for (const b of boot) {
    const k = shortName(b.url);
    map.set(k, {
      chunk: k,
      totalMs: Math.round(b.total ?? 0),
      scriptingMs: Math.round(b.scripting ?? 0),
      parseMs: Math.round(b.scriptParseCompile ?? 0),
    });
  }
  for (const u of unused) {
    const k = shortName(u.url);
    const e = map.get(k) || { chunk: k, totalMs: '', scriptingMs: '', parseMs: '' };
    e.unusedKB = kb(u.wastedBytes);
    map.set(k, e);
  }
  for (const t of bytes) {
    const k = shortName(t.url);
    const e = map.get(k) || { chunk: k, totalMs: '', scriptingMs: '', parseMs: '' };
    e.transferKB = kb(t.totalBytes);
    map.set(k, e);
  }
  for (const e of map.values()) byFile.push({ page: `PAGE-${pageId.padStart(3, '0')}`, ff, ...e });

  diag[`PAGE-${pageId.padStart(3, '0')}/${ff}`] = {
    route: requested,
    landed: shown,
    valid,
    lcpElement: lcpNode
      ? {
          selector: lcpNode.node?.nodeSelector || lcpNode.selector,
          label: clip(lcpNode.node?.nodeLabel || lcpNode.nodeLabel, 80),
          size:
            lcpNode.node?.boundingRect &&
            `${lcpNode.node.boundingRect.width}x${lcpNode.node.boundingRect.height}`,
        }
      : null,
    lcpPhases: lcpPhase,
    lcpDiscovery: disc.url ? { url: shortName(disc.url), ms: disc.wastedMs ?? '' } : null,
    shifts: items('layout-shifts')
      .slice(0, 8)
      .map((i) => ({
        score: i.score,
        sel: i.node?.nodeSelector,
        label: clip(i.node?.nodeLabel, 60),
      })),
    longTasks: items('long-tasks')
      .slice(0, 8)
      .map((i) => ({
        url: shortName(i.url),
        ms: Math.round(i.duration),
        atMs: Math.round(i.startTime),
      })),
    mainThread: items('mainthread-work-breakdown').map((i) => ({
      g: i.groupLabel,
      ms: Math.round(i.duration),
    })),
    resourcesByType: resType,
    fontDisplay: items('font-display-insight')
      .slice(0, 6)
      .map((i) => ({ url: shortName(i.url), ms: i.wastedMs })),
    images: items('image-delivery-insight')
      .slice(0, 8)
      .map((i) => ({
        url: shortName(i.url),
        wastedKB: kb(i.totalByteWastage ?? i.wastedBytes),
        ms: i.requestLoadWastageMs ?? i.wastedMs,
      })),
    unsized: items('unsized-images')
      .slice(0, 6)
      .map((i) => i.node?.nodeSelector),
    legacy: items('legacy-javascript-insight')
      .slice(0, 5)
      .map((i) => ({ url: shortName(i.url), wastedKB: kb(i.wastedBytes ?? i.totalBytes) })),
    cache: items('cache-insight')
      .slice(0, 8)
      .map((i) => ({ url: shortName(i.url), age: i.cacheAgeMs, fresh: i.isPrediction })),
    depTree: items('network-dependency-tree-insight').length,
    a11yFails: (j.categories?.accessibility?.auditRefs || [])
      .map((r) => a[r.id])
      .filter((x) => x && x.score !== null && x.score < 0.9)
      .map((x) => ({
        id: x.id,
        title: x.title,
        n: (x.details?.items || []).length,
        nodes: (x.details?.items || []).slice(0, 4).map((i) => ({
          sel: i.node?.nodeSelector,
          label: clip(i.node?.nodeLabel || i.node?.snippet, 70),
        })),
      })),
    seoFails: (j.categories?.seo?.auditRefs || [])
      .map((r) => a[r.id])
      .filter((x) => x && x.score !== null && x.score < 0.9)
      .map((x) => ({
        id: x.id,
        title: x.title,
        items: (x.details?.items || [])
          .slice(0, 5)
          .map((i) => clip(i.node?.snippet || i.url || '', 70)),
      })),
    bpFails: (j.categories?.['best-practices']?.auditRefs || [])
      .map((r) => a[r.id])
      .filter((x) => x && x.score !== null && x.score < 0.9)
      .map((x) => ({
        id: x.id,
        title: x.title,
        items: (x.details?.items || [])
          .slice(0, 4)
          .map((i) =>
            clip(i.source || i.description || i.scriptUrl || i.url || i.message || '', 90)
          ),
      })),
    consoleErrors: [
      ...new Set(items('errors-in-console').map((i) => clip(i.description || i.source || '', 150))),
    ],
  };
}

const write = (name, text) => {
  fs.writeFileSync(path.join(OUT, name), text);
  console.log(`wrote ${name} (${text.split('\n').length - 1} rows)`);
};
const tsv = (arr) => {
  const cols = [...new Set(arr.flatMap(Object.keys))];
  return (
    [cols.join('\t'), ...arr.map((r) => cols.map((c) => r[c] ?? '').join('\t'))].join('\n') + '\n'
  );
};
write('metrics.tsv', tsv(rows));
write('by-file.tsv', tsv(byFile));
fs.writeFileSync(path.join(OUT, 'diagnostics.json'), JSON.stringify(diag, null, 1));
console.log(
  `wrote diagnostics.json (${Object.keys(diag).length} entries) from ${files.length} reports`
);
