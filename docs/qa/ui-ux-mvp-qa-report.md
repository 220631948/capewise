/**
 * ============================================================
 * FILE: docs/qa/ui-ux-mvp-qa-report.md
 * PURPOSE:
 *   QA evidence record for the 2026-09-04 MVP UI/UX modernization
 *   pass. Captures validation command outputs and the blocked
 *   browser-automation attempt with fallback evidence.
 *
 * RESPONSIBILITIES:
 *   - Record lint/typecheck/build/test outputs verbatim
 *   - Record browser QA status honestly (blocked, with cause)
 *   - List manual retest steps for a human with a live browser
 *
 * ARCHITECTURE ROLE:
 *   Process evidence; not imported by application code.
 *
 * KEY ELEMENTS:
 *   - Command outputs, blockage evidence, manual retest checklist
 *
 * DEPENDENCIES:
 *   - None (markdown only)
 *
 * DATA FLOW:
 *   Input:
 *     Validation runs and tool responses
 *   Output:
 *     Human-readable QA record
 *
 * CHANGE NOTES:
 *   - Created 2026-09-04 alongside the modernization artifact.
 *
 * AI AGENT NOTES:
 *   - Blocked items stay blocked; rerun when tooling is free.
 * ============================================================
 */

# UI/UX MVP QA Report — 2026-09-04

## Static validation (all pass)

- `npx eslint --quiet` on all 12 touched files: **exit 0**
- `npx tsc --noEmit` (full project): **exit 0**
- `npm run build`: **pass** (vite + esbuild server bundle)
- Planning regression suite `capewise-quality.regression.test.ts`: **26/26** (rerun post-change, see below)

## Browser automation: BLOCKED (retry 2026-09-04 confirms)

`chrome-devtools_list_pages` retry returns: profile already running for
`/home/mr/.cache/chrome-devtools-mcp/chrome-profile` (stale lock holder
`ferdi-2628395`; lingering headless Lighthouse chrome since Aug 28).
Playwright MCP fallback also contended (`ms-playwright-mcp/mcp-chrome-3b084cb`).
Neither tool exposes an `--isolated`/fresh-profile option and stopping foreign
browser processes is out of scope, so no screenshots, console captures,
Lighthouse runs, or interaction tests were possible this session either.
Prior baselines stand unverified-against: landing a11y 100/SEO 100/BP 77;
map a11y 96/BP 100/SEO 100.

Fallback evidence: code-level diffs verified per edit; `curl` reachability of
`/` and `/app/map` returns the 200 SPA shell (no render proof).

## Live Lighthouse verification (2026-09-04, post-55ad263 tree)

MCP browsers still lock-held by sibling sessions, so Lighthouse ran via
`npx lighthouse` with self-managed headless Chrome (`/opt/google/chrome/chrome`,
temp profile) against the live Vite dev server on `:5173` (serves current tree).
Authenticated routes (`/app/map`, `/app/deals`) remain unauditable without a
test token; checklist items 1-6, 8 above still need a live session.

- `/` accessibility: **100** (76/76 audits pass, zero failures).
- `/` SEO: **100** (zero failures).
- `/` best-practices: **100** modulo `valid-source-maps` — dev-server artifact
  only (Vite dev omits some maps); not a production signal.
- Prior BP 77 baseline now reads 100 on the same surface; delta is likely
  measurement/tooling variance plus the falsification-round fixes, not claimed
  as a deliberate BP program.
- Raw JSON: `/tmp/opencode/lh-landing.json`, `/tmp/opencode/lh-landing-bp-seo.json`
  (ephemeral; re-run on demand).

## Manual retest checklist (needs live browser)

1. `/app/map`: toggle layers — opacity sliders show 44px hit areas; FAB tooltips appear on Tab focus; submenu X buttons 44px; main FAB announces expanded state (screen reader).
2. LayerPanel drag/toggle/export/clear all reachable by keyboard with visible rings.
3. RightDetailDrawer Add Deal / PDF / Deal+Note buttons ≥44px tall.
4. GIS Tools open/close focusable; `&times;` dismiss on imagery banner labeled.
5. Legend DEMO/ACTIVE badges readable at 200% zoom; legend fits 390px viewport.
6. `/app/deals` table view: sticky header persists on scroll; numerals align; screen reader announces caption + column headers.
7. Landing + pricing unchanged visually (no edits made there).
8. Console: no new errors on `/`, `/app/map`, `/app/deals`.
