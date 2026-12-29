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
 *   - 2026-12-28: Added WCAG 2.2 SC 1.4.12 text spacing and SC 1.4.4 200% root
 *     font scaling clipping assertions on /, /sources, and /app/map at 1280x800
 *     inside the existing Playwright page lifecycle (reusing DOM measurement
 *     patterns from scripts/qa/verify-truncation-and-zoom.mjs).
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

export const TEXT_CLIPPING_AUDIT_ROUTES = ['/', '/sources', '/app/map'];

const TEXT_CLIPPING_VIEWPORT = { width: 1280, height: 800 };

async function applyWcagTextSpacing(page) {
  return page.evaluate(() => {
    const saved = [];
    const nodes = [document.body, ...document.querySelectorAll('body *')];
    for (const el of nodes) {
      if (!(el instanceof HTMLElement)) continue;
      const isParagraph = el.tagName === 'P';
      saved.push([
        el,
        el.style.getPropertyValue('line-height'),
        el.style.getPropertyPriority('line-height'),
        el.style.getPropertyValue('letter-spacing'),
        el.style.getPropertyPriority('letter-spacing'),
        el.style.getPropertyValue('word-spacing'),
        el.style.getPropertyPriority('word-spacing'),
        isParagraph ? el.style.getPropertyValue('margin-bottom') : null,
        isParagraph ? el.style.getPropertyPriority('margin-bottom') : null,
      ]);
      el.style.setProperty('line-height', '1.5', 'important');
      el.style.setProperty('letter-spacing', '0.12em', 'important');
      el.style.setProperty('word-spacing', '0.16em', 'important');
      if (isParagraph) {
        el.style.setProperty('margin-bottom', '2em', 'important');
      }
    }
    window.__capewiseSavedWcagSpacing = saved;
    const cs = window.getComputedStyle(document.body);
    return {
      letterSpacing: cs.letterSpacing,
      wordSpacing: cs.wordSpacing,
      applied: cs.letterSpacing !== 'normal' && cs.letterSpacing !== '0px',
    };
  });
}

async function restoreWcagTextSpacing(page) {
  await page.evaluate(() => {
    const saved = window.__capewiseSavedWcagSpacing || [];
    for (const [el, lh, lhP, ls, lsP, ws, wsP, mb, mbP] of saved) {
      if (lh) el.style.setProperty('line-height', lh, lhP);
      else el.style.removeProperty('line-height');
      if (ls) el.style.setProperty('letter-spacing', ls, lsP);
      else el.style.removeProperty('letter-spacing');
      if (ws) el.style.setProperty('word-spacing', ws, wsP);
      else el.style.removeProperty('word-spacing');
      if (mb !== null) {
        if (mb) el.style.setProperty('margin-bottom', mb, mbP);
        else el.style.removeProperty('margin-bottom');
      }
    }
    delete window.__capewiseSavedWcagSpacing;
  });
}

async function applyRootFont200(page) {
  return page.evaluate(() => {
    const root = document.documentElement;
    window.__capewiseSavedRootFontSize = [
      root.style.getPropertyValue('font-size'),
      root.style.getPropertyPriority('font-size'),
    ];
    root.style.setProperty('font-size', '200%', 'important');
    const px = Number.parseFloat(window.getComputedStyle(root).fontSize);
    return {
      rootFontSizePx: px,
      applied: Number.isFinite(px) && px >= 30,
    };
  });
}

async function restoreRootFont200(page) {
  await page.evaluate(() => {
    const root = document.documentElement;
    const saved = window.__capewiseSavedRootFontSize;
    if (saved && saved[0]) {
      root.style.setProperty('font-size', saved[0], saved[1]);
    } else {
      root.style.removeProperty('font-size');
    }
    delete window.__capewiseSavedRootFontSize;
  });
}

async function measureClippedTextNodes(page) {
  return page.evaluate(() => {
    const clipped = [];
    const elements = document.querySelectorAll('body *');
    for (const el of elements) {
      const tag = el.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'CANVAS' || tag === 'IFRAME') {
        continue;
      }
      if (el instanceof SVGElement || el.closest('svg')) continue;
      if (el.classList.contains('sr-only') || el.closest('.sr-only')) continue;
      if (el.getAttribute('aria-hidden') === 'true' || el.closest('[aria-hidden="true"]')) continue;

      const hasDirectText = Array.from(el.childNodes).some(
        (node) => node.nodeType === Node.TEXT_NODE && node.nodeValue && node.nodeValue.trim().length > 0
      );
      if (!hasDirectText) continue;

      const cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number.parseFloat(cs.opacity) === 0) {
        continue;
      }
      if (cs.clip === 'rect(0px, 0px, 0px, 0px)' || cs.clipPath === 'inset(50%)') {
        continue;
      }

      const hidesOverflow =
        cs.overflow === 'hidden' ||
        cs.overflow === 'clip' ||
        cs.overflowX === 'hidden' ||
        cs.overflowX === 'clip' ||
        cs.textOverflow === 'ellipsis';
      if (!hidesOverflow) continue;

      if (el.clientWidth <= 0 || el.scrollWidth <= el.clientWidth + 1) continue;

      const rect = el.getBoundingClientRect();
      if (rect.width < 4 || rect.height < 4) continue;

      clipped.push({
        tag: tag.toLowerCase(),
        text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80),
        clientWidth: el.clientWidth,
        scrollWidth: el.scrollWidth,
        overflowX: cs.overflowX,
        textOverflow: cs.textOverflow,
      });
    }
    return clipped;
  });
}

