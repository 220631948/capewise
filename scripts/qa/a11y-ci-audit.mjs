#!/usr/bin/env node
/**
 * ============================================================
 * FILE: scripts/qa/a11y-ci-audit.mjs
 * PURPOSE:
 *   Blocking multi-route Playwright + @axe-core/playwright accessibility audit
 *   harness for CI (`jobs.a11y-audit` in `.github/workflows/ci.yml`).
 *   Reuses `VIEWPORTS`, `WCAG_AA_TAGS`, `launchBrowser`, `analyzeAt`, and
 *   `unknownRules` from `scripts/qa/a11y-assert.mjs` to audit all 14 public
 *   and guest routes at both desktop (1350x900) and mobile (412x915) viewports
 *   against a single local Express server instance.
 *
 * RESPONSIBILITIES:
 *   - Audit all 14 public and guest routes from src/App.tsx (L285-L327).
 *   - Enforce WCAG 2.0, 2.1, and 2.2 Level A and AA axe tags covering
 *     SC 1.4.3 Contrast (Minimum), SC 2.1.1 Keyboard, and SC 4.1.2 Name, Role, Value.
 *   - Fail closed if the target server is unreachable, the axe rule registry
 *     is unreadable or missing required core rules, or a route fails render-sanity.
 *   - Write per-route machine-readable diagnostic JSON files plus summary.json
 *     for CI artifact upload.
 *   - Exit 0 when clean, 1 when any WCAG violation occurs, 2 on tooling/sanity error.
 *
 * ARCHITECTURE ROLE:
 *   CI blocking gate under scripts/qa/, built on scripts/qa/a11y-assert.mjs.
 *   Invoked by `.github/workflows/ci.yml` (`jobs.a11y-audit`) and `npm run a11y:ci`.
 *
 * KEY ELEMENTS:
 *   - PUBLIC_AND_GUEST_ROUTES: 14 routes matching src/App.tsx
 *   - REQUIRED_CORE_RULES: core WCAG rules verified against axe rule registry
 *   - main(): single-browser loop over routes × viewports with JSON output
 *
 * DEPENDENCIES:
 *   - scripts/qa/a11y-assert.mjs (@playwright/test, @axe-core/playwright)
 *   - node:fs, node:path
 *
 * DATA FLOW:
 *   Input:  --base-url (default http://127.0.0.1:3001)
 *           --out-dir  (default qa_artifacts/a11y-ci)
 *           --settle   (default 2000 ms)
 *           --only     (default desktop,mobile)
 *   Output: <out-dir>/a11y-<slug>.json per route + <out-dir>/summary.json,
 *           stdout per-route diagnostics, process exit code (0/1/2).
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Created to power the blocking `a11y-audit` CI job across all
 *     14 public and guest routes at desktop and mobile viewports.
 *
 * AI AGENT NOTES:
 *   - Automated axe checks catch only a subset of WCAG 2.2 criteria and must
 *     not be cited as full WCAG 2.2 conformance proof.
 *   - Authenticated tenant routes are intentionally excluded from this
 *     unauthenticated harness because they require Firebase Auth sessions.
 * ============================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  VIEWPORTS,
  WCAG_AA_TAGS,
  launchBrowser,
  analyzeAt,
  unknownRules,
} from './a11y-assert.mjs';

export const PUBLIC_AND_GUEST_ROUTES = [
  '/',
  '/sign-in',
  '/sign-up',
  '/register-tenant',
  '/sources',
  '/verify',
  '/rates',
  '/privacy',
  '/paia',
  '/terms',
  '/support',
  '/pilot',
  '/app/map',
  '/app/map3d',
];

const REQUIRED_CORE_RULES = [
  'color-contrast',
  'scrollable-region-focusable',
  'label',
  'button-name',
  'link-name',
];

export const REQUIRED_HEADING_RULES = [
  'page-has-heading-one',
  'heading-order',
];

const ALL_REQUIRED_RULES = [
  ...REQUIRED_CORE_RULES,
  ...REQUIRED_HEADING_RULES,
];

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function routeSlug(routePath) {
  return routePath.replace(/^\/|\/$/g, '').replace(/\W+/g, '-') || 'root';
}

async function main() {
  const baseUrl = arg('base-url', 'http://127.0.0.1:3001').replace(/\/$/, '');
  const outDir = arg('out-dir', 'qa_artifacts/a11y-ci');
  const settleMs = Number(arg('settle', '2000'));
  const viewports = arg('only', 'desktop,mobile').split(',').map((s) => s.trim()).filter(Boolean);
  const tags = arg('tags', WCAG_AA_TAGS.join(',')).split(',').map((s) => s.trim()).filter(Boolean);

  for (const vp of viewports) {
    if (!VIEWPORTS[vp]) {
      console.error(`ERROR: unknown --only viewport "${vp}" (expected desktop|mobile)`);
      process.exit(2);
    }
  }

  // Preflight: an unreachable server must abort fail-closed.
  try {
    const res = await fetch(`${baseUrl}/`, { method: 'GET' });
    if (!res.ok) {
      console.error(`ERROR: ${baseUrl}/ returned HTTP ${res.status}. Aborting fail-closed.`);
      process.exit(2);
    }
  } catch (err) {
    console.error(`ERROR: ${baseUrl}/ is not reachable (${err.message}). Start dist/server.cjs before running a11y-ci-audit.`);
    process.exit(2);
  }

  fs.mkdirSync(outDir, { recursive: true });
  const browser = await launchBrowser();

  let totalViolationNodes = 0;
  let totalViolationRules = 0;
  let toolingError = false;
  const routeSummaries = [];

  try {
    for (const route of PUBLIC_AND_GUEST_ROUTES) {
      const slug = routeSlug(route);
      const url = `${baseUrl}${route}`;
      const routeResult = {
        route,
        url,
        at: new Date().toISOString(),
        settleMs,
        tags,
        extraRules: REQUIRED_HEADING_RULES,
        viewports: {},
      };

      for (const vpName of viewports) {
        const r = await analyzeAt(browser, {}, vpName, {
          url,
          settleMs,
          theme: '',
          tags,
          extraRules: REQUIRED_HEADING_RULES,
        });

        const violationNodes = r.violations.reduce((sum, v) => sum + v.nodeCount, 0);
        const vpRecord = {
          landed: r.landed,
          axeVersion: r.axeVersion,
          violationRules: r.violations.length,
          violationNodes,
          byRule: r.violations.map(({ id, impact, nodeCount, wcag, nodes }) => ({
            id,
            impact,
            nodeCount,
            wcag,
            nodes: nodes.slice(0, 12),
          })),
          renderSanity: {
            buttons: r.rendered.buttons,
            nodes: r.rendered.nodes,
            title: r.rendered.title,
          },
          appliedTheme: r.rendered.appliedTheme,
          eligibleRuleCount: r.ruleRegistry?.eligible?.length ?? 0,
        };
        routeResult.viewports[vpName] = vpRecord;

        // Fail-closed rule-registry check (scripts/qa/a11y-assert.mjs:L189-L295)
        if (!r.ruleRegistry || !r.ruleRegistry.all.length) {
          console.error(`ERROR: ${route} [${vpName}] — could not read axe rule registry. Aborting fail-closed.`);
          toolingError = true;
          continue;
        }
        const missing = unknownRules(ALL_REQUIRED_RULES, r.ruleRegistry.all);
        const ineligible = unknownRules(ALL_REQUIRED_RULES, r.ruleRegistry.eligible);
        if (missing.length || ineligible.length) {
          console.error(
            `ERROR: ${route} [${vpName}] — core axe rule check failed ` +
            `(missing=[${missing.join(', ')}], ineligible=[${ineligible.join(', ')}]). Aborting fail-closed.`
          );
          toolingError = true;
          continue;
        }

        // Fail-closed render-sanity check: an unrendered shell cannot count as 0 violations.
        if (r.rendered.nodes <= 20 || r.rendered.buttons <= 0) {
          console.error(
            `ERROR: ${route} [${vpName}] — render-sanity check failed ` +
            `(nodes=${r.rendered.nodes}, buttons=${r.rendered.buttons}). Aborting fail-closed.`
          );
          toolingError = true;
          continue;
        }

        totalViolationRules += r.violations.length;
        totalViolationNodes += violationNodes;

        const status = violationNodes === 0 ? 'PASS' : 'FAIL';
        console.log(
          `${status} ${route} [${vpName}] landed=${new URL(r.landed).pathname} ` +
          `axe=${r.axeVersion} rules=${r.violations.length} nodes=${violationNodes} ` +
          `dom=${r.rendered.nodes} controls=${r.rendered.buttons}`
        );
        for (const v of r.violations) {
          console.log(`  - ${v.id} (${v.impact}) x${v.nodeCount} [${v.wcag.join(', ')}] — ${v.nodes[0]?.target}`);
        }
      }

      const routeFile = path.join(outDir, `a11y-${slug}.json`);
      fs.writeFileSync(routeFile, JSON.stringify(routeResult, null, 2));
      routeSummaries.push({
        route,
        slug,
        file: path.basename(routeFile),
        desktopViolations: routeResult.viewports.desktop?.violationNodes ?? null,
        mobileViolations: routeResult.viewports.mobile?.violationNodes ?? null,
      });
    }
  } finally {
    await browser.close();
  }

  const summary = {
    at: new Date().toISOString(),
    baseUrl,
    routeCount: PUBLIC_AND_GUEST_ROUTES.length,
    viewports,
    tags,
    extraRules: REQUIRED_HEADING_RULES,
    totalViolationRules,
    totalViolationNodes,
    toolingError,
    routes: routeSummaries,
  };
  const summaryPath = path.join(outDir, 'summary.json');
  fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2));
  console.log(`\nWrote ${PUBLIC_AND_GUEST_ROUTES.length} route diagnostic files + ${summaryPath}`);

  if (toolingError) {
    console.error('ABORT: one or more routes failed rule-registry or render-sanity checks.');
    process.exit(2);
  }
  if (totalViolationNodes > 0) {
    console.error(`FAIL: ${totalViolationNodes} WCAG violation node(s) across ${totalViolationRules} rule hit(s).`);
    process.exit(1);
  }
  console.log(
    `PASS: all ${PUBLIC_AND_GUEST_ROUTES.length} routes x ${viewports.length} viewports clean under ` +
    `${tags.join(',')} + ${REQUIRED_HEADING_RULES.join(',')}.`
  );
  process.exit(0);
}

await main();