async function runTextClippingChecks(page) {
  const originalViewport = page.viewportSize();
  await page.setViewportSize(TEXT_CLIPPING_VIEWPORT);
  await page.waitForTimeout(250);

  const results = {};

  // Mode 1: WCAG 2.2 SC 1.4.12 Text Spacing (CSSOM override, CSP-safe)
  const spacingCheck = await applyWcagTextSpacing(page);
  await page.waitForTimeout(250);
  const spacingClipped = await measureClippedTextNodes(page);
  results['wcag-1.4.12-text-spacing'] = {
    viewport: TEXT_CLIPPING_VIEWPORT,
    applied: spacingCheck.applied,
    letterSpacing: spacingCheck.letterSpacing,
    wordSpacing: spacingCheck.wordSpacing,
    clippedCount: spacingClipped.length,
    clipped: spacingClipped.slice(0, 25),
  };
  await restoreWcagTextSpacing(page);
  await page.waitForTimeout(100);

  // Mode 2: WCAG 2.2 SC 1.4.4 200% Root Font Scaling (CSSOM override, CSP-safe)
  const zoomCheck = await applyRootFont200(page);
  await page.waitForTimeout(250);
  const zoomClipped = await measureClippedTextNodes(page);
  results['wcag-1.4.4-resize-200'] = {
    viewport: TEXT_CLIPPING_VIEWPORT,
    applied: zoomCheck.applied,
    rootFontSizePx: zoomCheck.rootFontSizePx,
    clippedCount: zoomClipped.length,
    clipped: zoomClipped.slice(0, 25),
  };
  await restoreRootFont200(page);
  await page.waitForTimeout(100);

  if (originalViewport) {
    await page.setViewportSize(originalViewport);
  }
  return results;
}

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
  let totalClippedNodes = 0;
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
        const shouldAuditTextClipping =
          vpName === 'desktop' && TEXT_CLIPPING_AUDIT_ROUTES.includes(route);
        const r = await analyzeAt(browser, {}, vpName, {
          url,
          settleMs,
          theme: '',
          tags,
          extraRules: REQUIRED_HEADING_RULES,
          afterAnalyze: shouldAuditTextClipping ? runTextClippingChecks : undefined,
        });

        const violationNodes = r.violations.reduce((sum, v) => sum + v.nodeCount, 0);
        const textClipping = r.afterAnalyzeResult ?? null;
        const clippedNodes = textClipping
          ? Object.values(textClipping).reduce((sum, m) => sum + (m.clippedCount || 0), 0)
          : 0;
        const vpRecord = {
          landed: r.landed,
          axeVersion: r.axeVersion,
          violationRules: r.violations.length,
          violationNodes,
          clippedNodes,
          ...(textClipping ? { textClipping } : {}),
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

        if (textClipping) {
          for (const [modeId, modeRes] of Object.entries(textClipping)) {
            if (!modeRes.applied) {
              console.error(`ERROR: ${route} [${vpName}] — ${modeId} override did not take effect. Aborting fail-closed.`);
              toolingError = true;
            }
          }
        }

        totalViolationRules += r.violations.length;
        totalViolationNodes += violationNodes;
        totalClippedNodes += clippedNodes;

        const status = violationNodes === 0 && clippedNodes === 0 ? 'PASS' : 'FAIL';
        console.log(
          `${status} ${route} [${vpName}] landed=${new URL(r.landed).pathname} ` +
          `axe=${r.axeVersion} rules=${r.violations.length} nodes=${violationNodes} ` +
          `clipped=${clippedNodes} dom=${r.rendered.nodes} controls=${r.rendered.buttons}`
        );
        for (const v of r.violations) {
          console.log(`  - ${v.id} (${v.impact}) x${v.nodeCount} [${v.wcag.join(', ')}] — ${v.nodes[0]?.target}`);
        }
        if (textClipping) {
          for (const [modeId, modeRes] of Object.entries(textClipping)) {
            if (modeRes.clippedCount > 0) {
              console.log(`  - ${modeId}: ${modeRes.clippedCount} clipped visible text node(s)`);
              for (const item of modeRes.clipped.slice(0, 10)) {
                console.log(
                  `      <${item.tag}> "${item.text}" scrollWidth=${item.scrollWidth}px > clientWidth=${item.clientWidth}px`
                );
              }
            }
          }
        }
      }

      const routeFile = path.join(outDir, `a11y-${slug}.json`);
      fs.writeFileSync(routeFile, JSON.stringify(routeResult, null, 2));
      routeSummaries.push({
        route,
        slug,
        file: path.basename(routeFile),
        desktopViolations: routeResult.viewports.desktop?.violationNodes ?? null,
        desktopClippedNodes: routeResult.viewports.desktop?.clippedNodes ?? null,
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
    textClippingRoutes: TEXT_CLIPPING_AUDIT_ROUTES,
    totalViolationRules,
    totalViolationNodes,
    totalClippedNodes,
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
  if (totalViolationNodes > 0 || totalClippedNodes > 0) {
    console.error(
      `FAIL: ${totalViolationNodes} WCAG violation node(s) across ${totalViolationRules} rule hit(s); ` +
      `${totalClippedNodes} clipped visible text node(s) under WCAG 1.4.12 / 200% resize.`
    );
    process.exit(1);
  }
  console.log(
    `PASS: all ${PUBLIC_AND_GUEST_ROUTES.length} routes x ${viewports.length} viewports clean under ` +
    `${tags.join(',')} + ${REQUIRED_HEADING_RULES.join(',')} and 0 clipped text nodes on ${TEXT_CLIPPING_AUDIT_ROUTES.join(',')}.`
  );
  process.exit(0);
}

await main();
