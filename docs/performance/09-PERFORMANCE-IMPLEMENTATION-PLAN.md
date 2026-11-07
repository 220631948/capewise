<!--
FILE: docs/performance/09-PERFORMANCE-IMPLEMENTATION-PLAN.md
PURPOSE: The dependency-ordered implementation plan derived from the measured audit. Written AFTER evidence
  collection and BEFORE any application-code edit, per the audit's own critical gate.
LAST-VERIFIED: 2026-10-08. Every task cites a finding ID from 03/04/06 and a file:line pointer captured at
  audit time. Plan produced with the superpowers:writing-plans skill.
CHANGE NOTES:
  - 2026-10-08 (OPT-059 **Step 2 DONE — VALIDATED**, and Step 2's own first proposal falsified by measurement): the
    readiness gate shipped as a content-specific per-source predicate, not as the whole-style `isStyleLoaded()` +
    `styledata` gate this file proposed; the first attempt measured `terrain=null`, ring MISSING, z10.8 at 30 s.
    Same-tree before/after pair `artifacts/hero-map/ab36-pair.json` records the change. OPT-058 is genuinely unblocked.
    Two DoD items are **not** met and are named rather than glossed: the added request count is uncaptured
    (`requests.total` 0 on both sides of the pair) and the deployed origin has not been re-probed with the fixed build.
  - 2026-10-08 (OPT-057 Step 1 executed): the read-only attribution test is **done**, and it turned the task's
    hypothesis (a) into FACT — `TerrainHeroMap.tsx:326-330` uses `tiles:` where the sibling
    `storyMapStyle.ts:71-77` correctly uses `url:`, so 400 requests hit one 641-byte tileJSON document. The task
    body now specifies a **three-variant same-build A/B** (current / `url:` / templated `tiles:`) judged by
    screenshot **and** request count, rather than shipping the obvious one-liner, because the fix may *add* real
    terrain bytes; deleting the DEM to win the count is named as prohibited. Still open: the Esri over-fetch half —
    and it is recorded that Lighthouse 13 gives no `network-records` items, so that test needs a CDP capture.
  - 2026-10-08 (OPT-057 + OPT-003 consequence): **OPT-057** owns PERF-027 and is written *diagnose-first* — the
    targeted re-run it was blocked on finished, so `/` desktop's 1,104 requests are now attributed per host
    (95.3 % to two tile hosts), while the cause remains HYPOTHESIS with two named deciding tests. No change is
    proposed in the task body, and `preconnect` is pre-rejected as a non-fix. Separately, this plan's
    **OPT-003 blocker is now measurable rather than abstract**: `10` §2a / `11` §1b prove that 14 of 22 reports on
    *both* passes requested `/app/*` and landed on `/sign-in`, so every `/app/*` optimization in this file other
    than `/app/map`-related work has **no before/after evidence at all**, only `/sign-in` evidence. OPT-003 is the
    gate that unblocks them; until then no `/app/*` delta may be published.
  - 2026-10-08 (OPT-055, OPT-056): two more tasks from the first completed deployed matrix (`08` §7.4). **OPT-055**
    owns PERF-025 and starts by *choosing* the defect (tile-decode vs missing visible image) because the second
    branch raises the task to P1 on its own; silencing the exception is written in as the prohibited fix. **OPT-056**
    owns PERF-026 and begins with a harness change — `shiftElements` is empty on a route measuring CLS 0.096, so the
    attribution does not exist yet and no cause may be proposed. OPT-004 also gained a methodology amendment from the
    same run: the 25 % test must be applied **per metric**, because a 1 %-spread 53-second TBT is currently discarded
    for sharing a row with a 644 %-spread FCP.
  - 2026-10-08 (OPT-053, OPT-054): added two tasks from the `02` §4 per-host recompute. **OPT-053** owns
    PERF-023 (the app-wide connection-health probe firing on the four public routes with no consumer). Its task
    leads with the **prohibited** fix, because the obvious one — moving `ConnectionHealthProvider` into
    `AppLayout` — throws on `/sources` and `/sources/:sourceId`, which are public and do consume the context
    (`ConnectionHealthContext.tsx:284-288`); a P3 saving must not become a white screen on an indexable page.
    **OPT-054** owns PERF-024 (`services.arcgisonline.com`, the workstation's largest third-party payload, never
    registered before today) and its Step 0 is an Esri attribution check that can raise the task's own priority.
    Both are leaf tasks in the dependency graph and explicitly must not be bundled with OPT-023/OPT-024 —
    different hosts, different code paths.
  - 2026-10-08: OPT-016 completed — root cause was a premature `*/` at `src/index.css:366` that
    silenced the `.dark .public-editorial` re-pin; after the fix the 5-route × 2-theme matrix is GREEN
    (**149 → 0** color-contrast nodes, both themes, mobile+desktop) and the Wave-1 validation table is
    fully VALIDATED (incl. `/sources`, previously INTERMITTENT). Sole residual:
    `page-has-heading-one` on `/register-tenant` (OPT-018). See 03 §12.1.
  - 2026-10-07: OPT-016 diagnosis corrected by live-DOM measurement; a scoped contrast fix shipped
    (SignUpPage.tsx ×3 nodes + ConnectionDashboard.tsx ×1) — `/sign-up` now measures 0/0 under
    `--forbid all`. Still open: the 5-route × 2-theme matrix, the `/sources` data-loaded baseline
    (now measured: 6 color-contrast nodes fail intermittently once data-loaded cards render —
    pre-existing A11Y-006-class baseline, not a regression), and `dark:text-cyan-300` in 4 files.
    Supersedes the earlier "No task in this file has been executed yet" note; per-task Status
    columns updated where a task was executed.
  - Wave 0 exists because PERF-000/PERF-00A proved the current measurement harness cannot distinguish a
    regression from a busy machine. Fixing measurement first is not procrastination: without it, no
    later task in this plan can be closed.
-->

# Performance, Accessibility & SEO Remediation — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: use `superpowers:subagent-driven-development` (one fresh
> subagent per task, review between tasks) or `superpowers:executing-plans` (inline, batched at
> checkpoints). Steps use checkbox (`- [ ]`) syntax.

**Goal:** Remove the architectural cost that makes every CapeWise route pay for the whole application,
close the WCAG 2.2 AA failures that Lighthouse's 96–100 scores hid, and make the measurement harness
capable of proving the difference — in that order.

**Architecture:** A React 19 + Vite 8 SPA served by Firebase Hosting (`dist/`, SPA fallback) with an
Express 5 API on Azure and Firestore as system of record. Changes are therefore confined to (1) the
client boot/import graph, (2) Firestore access patterns inside hooks, (3) shared layout/UI components,
(4) the static document head that Hosting serves, and (5) QA tooling under `scripts/qa/`. No backend
schema, no dependency additions, no infrastructure changes.

**Tech Stack:** React 19.3, Vite ^8.3.5 (rolldown), Tailwind v4 (tokens in `src/index.css` only), MapLibre
GL 6.11, `@turf/*` 7.4, Firebase Web SDK, `@tanstack/react-query`, Express 5 (`server.ts`), TypeScript,
npm + `package-lock.json` **only**. Test/benchmark tooling already in `devDependencies`:
`@playwright/test`, `@axe-core/playwright`, `lighthouse` 13.5, `chrome-launcher`. **Nothing new is to be
installed by this plan.**

## Global Constraints (every task inherits these verbatim)

- **No new dependencies.** `@axe-core/playwright` and `@playwright/test` are already devDeps — use them.
  If a task appears to need a package, stop and escalate instead of installing.
- **Branches:** work in `feat/perf-*` / `fix/a11y-*` / `chore/qa-*` branches off the *dynamically resolved*
  trunk (`git rev-parse --abbrev-ref origin/HEAD` → today `origin/master`). Never commit to trunk. Never
  `git add -A`. **Do not commit at all unless the human instructs it** — commit steps below are marked
  *(if authorized)*.
- **Gates before any push/merge** (paste output tails into the task record):
  `npx tsc --noEmit` · `npx eslint "src/" --quiet` · `npm run test:quality` · `npm run security:scan` ·
  `npm run build`. `.githooks/pre-push` already enforces eslint + `tsc`.
- **Concurrency hazard (learned this audit):** other agent sessions edit this repo simultaneously.
  Every `file:line` below is an **audit-time pointer**. Re-read the cited lines before editing; if they
  have moved, follow the code, not the number.
- **`docs/performance/artifacts/lh-page-*.json` are immutable evidence.** Never rename, rewrite or delete
  a report to make a table line up. Route identity is resolved via
  [01-ROUTE-INVENTORY §8](./01-ROUTE-INVENTORY.md).
- **Measurement honesty:** a task that claims a perf win is not Done until the same route+form-factor was
  re-measured behind the Wave-0 load gate, at n≥3, comparing **medians**. Payload/request/axe/console
  claims do not need the quiet-machine gate (they are load-insensitive).
- **Accessibility regression rule:** a perf change that introduces any A11Y-NNN failure, removes a label,
  breaks focus, or hides content from AT is **invalid and reverted**, regardless of the score gain.
- **SEO regression rule:** nothing in this plan may drop the `<title>`, meta description, canonical,
  OG/Twitter blocks, `lang`, viewport, or `/assets/** immutable` caching on the served document.
- **No score gaming:** no lazy-loading-everything, no preload-everything, no memoization-everywhere, no
  skeleton-only paint, no disabling analytics/SSE/map features to please Lighthouse.
- **Data safety:** no production document is created, mutated or deleted to obtain a benchmark fixture.
  Authenticated tests use a read-only test account whose credential lives only in a gitignored env var
  and never appears in a report, log, commit or memory file.
- **File headers (AGENTS.md §8):** update the `FILE:` header of every source file you touch so it stays
  truthful; Markdown/JSON carry the slim HTML-comment header (already present in every file here).
- **Complexity scale** XS S M L XL. **No hour estimates are given — none are measured.**

**Test vocabulary used below**
- *axe assertion* = `node scripts/qa/a11y-assert.mjs` (created in OPT-001a), which fails when a named rule
  still fires on a named selector. This is the failing test for UI tasks.
- *matrix* = `node scripts/qa/perf-matrix.mjs --tag <name> --repeats 3` then
  `node scripts/qa/perf-extract.mjs`.
- *local target* = `npx vite build --outDir dist-perf && npx vite preview --outDir dist-perf --port 4173`
  (never score the dev server).

---

# Wave 0 — Make measurement trustworthy (blocks every later claim)

### OPT-001 · Load gate + per-run provenance stamp

**Finding** PERF-000 · **Priority** P1 · **Complexity** S · **Status** Not started
**Problem** Baseline numbers are not comparable: host load average was 14.4 on 12 cores during collection.
**Evidence** `/proc/loadavg` `14.41 17.00 12.43`, `nproc` 12; two resident Lighthouse Chromiums; PAGE-002
desktop `Other=15,012 ms` vs `Script Evaluation=403 ms`, TBT 11,136 ms desktop against 399 ms mobile for
the same page (08 §4).
**Root cause** Benchmark host is shared with concurrent agent sessions; `throttlingMethod: 'simulate'`
throttles network/CPU *artificially* but cannot prevent real OS thread starvation.
**Files** Modify `scripts/qa/perf-matrix.mjs` · Create `scripts/qa/a11y-assert.mjs` (the axe assertion
harness Wave 1 depends on; it rides in this task because both are tooling with no product surface).
**Interfaces** Produces: `waitForQuietHost(maxLoad, timeoutMs) → { load1, cores }` and a `host` field
recorded inside every summary row; `a11y-assert.mjs` exit code 0/1 plus a JSON report at
`docs/performance/artifacts/diagnostics/a11y-<route>.json`.

- [ ] **Step 1 — add the gate to the runner.** Insert above `runOne()` in `scripts/qa/perf-matrix.mjs`:

```js
import { readFileSync } from 'node:fs';
const MAX_LOAD_RATIO = Number(arg('max-load-ratio', 0.5));
const QUIET_TIMEOUT_MS = Number(arg('quiet-timeout-ms', 300000));
function load1() { return Number(readFileSync('/proc/loadavg', 'utf8').split(' ')[0]); }
const cores = Number(process.env.NPROC_OVERRIDE || readFileSync('/proc/cpuinfo', 'utf8')
  .split('\n').filter((l) => /^processor\s*:/.test(l)).length);
async function waitForQuietHost(tag) {
  const max = cores * MAX_LOAD_RATIO; const start = Date.now();
  for (;;) {
    const l = load1();
    if (l <= max) return { load1: l, cores, waitedMs: Date.now() - start };
    if (Date.now() - start > QUIET_TIMEOUT_MS) throw new Error(
      `HOST BUSY: load1 ${l.toFixed(2)} > ${max.toFixed(2)} (${cores} cores) after ${QUIET_TIMEOUT_MS}ms — tag ${tag}`);
    console.log(`  host busy (load1 ${l.toFixed(2)} > ${max.toFixed(2)}), waiting 15s`);
    await new Promise((r) => setTimeout(r, 15000));
  }
}
```

- [ ] **Step 2 — stamp every run.** In the loop that calls `runWithRetry(...)`, call the gate first and
  attach the result to the row it writes:

```js
const host = await waitForQuietHost(tag);
// …existing runWithRetry(…) call…
summary.rows.push({ …row, hostLoad1: host.load1, hostCores: host.cores, hostWaitedMs: host.waitedMs });
```

- [x] **Step 3 — create the axe assertion harness** `scripts/qa/a11y-assert.mjs`.
  **Implemented; the code printed in the first draft of this plan was wrong in four ways
  and the shipped file differs on purpose.** Each deviation was found by running it, not
  by reading it:
  1. `chromium.launch()` fails on this host — Playwright 1.63 wants
     `chromium_headless_shell-1243` while only `-1208` is installed. The harness resolves
     `/usr/bin/google-chrome` (overridable with `--executablePath` / `QA_CHROME_PATH`),
     which is also the binary `chrome-launcher` gives Lighthouse, so a11y and perf evidence
     come from one engine.
  2. `waitUntil: 'networkidle'` times out on `/sources` and `/app/map`: they hold live
     connections and never go idle. Shipped wait is `load` + `--settle` ms.
  3. Rule-id validation cannot use `axe.getRules()[].id` — axe 4.13 exposes `ruleId`, and
     `toolOptions` carries no `ran` list. The harness validates `--forbid` against the union
     of the result buckets (the rules that actually executed) and **exits 2 on an unknown
     id**, because a silently-zero rule count is exactly how a broken fix gets approved.
  4. `target-size` is *not* renamed in axe 4.13 (still live), while
     `label-content-name-mismatch` and `region` are `best-practice`-tagged and would be
     invisible under a WCAG-only tag set. Default `--tags` now includes `best-practice`.

- [x] **Step 4 — verify the harness fails closed.** Four cases, all run:
  | Case | Expected | Result |
  |---|---|---|
  | unreachable target (`:4180`) | abort, never report 0 | `ERROR: … is not reachable` → **exit 2** |
  | unknown rule id (`target-size` under a WCAG-only run before fix 4) | abort | `rule id(s) not present in axe 4.13.0 … Reporting zero would be a false pass` → **exit 2** |
  | `/sources` `--forbid all` | violation counts | see §Wave 1 baseline below |
  | `/sign-in` mobile | violation counts | `link-name ×1` |

- [x] **Step 5 — verify the gate works.** `node scripts/qa/perf-matrix.mjs --tag smoke
  --ids PAGE-002 --repeats 1 --quiet-timeout-ms 5000` while the host is busy → expected
  `HOST BUSY: load1 … Aborted: a contended run is not comparable with a quiet one.` and a
  quiet run records `hostLoad1` on every row.
- [x] **Step 6 — gates + record.** `node --check` on all three harness files; `npx eslint
  scripts/qa --quiet`; **no commit made** (not authorised).
**Validation** Steps 4–5 outputs. **Tests required** none in-product (tooling only).
**Rollback** revert the three script files; no product surface touched.
**DoD** every future row carries `hostLoad1`; `a11y-assert.mjs` exits 1 on a known-live
violation and 2 rather than 0 on a rule it cannot verify. *(both halves met)*


---

### OPT-002 · Reject bounced measurements automatically

**Finding** PERF-00A · **Priority** P1 · **Complexity** XS · **Status** Not started
**Problem** 14 of 22 reports measured `/sign-in` while named for other routes; nobody noticed until the
route map was reconstructed by hand.
**Evidence** `finalDisplayedUrl` ≠ `requestedUrl` for alias rows 009/010/021/025/029/037/038 (01 §6).
**Files** Modify `scripts/qa/perf-matrix.mjs` (post-run check) — `perf-extract.mjs` already emits `VALID`/
`BOUNCED`.
- [x] **Step 1** `bounceOf(requested, final)` compares pathnames; every row carries `requested`,
  `landed`, `bounced`, and after the loop:

```js
const bouncedRows = rows.filter((r) => r.bounced);
if (bouncedRows.length) console.warn(`WARN ${bouncedRows.length} row(s) landed elsewhere: ` +
  bouncedRows.map((r) => `${r.id}/${r.formFactor} ${r.requested} → ${r.landed}`).join(', '));
if (REQUIRE_LANDED && bouncedRows.length) { console.error('EXIT 2: …'); process.exit(2); }
```

- [ ] **Step 2** Prove the guard bites. The plan's first draft named `--routes PAGE-010`, but
  `--routes` is the manifest *file*; the shipped filter flag is `--ids`. The honest test is an
  alias URL that really redirects inside the app:
  `node scripts/qa/perf-matrix.mjs --tag probe --ids PAGE-002 --repeats 1 --require-landed 1
  --max-load-ratio 2` against a manifest row whose `url` ends `/signin` → expected exit 2 with
  `/signin → /sign-in`. **NOT RUN: the reachable manifest has no alias row and every auth-guarded
  row is now skipped outright (see OPT-003), so this needs a temporary probe manifest.**
- [x] **Step 2b (stronger guard, shipped)** Routes may declare `"auth": "session"`; without
  `--profile` the runner *skips them and records the reason* instead of measuring the sign-in
  page under another route's ID. Bouncing becomes structurally harder, not merely detectable.
- [ ] **Step 3** Gates, commit *(if authorized)* `fix(qa): fail on bounced lighthouse rows`.
**Rollback** revert. **DoD** no report can enter a table silently measuring another route.


---

### OPT-003 · Authenticated-session harness (unblocks 36 rows)

**Finding** PERF-00A, 01 §6 · **Priority** P1 · **Complexity** M · **Status** Harness built;
**BLOCKED on a credential the operator must supply**
**Problem** 36 of 47 inventory rows have never been measured, and 39 need a signed-in session. This is the
largest coverage gap in the audit.
**Files** Create `scripts/qa/auth-session.mjs` (shipped); modify `scripts/qa/perf-matrix.mjs` to accept
`--profile` (shipped); `.gitignore` gains `.qa/` (shipped, verified with `git check-ignore -v`).

**Design correction — the drafted approach could not have worked.** The plan originally proposed a Playwright
`storageState` replayed into Lighthouse. Firebase Auth's web SDK persists the signed-in user in **IndexedDB**,
and `storageState` captures cookies + localStorage only. Cookie replay would have produced a silent
`/sign-in` render under 36 authenticated IDs — the exact defect OPT-002 exists to catch, re-labelled as
authenticated coverage. The shipped harness instead signs into a **persistent Chromium profile**
(`.qa/profile/`) once, and `perf-matrix.mjs --profile .qa/profile` launches Chrome against that same
user-data-dir with `disableStorageReset: true`, so IndexedDB survives into the audited navigation.

**Additional evidence that this is the binding blocker (2026-10-08).** Re-running the lazy-conversion guard
anonymously — `node scripts/qa/verify-lazy-regressions.mjs http://localhost:4188` against the existing `dist/`
build — returned **4 rendered / 3 not rendered**, verdict `REVIEW NEEDED`: `SourceManager`, `SpatialCommandBar`
and `CoreMapViewer(3D)` never mounted, and the harness reported `root boundary fired: no`. That is not a
regression finding and must not be recorded as one: those three are gate-conditioned components whose triggers
(live tenant data, an activated command palette, a 3D-mode switch) are unreachable without a session, and the
harness' own footer already concedes two further rows are boundary-only. It does, however, widen OPT-003's
blast radius beyond Lighthouse rows — three lazy-boundary conversions on `/app/map` cannot be regression-guarded
either, so the "no score gaming" evidence for them does not exist yet.

**Confirmed against the deployed build, and the guard is now traced to code (2026-10-08).** The same harness run
against `https://capewise-fd-dev.web.app` returned the **identical** 4 rendered / 3 not rendered split with
`root boundary fired: no` — so the three unmounted components are a session-availability property, not an
artifact of the local `dist/`. The gating is now readable in the router rather than inferred: `/app/map` itself
is mounted unguarded (`src/App.tsx:223`, which is why it was measurable anonymously at all), whereas the 3D
viewer lives behind `RequireAuth` (`src/App.tsx:239-248`). An anonymous pass therefore cannot reach
`CoreMapViewer(3D)` by construction. **Do not read either pass as evidence about those three conversions** —
positive guard evidence for them requires the fixture credential this task is blocked on.

**OPT-004 feasibility measured, not assumed (2026-10-08 09:49 SAST).** `uptime` on this 12-core host reported
`load average: 11.35, 13.37, 14.99` with 53 chrome/chromium processes live — the same contention band that
produced the contaminated first pass, so re-baselining at that moment would have reproduced the defect instead
of fixing it. OPT-004 stays open; **PROPOSED entry gate** for whoever runs it: 1-minute load average below
`nproc/4` (here: < 3.0) with zero non-harness browser processes, recorded in the run's OPT-001 provenance stamp
so the pass is self-attesting.

- [x] **Step 1 — prove the gap.** `/app/dashboard` anonymously renders the sign-in form; the harness records
  the landed path (`a11y-app-dashboard.json`), and the matrix now *skips* `"auth":"session"` rows with
  `skipReason: 'auth=session requires --profile'` rather than measuring a redirect.
- [x] **Step 2 — write the harness.** `scripts/qa/auth-session.mjs` (`--login` / `--verify`), reading
  `QA_AUTH_EMAIL` / `QA_AUTH_PASSWORD` from the environment, printing only paths and the landed pathname.
  `#email` / `#password` / `button[type=submit]` selectors confirmed against `SignInPage.tsx:261-278`.
  It **exits 3 without credentials and refuses to sign up**, because creating a fixture account writes a real
  `users/{uid}` document to the live `capewise-fd-dev` Firestore — prohibited by the audit's data-safety rule.
- [ ] **Step 3 — BLOCKED.** No `QA_AUTH_*` pair exists in the gitignored environment (checked: `.env` defines
  no `QA_`-prefixed name). Running `--login` today exits 3 by design. **Unblocking is an operator action:**
  provision a read-only fixture account and export the two variables. Nothing in this audit may invent it.
  **Operator-run unblock procedure (2026-10-09, `QDR-018`).** The credential must be supplied by the operator and
  must never be pasted into a chat, an issue, a commit or this document — the harness is deliberately
  credential-blind and prints only paths and the landed pathname.
  1. Add to the **gitignored** `.env` (or export in the shell): `QA_AUTH_EMAIL=<fixture address>`,
     `QA_AUTH_PASSWORD=<fixture secret>`. A dedicated QA fixture account is required; do not reuse a real user.
  2. Run locally: `node scripts/qa/auth-session.mjs --login` → writes `.qa/profile/` (IndexedDB holds the refresh
     token, which is why `storageState` is insufficient). Verify later with `--verify`, which needs no credential.
  3. Then run the authenticated matrix rows. `.qa/` is gitignored for exactly this reason — never stage it, and
     never copy the profile into `docs/performance/artifacts/`.
  4. **Do not** let the harness sign up instead: creating a fixture account writes a real Firestore profile, which
     is why `--login` exits 3 rather than improvising credentials.
- [ ] **Step 4** *(gated on Step 3)* `node scripts/qa/perf-matrix.mjs --tag baseline-auth --ids
  PAGE-010,PAGE-011,PAGE-015 --repeats 3 --profile .qa/profile` → first real baselines for those rows.
- [x] **Step 5** Secret hygiene: `.qa/` ignored (`git check-ignore -v .qa/auth.json .qa/profile` → both match
  `.gitignore:147`); the summary records `profile: '<persistent user-data-dir, not recorded>'` instead of a
  path; no credential is read into any artifact. `npm run security:scan` still to be run against the final diff.
**Regression risk** the fixture account must be read-only in effect: only GET-rendered surfaces are visited;
no save/bookmark/draw flows are exercised. **Rollback** delete `.qa/` (via the Trash safety gate, not bare
`rm`). **DoD** ≥3 authenticated rows have quiet-machine medians — **not met, blocked on the fixture.**


---

### OPT-004 · Re-baseline critical rows and publish variance

**Finding** PERF-000, 07 §4 · **Priority** P1 · **Complexity** S · **Status** In progress — the deployed matrix
**completed** for the first time (2026-10-08 13:50, 16 rows, `08` §7.4) and still produced **no publishable timing
median**, because the row-level 25 % rule was the wrong unit. Four harness steps shipped the same day (per-metric
`reliability`, `expectLanding` exemption for the probe route, `requestsByHost` in the summary, `layout-shifts`
capture); what remains is **one re-run with the corrected harness**, and the a11y-extraction contradiction in
`08` §7.4 must be resolved before any accessibility delta is claimed from these reports.
- [ ] `node scripts/qa/perf-matrix.mjs --routes docs/performance/artifacts/routes-deployed.json --tag baseline-v2
  --repeats 3 --require-landed 1 --quiet-timeout-ms 900000` on a quiet host (OPT-001 gate), covering every reachable
  route; `node scripts/qa/perf-extract.mjs`.
- [ ] Publish medians + spread into a new §2 of `08-LIGHTHOUSE-BASELINE.md` labelled `baseline-v2`, and
  **keep the n=1 table** marked as the contended first pass. Do not overwrite §2.
- [ ] Reject any row whose intra-route spread exceeds 25 % and record why (07 §2 targets depend on this).
**DoD** `08` has medians; `07`'s CURRENT column is replaced by numbers that repeat.

**Harness prerequisite — cleared 2026-10-08.** The first re-baseline attempt died at `PAGE-001 mobile run 2/3`
and `08` §7 originally told the next agent to "add a per-run catch", which was **wrong** — that catch already
existed and never fired. The real cause was a **detached** Lighthouse rejection, which Node 24 treats as fatal
(`08` §7.1 has the reproduction and the log evidence). Three guards now exist in `scripts/qa/perf-matrix.mjs`, each
verified separately: a recording `unhandledRejection` handler (mechanism probe: matrix completes, `detachedErrors`
populated, `exit=0`), a `--run-timeout-ms` wall-clock cap with explicit Chrome-handle kill (forced end-to-end:
matrix continued past every failed run, `MATRIX_EXIT=3`, summary still written), and per-row `wantedRuns` /
`failedRuns` / `short` accounting so a 1-of-3 median cannot masquerade as a 3-of-3 one. Rows with zero usable runs
are printed as `ERRORED … never table these`. **Residual, not hidden:** a run abandoned before Chrome finishes
launching is reaped by `runOne`'s own `finally`, not by the timeout path, and process-count drift on this shared
host was not attributable, so leak behaviour is **NOT MEASURED**.

**Target-identity prerequisite — cleared 2026-10-08 (a defect in this plan, not in the harness).** The Step 1
command above originally read `perf-matrix.mjs --tag baseline-v2 --repeats 3` with no `--routes`, so it took the
harness default `docs/performance/artifacts/routes.json` — and **all 8 rows of that file are
`http://127.0.0.1:4173/…`**, which `08` §1 classifies as the *secondary* reference target. `08` §2 and `07`'s CURRENT
column are the **deployed** target (`08` §2 heading; `artifacts-baseline/lh-page-001-*.json` `requestedUrl` =
`https://capewise-fd-dev.web.app/`). Had the pass completed, it would have replaced a deployed-subject column with
local-preview numbers — the exact "do not compare different conditions" error the campaign prohibits. Three attempts
were dispatched against the wrong subject before this was caught by reading `routes.json` rather than trusting §1.
**Correction inside the same hour this block was written:** it first claimed "no deploy was run, so deployed is still
the §2 build and repeatable." Measured, that is false — deployed CSS is `index-BTkAmk6g.css` and the freshly built
working tree emits **the same CSS hash**, so at least one deploy happened after §2 (the differing entry JS,
`index-OTJhu-kH.js` vs `index-ClF1zG3Y.js`, is consistent with the uncommitted OPT-034 edits). **Therefore
`baseline-v2` is not a repeat of §2's subject; it is the median baseline of the current deployed build,** and §2
stays the record of the 2026-10-07 build. The two must not be joined into one series. Evidence and the build-identity
row added to §1: `08` §7.2. Fix: the new
`routes-deployed.json` + `--require-landed 1`. Full evidence and the incidental secondary-target rows: `08` §7.2.
**Consequence for the other tasks:** every before/after row in `10`/`11` must state which matrix it came from; a
local-preview "after" may not be subtracted from a deployed "before".

**PROPOSED CHANGE — evidence reproducibility (measured 2026-10-08; not applied, awaiting a commit decision).**
Audited which of the files the reports cite actually exist in git:

| Set | In git? | Size | Should it be? |
|---|---|---|---|
| `artifacts-baseline/**` — the 22 LH reports §2 is built from | **0 files tracked** | 12 MB | the *derived* rows yes, the per-run JSONs no |
| `artifacts/{routes,routes-deployed,critical}.json` | untracked | 1.9 K + 2.3 K + 24 B | **yes** — they define the matrix and the critical-row set |
| `artifacts/diagnostics/{metrics,by-file}.tsv` | untracked | 4.2 K + 13 K | **yes** — §2/§3 and `07`'s CURRENT are read from these |
| `artifacts/site-wide-{baseline,after}-summary.json` | untracked | 9 K each | **yes** — `10`/`11` inputs |
| `artifacts/repro/*.mjs` (cls-attrib, cls-cause, meta-probe) | untracked | 3–4 K | **yes** — PERF-021's fix is attributed by them |
| `artifacts/diagnostics/a11y-*.json` | **27 tracked** | small | yes (already correct) |
| `lh-page-*.json` per-run reports | untracked | 0.8–1.0 MB each | **no** — enormous, redundant with the TSVs |

`git check-ignore` matches none of these, so the gap is not a policy — it is that the last commit added what was
staged, not what the conclusions depend on. The result is inverted: the campaign's headline metrics have no
git-resident evidence while a less load-bearing a11y dump does. A fresh clone cannot reproduce §2, cannot re-run the
matrix, and cannot check the critical-row list. **Recommend, in one commit when authorized:** `git add` the seven
small files in the "yes" rows above; add `docs/performance/artifacts/lh-page-*.json` and
`docs/performance/artifacts-baseline/lh-page-*.json` to `.gitignore` so a blanket `git add docs/performance` cannot
pull 25 MB (AGENTS.md §16: a new tracked surface needs its negation in the same commit). **Not done:** no staging,
no commit, no `.gitignore` edit — the standing instruction is no commits without explicit instruction, and a
gitignore entry that hides evidence is the kind of control change that needs a decision, not a convenience.

---

# Wave 1 — Accessibility correctness (no benchmark needed; axe is load-insensitive)

Every task here follows the same cycle: **failing axe assertion → edit → passing axe assertion →
`npm run build` → visual check at 360/768/1024/1350 → gates → commit (if authorized).**
Baseline the forbidden-rule counts first, on every public route, before editing anything:

```bash
# NOTE: `vite preview` binds ::1 only on this host, so use `localhost`, not `127.0.0.1`.
npx vite preview --outDir dist-a11y --port 4179 --strictPort &
node scripts/qa/a11y-assert.mjs --url http://localhost:4179/ \
  --forbid color-contrast,button-name,link-name,page-has-heading-one,target-size
node scripts/qa/a11y-assert.mjs --url http://localhost:4179/sources --forbid all
```

**Wave 1 baseline measured 2026-10-07 (axe-core 4.13.0, system Chrome 154, `dist-a11y` build of the
working tree; full tables in [03 §7](./03-ACCESSIBILITY-AUDIT.md)).** `label-content-name-mismatch` is
not in this list because removing the brand `aria-label` retired it — and replaced it with `link-name`.

| Route | Before (mobile / desktop nodes) | After | Status |
|---|---|---|---|
| `/` | 1 / 0 | **0 / 0** | **VALIDATED** (OPT-010 revised) |
| `/sign-in` | 2 / 1 | **0 / 0** | **VALIDATED** (OPT-010 + OPT-018 h1) |
| `/sign-up` | 5 / 4 | **0 / 0** | **VALIDATED** (OPT-016 fix, 2026-10-07) |
| `/sources` | 2 / 7 | **0 / 0** | **VALIDATED** (OPT-016 root-cause fix, 2026-10-08: the premature `*/` at `index.css:366` silenced the `.dark .public-editorial` re-pin; after the fix `/sources` measures 0/0 in BOTH themes, both viewports — see 03 §12.1) |
| `/register-tenant` | 3 / 4 | **0 / 0** | **VALIDATED** for color-contrast (OPT-016, 2026-10-08); sole residual `page-has-heading-one` (best-practice, OPT-018) |
| `/app/map` | 0 / 0 | 0 / 0 | **UNRESOLVED** — state-dependent panels may not have mounted; not a pass |
| `/app/dashboard` | 2 / 1 (measured on `/sign-in`) | — | blocked: OPT-003 fixture credential |

**OPT-011 is not in that table on purpose.** axe cannot see a missing focus reset, so counting violations
before/after would prove nothing. It is verified by behaviour instead — `scripts/qa/focus-route-assert.mjs`
fails on the pre-change build (`activeElement` stuck on `A`, exit 1) and passes on the current build
(`MAIN#main-content`, exit 0) for both mouse and keyboard activation; the axe re-run on that same build
confirmed no new rule family appeared. See [03 §9](./03-ACCESSIBILITY-AUDIT.md).

Gate output actually run: `npx tsc --noEmit` → 0;
`npx eslint --quiet` on the three edited source files and the three harness scripts → 0.

### OPT-010 · Brand link: remove the contradicting `aria-label`

**Finding** A11Y-001 (SC 2.5.3) · **P1** · **XS** · 6 routes · **Not started**
**Evidence** axe `label-content-name-mismatch` on `/`, `/sources`, `/app/map`; markup quoted at
`src/layouts/PublicLayout.tsx:64`.
**Change** delete the `aria-label` attribute from that `<Link>`; the visible subtree already names it.
Do **not** change the visible text.
- [ ] failing test: `--forbid label-content-name-mismatch` on `/` → expect ≥1 node, selector `a[href="/"]`.
- [ ] edit `PublicLayout.tsx:64` (re-read first); keep `to="/"`.
- [ ] re-run: expect the rule gone on all six public routes.
**Risk** none for SR semantics — but confirm the logo `<img>`/`<svg>` has no orphaned `alt` that becomes
the only name. **Rollback** restore the attribute.

### OPT-011 · Move focus to `<main>` on route change

**Finding** A11Y-002 (SC 2.4.3) · **P1** · **S** · **VALIDATED on public routes 2026-10-07; `/app/*` shipped but unverified**
**Evidence** `PublicLayout.tsx:129` and `AppLayout.tsx:357` both render `<main tabIndex={-1}>`; grep showed
no `.focus()` on location change anywhere in `src/`. Reproduced in the browser: see 03 §9.
**Files** `src/hooks/useRouteFocusReset.ts` (new), `src/layouts/PublicLayout.tsx`, `src/layouts/AppLayout.tsx`,
`scripts/qa/focus-route-assert.mjs` (new harness).

- [x] **failing test written and run first** — `scripts/qa/focus-route-assert.mjs` against the pre-change
  `dist/` build: `FAIL focus is NOT on #main-content after navigation (stuck on A)`, **exit 1** for both
  `--via mouse` and `--via key`. Reproduced exactly as the finding described.
- [x] implement — shipped code differs from the draft in this plan in five places, each for a reason:

| # | Draft in this plan | Shipped | Why |
|---|---|---|---|
| 1 | `import { useLocation } from 'react-router-dom'` | `from 'react-router'` | Both shells import the router from `'react-router'` and the repo carries **both** `react-router@8` and `react-router-dom@7`. A hook subscribing to the other copy's context never sees the location change, so the effect silently does nothing. |
| 2 | `sessionStorage.getItem('skipRouteFocusReset')` | `document.querySelector('[role=dialog],[role=alertdialog],[aria-modal=true]')` → skip | No global mutable flag to keep in sync. Also unnecessary for the palette: opening Cmd/Ctrl+K does not change `pathname`, so the effect cannot fire on open. The guard exists for the *other* case — a dialog open **across** a navigation (onboarding, `CadastreDataTableModal`). |
| 3 | `focus({ preventScroll: false })` | `preventScroll: true` | Verified there is **no** scroll restoration in either shell, so `false` would jump the viewport on every navigation with nothing compensating. The skip link stays the visible affordance (03 §4). |
| 4 | run on every `pathname` change | skip the first mount (`useRef`) | A deep link must not steal focus from the document on initial load — that moves the reader away from the address/heading the browser was about to announce and is the standard SPA focus-reset caveat. |
| 5 | ad-hoc Playwright assertion | committed harness with mouse **and** keyboard activation | 2.4.3 is a keyboard criterion; a click-only test proves the wrong thing. Harness also re-checks that Tab from the landmark advances (no trap). |

- [x] call it in both layouts; palette interaction re-examined (03 §5 test 5): **cannot fight on open**
  (no pathname change), guarded for dialog-across-navigation. **Not browser-verified on `/app/*`** — that
  needs the OPT-003 fixture credential, so the claim is limited to the public shell.

**Result** `/sign-in → /sources`: `document.activeElement` = **`MAIN#main-content`** (settled read) after both
mouse and keyboard activation, **exit 0**; `Tab` then advances to `INPUT#sources-search-input`, so the
landmark is a stopping point and not a trap. axe re-run (`--forbid all`, both viewports) shows **no new rule
family**: `/` 0/0, `/sign-in` 0/0, `/sources` 1/1 and `/sign-up` 1/3 — all remaining nodes are
`color-contrast`, which is A11Y-006/OPT-016 and not yet attempted. `tsc --noEmit` exit 0, `eslint --quiet`
exit 0. Full matrix in 03 §9.
**Risk** MEDIUM for UX (focus jump) — accepted and bounded by `preventScroll:true`; the alternative
(no reset) fails 2.4.3 for every keyboard/SR navigation. **Rollback** remove the two hook calls; the file is
inert on its own.

### OPT-012 · Announce signup/registration validation errors

**Finding** A11Y-007 (SC 3.3.1) · **P1** · **S** · `/sign-up` **VALIDATED**, `/register-tenant` code-verified only · 2026-10-07
**Evidence** `SignUpPage.tsx:204` and `RegisterTenantPage.tsx:187-192` render errors in a plain `<div>`;
`SignInPage.tsx:221-258` already uses `role="alert" aria-live="assertive"` — copy that shape.
- [ ] failing test: Playwright, submit empty → assert
  `page.locator('[role=alert]').count() > 0` and `aria-invalid="true"` on the first field. Expect FAIL.
- [ ] edit both error blocks to `<div role="alert" aria-live="assertive" id="signup-error" className="…">`
  (className unchanged) and add `aria-describedby="signup-error" aria-invalid={!!error}` on the inputs the
  error refers to; focus the first invalid field in the handler.
- [ ] re-run: expect PASS, and axe `button-name`/`label` families unchanged.
- [x] **deviation the plan did not anticipate**: the failing test cannot submit *empty*. HTML `required`
  blocks submission before React sees it, so no error state is ever reached and the assertion would
  pass/fail on the wrong thing. The harness fills both passwords with different values instead, which
  is the shortest path to a rendered client-side error without touching the network.
- [x] **deviation**: `aria-invalid`/`aria-describedby` are driven by a new `errorField` state
  (`'email' | 'confirmPassword' | null`) rather than `!!error`, because the single form-level message
  refers to a *different* field depending on the branch. Blanket `!!error` would have marked all three
  fields invalid for a password mismatch.
- [x] `/register-tenant` received the identical edit (live region, `#tenantName` association, focus on
  failed submit) but the harness **SKIPs** it: an anonymous visitor gets no submit control, so no pass
  is claimed. First axe measurement of that page: `page-has-heading-one` at both viewports (still open,
  belongs to OPT-018).

**Result** `scripts/qa/form-error-assert.mjs`: pre-change build **3 FAIL / exit 1** ("nothing was
announced", "aria-invalid fields: none", focus stuck on `BUTTON`) → current build **3 PASS / exit 0**
("Passwords do not match.", `confirmPassword`, `INPUT#confirmPassword`). axe re-run shows `/sign-up`
unchanged at `color-contrast:3` ×2 and no new rule family. Full evidence: 03 §10.
**Risk** XS-to-S: purely additive attributes plus two `focus()` calls inside existing error branches.
**Rollback** revert the attributes and the `errorField` state.

### OPT-013 · Search field focus indicator + combobox semantics

**Finding** A11Y-004 (4.1.2, 2.4.7) · **P1** · **M** · every `/app/*` route · **BLOCKED on OPT-003**
**Blocking reason (2026-10-07):** `OmniSearchPalette` is mounted only at `AppLayout.tsx:264` (and via the
deprecated `MapPage`/`AlgoliaFloatingSearch`/`GooglePlacesAutocomplete` shims, all under `/app/*`) — no
public route renders it, and it consumes `useAuth`/`useProfile`/`useToast`. Without the read-only auth
fixture there is no browser surface on which to observe the missing ring or to prove the new combobox
semantics did not break open/close/Enter/Escape. Wave 1 therefore proceeded with the publicly measurable
item (OPT-016, also blocked, see below) rather than shipping unverifiable a11y attributes.
**Evidence** `OmniSearchPalette.tsx:980` sets `focus:ring-0`/`outline-none` with no `focus-within`;
`:952-968` arrow handling without `aria-activedescendant`; rows `:1094/:1114/:1169` unroled.
- [ ] failing test: axe `--forbid` is not enough (axe does not see a missing visual ring). Use Playwright:
  focus the input, read `getComputedStyle(el).outlineStyle !== 'none' || boxShadow !== 'none'`; expect FAIL.
- [ ] fix the ring: replace `focus:ring-0` with
  `focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring` (the token used by
  neighbours; `index.css:115,205,277`).
- [ ] fix semantics: add `role="combobox" aria-expanded={open} aria-controls={listId}
  aria-activedescendant={activeOptionId}` on the input, `role="listbox"` on the result container and
  `id`+`role="option"` per row (`activeOptionId` = the row index already tracked in `selectedIndex`).
**Risk** M — this is the app's primary interaction surface; test open/close/Enter/Escape and MS+NVDA if
available. **Rollback** revert attributes (behaviour unchanged).

### OPT-014 · Onboarding step dots: 44 px touch targets
### CLS-REG-001 (implementation-found regression) · `/sources` ambient layer re-anchored · **VALIDATED**

**Discovered during** Wave 1 verification, not during the audit: the `11` scorecard recorded
`/sources` CLS **0.001 → 0.910 desktop / 0.823 mobile**, i.e. the earlier optimization pass made this
page worse.
**Root cause (measured, `PerformanceObserver` shift attribution + computed-style snapshot).**
`SourcesPage.tsx:129` passed `absolute inset-0` into `WebGLBackground`, whose own root class is
`fixed inset-0 … z-[-1]` (`WebGLBackground.tsx:68`). `cn()` = tailwind-merge, so the caller won the
`position` conflict and re-anchored a **5,837 px-tall** decorative layer to the scrolling page shell
(`div.bg-surface-950.min-h-full.pb-32`, `position: relative`) instead of the viewport. When the header
finished laying out, that shell's top moved `y: 0 → 142`, so the whole-page layer moved with it: one
shift entry of **0.8448** at 654 ms (impact fraction ≈ full viewport).
**Fix (5-line diff, one file).** Pass only the paint overrides and keep the component's own viewport
anchor: `<WebGLBackground className="pointer-events-none opacity-25 mix-blend-overlay" />`, with a
comment recording why `absolute inset-0` must not be re-added.
**Result (same conditions as the failing measurement: production build, `vite preview`, system Chrome,
unthrottled local, 6 s settle).**

| Viewport | Before fix | After fix | Target |
|---|---|---|---|
| desktop 1350×900 | 0.910 (Lighthouse) / **0.8574** (this probe) | **0.0015** | ≤ 0.10 ✅ |
| mobile 412×915 | 0.823 (Lighthouse) / **0.8574** (this probe) | **0.1125** after this task, **0.0125**
| ≤ 0.10 ✅ only after CLS-REG-002 below |

Remaining mobile shift was one **0.100** entry — this task did **not** fully close `/sources` CLS;
CLS-REG-002 immediately below finished it. (An earlier note here said the owner was unidentified; it
was identified on the next pass, and `DataStatusBanner` was correctly ruled out.)
**Accessibility re-check (`--forbid all`, settle 6000):** `/sources` = 1 rule / **7 nodes**, all
`color-contrast`; no new rule family → no a11y regression from this fix. The count moved 1 → 7 purely
because a longer settle lets the data-loaded banner/badges render, which confirms the A11Y-006 scope note
below: node counts on this route are settle-dependent and must be quoted with the settle value.
**Follow-up CLS-REG-002 (same file family, found by finishing the attribution).** After CLS-REG-001 the
mobile residual was one **0.100** entry at 966 ms whose source chain read
`div[absolute inset-0 bg-[url(data:svg)]] << div[fixed inset-0 overflow-hidden bg-gradient-to-b …] <<
div[bg-surface-950 min-h-full pb-32 relative]`, i.e. the grain layer inside `WebGLBackground` moved
`y: 92 → 0`. Cause in code: `WebGLBackground` picks its subtree by tier (`:64` mobile/low-GPU/reduced-motion
returns a flat gradient, `:75` returns the blob stack) but derived `isMobile`/`isLowGPU` from
`useState(false)` + `useEffect` — so **every mobile viewport first painted the desktop subtree and swapped
branches after mount**. Fix: evaluate both at render time (`useState(() => …)`) and keep only the resize
listener in the effect. Measured after: mobile **0.0125**, desktop **0.0015**; `/sign-in` control
0.0026 / 0.0011 (clean before and after). axe `/sources --forbid all --settle 6000`: 1 rule, **2** nodes total (mobile 1 / desktop 1), still
only `color-contrast` → no new violation family, so no accessibility regression in kind. **But the drop
from 7 nodes to 2 is not explained by this task** — changing which branch renders first also changes
which surfaces are painted when axe runs, so the count is a measurement-condition change, not a fix.
Treat the `/sources` contrast scope as still requiring the data-loaded re-derivation in OPT-016; do not
read 2 as "7 fixed".
**Rollback** restore the effect-derived flags. **Note on diff hygiene:** `WebGLBackground.tsx` was already
modified in the working tree before this edit (a concurrent pass added the `aria-hidden` attributes and
left trailing whitespace at `:91-92`), so `git diff --stat` for that file over-reports this change; what
belongs to CLS-REG-002 is the two state initializers, the trimmed effect, and the CHANGE NOTES entry.
**Gates** `tsc` 0 · `eslint` 0 (whole `src/`) · `test:quality` 40/0 · `npm run build` ok.


**Finding** A11Y-005 (2.5.8 AA) · **P1** · **XS** · `/app/map` (+ wherever `OnboardingFlow` mounts) · **Not started**
**Evidence** 3 failing nodes on **both** form factors; markup `OnboardingFlow.tsx:288-297`
(`h-2 w-6` / `h-2 w-2`).
- [ ] failing test: `--forbid target-size` on `/app/map` → expect 3 nodes.
- [ ] edit: button becomes `className="flex min-h-[44px] min-w-[44px] items-center justify-center"` and
  the existing pill classes move onto an inner `<span aria-hidden="true">…</span>`; keep
  `aria-label={`Go to step ${idx+1}`}` on the button.
- [ ] re-run → expect the 3 nodes gone; verify visually the row height did not grow.
**Risk** layout only; check on 360 px width.

### OPT-015 · Named controls on the map HUD, panel and offline banner

**Findings** A11Y-008, A11Y-009, A11Y-010 (4.1.2, 2.1.1, 2.4.6, 2.5.3, 2.5.8) · **P1** · **M** · **Not started**
**Evidence** `MapPage.tsx:7184-7189` (unnamed 12 px close `<X>`); `LayerPanel.tsx:645-655`
(div-with-onClick) and `:656-659` (`"Hide layer"` with the name in a sibling, while `:157` already does
`Toggle visibility for ${name}`); `DockedHUDToolbar.tsx:501`, `UnifiedMapControlStack.tsx:500,425`.
- [ ] **Latent-state test first** — these do not appear in a default run. Force the state: set
  `cctServerOffline` true (component test or a query param if one exists), then axe `--forbid
  button-name,target-size`. Record the count **before** the edit; if you cannot force the state, write a
  focused component test instead and say so in the task record.
- [ ] edits: `aria-label="Dismiss warning"` + 44 px hit area on `:7184`; `aria-label={…Toggle visibility
  for ${layer.name}}` at `:659`; convert the `:645` row `<div onClick>` to a `<button>` (or attach the
  action to an existing focusable control) preserving the click target; append an `sr-only` span carrying
  the visible glyph text (`AI Query`, `2D`, `0/5000`) inside each HUD button rather than shortening the
  `aria-label`.
- [ ] re-run the forced-state assertion → 0 nodes; run the default-state assertion → unchanged; run the
  repo's existing map composition spec `npx playwright test e2e-verification/map-workstation-composition.spec.ts`
  (specs exist in `e2e-verification/`; there is no root config — pass the file path directly) to prove the
  HUD still mounts.
**Risk** M — `MapPage.tsx` is a 7,210-line megafile with concurrent edits in flight. Keep the diff to
attribute/element changes; no restructuring.

### OPT-016 · `/sources` contrast — **dark-theme only: 104 nodes `/sources` desktop, 120 across three public routes** (was "10 failures"; the "203 nodes" figure published on 2026-10-07 is withdrawn — see Correction 2 and 03 §11.1)

**Finding** A11Y-006 (1.4.3 AA) · **P1** · **M** · **PARTIALLY FIXED 2026-10-07 (detail in 03 §12)**
**Evidence** `lh-page-005-mobile.json` 10 nodes 1.36/2.89/3.55/3.72/3.88/4.21:1; offenders
`DataStatusBanner.tsx:188,212-215,233,237`, `ProvenanceCard.tsx:80`, `SourceBadge.tsx:56,65,73,81`;
assumed cause was `index.css:373` re-pinning `surface-*` for `.dark main.bg-surface-950` **on landing only**.

**Correction (2026-10-07, live-DOM measurement, not code reading).** The planned deciding experiment was
run: axe 4.13.0 executed with `runOnly: color-contrast` against the preview build, reading each failing
node's computed `fgColor`/`bgColor`/ratio (probe kept in session scratch, `.qa/`, never committed).

| Node | Measured fg | Measured bg | Ratio | Needed |
|---|---|---|---|---|
| `/sign-up` "Identity Sync" (`:231`) | `#64748b` | `#0d1528` | **3.82:1** | 4.5 (10 px bold → no large-text exemption) |
| `/sign-up` "Verified Endpoints" (`:270`) | `#475569` | `#0c1223` | **2.46:1** | 4.5 |
| `/sign-up` "Register Organization" (`:284`) | `#6d717b` (inherited) | `#0c1223` | **3.81:1** | 4.5 |
| `/sources` palette button (`dark:border-surface-700`) | `#e2e8f0` | `#f8fafc` | **1.17:1** | 4.5 |

`#64748b` and `#475569` are the **`:root` (light-branch) slate values**, and `index.css:260` shows the
`.dark` branch maps `--surface-500: #b5b2a6` / `--surface-600: #cecbc0` — i.e. these labels resolved to
their *light-mode* colors while sitting on hard-coded dark-navy containers. So the failures are **not**
caused by the missing landing re-pin: applying that re-pin wider would change nothing for them, because
the re-pin block (`:374+`) contains the same light-branch ramp. **[SUPERSEDED 2026-10-08 — see Correction 2
at the end of this section: the pin block sets `--surface-950: #020617`, which is precisely the value the
failing containers need, so a broader selector *would* change these colors.]** The mechanism is the one AGENTS.md §7
warns about from the other side — **light-branch text tokens paired with hard-coded dark surfaces** (and
in the `/sources` case a light-branch `text-surface-200`-ish color on a light-branch `bg-surface-50`
container, which is why that pair is nearly invisible at 1.17:1).

Consequence for the plan: the checkbox "run it with `.dark` forced" would have produced a *false*
decision, because forcing `.dark` on the shell changes tokens these elements do not consume.
- [x] deciding experiment run (table above) — outcome: **neither** of the two pre-registered fixes is
  correct as written.
- [x] re-scoped fix: per-component token pairs, not a global re-pin — **partially shipped 2026-10-07**:
  `/sign-up` `:231` `text-surface-500`→`400`, `:270` `text-surface-600`→`400`, `:284` `text-white/40`→
  `/60`, plus `ConnectionDashboard.tsx` `dark:text-surface-700` (4 nodes). Verified: `node
  scripts/qa/a11y-assert.mjs --url …/sign-up --forbid all` → **0 rules / 0 nodes, forbidden hits 0,
  exit 0** on mobile *and* desktop (3 clean runs). Full evidence: [03 §12](./03-ACCESSIBILITY-AUDIT.md).
- [ ] remaining 5-route × 2-theme before/after matrix (`/`, `/sign-in`, `/sign-up`, `/sources`,
  `/app/map` × light/dark) with `scripts/qa/a11y-assert.mjs --forbid color-contrast` — **NOT RUN**;
  the shipped fix was scoped to `/sign-up` + `ConnectionDashboard` and verified on `/sign-up` only.
- [x] `/sources` data-loaded baseline reproduced — **measured 2026-10-07**: once external-source cards
  render, axe fails **6 color-contrast nodes** (SourceBadge emerald/cyan/amber badges and the
  `deeds.gov.za` / `property24.com` links at `text-rose-300`, all inside the `opacity-60 grayscale`
  cards at `SourcesPage.tsx:426`); pre-data-load runs pass 0/0. Counts are render- and settle-dependent
  (`--settle 2500` vs `6000`; desktop fails in some runs, passes in others). Pre-existing A11Y-006-class
  baseline — **not** a regression from the fix above (`SourceBadge.tsx` untouched). Residual fix scope
  still to be derived from a data-loaded run.
- [ ] both-themes screenshot pass for the shipped token re-pointing (`/sign-up` + connection card).
- [ ] replace `dark:text-cyan-300` with a token — **still present in 4 files**: `OmniSearchPalette.tsx:1268`,
  `DataStatusBanner.tsx:233`, `FloodWaterTableRiskCard.tsx:184`, `RightDetailDrawer.tsx:1211`.
**Risk** M — touches the token contract (AGENTS.md §7); a wrong shade silently regresses the *other*
theme, which axe-in-one-theme will not catch. Escalate if the honest fix requires a new token rather than
re-pointing an existing one. **Status (2026-10-07):** 4 of the measured nodes fixed and verified 0/0 on
`/sign-up`; the 5-route × 2-theme matrix, the `/sources` data-loaded fix, and the `dark:text-cyan-300`
replacement remain open. Residual offenders: `OmniSearchPalette.tsx:1268`, `DataStatusBanner.tsx:233`,
`FloodWaterTableRiskCard.tsx:184`, `RightDetailDrawer.tsx:1211`.
- [ ] implement the remaining fixes using existing tokens only (`primary-*`, `surface-50…900`, `state-*`) —
  never a raw hex. **Do not** widen the re-pin into
  `index.css` in a way that changes `/app/*` surfaces: verify with
  `node scripts/qa/a11y-assert.mjs --url …/app/map --forbid color-contrast` before and after.
- [ ] re-run → expect 0 on `/sources` in the data-loaded state and unchanged on `/app/map`; screenshot
  `/sources` in both themes.

**Correction 2 (2026-10-08) — the controlling variable is THEME, the re-pin is dead CSS, and "203 nodes" is withdrawn.**

Re-running the assertion across themes on the same preview build (system Chrome, axe 4.13.0) disproved both
the magnitude and the mechanism recorded above:

| seeded theme | `/` | `/sources` | `/sign-up` | `/sign-in` | `/register-tenant` | `/app/map` |
|---|---|---|---|---|---|---|
| `--theme light` | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 1 |
| `--theme dark` | 30 / 25 | 9 / **104** | 11 / 12 | 2 / 3 | 3 / 4 | 10 / 21 |

(mobile / desktop `color-contrast` nodes, from the stored `a11y-*.json` corpus in
`docs/performance/artifacts/diagnostics/`, key path `viewports.<vp>.byRule[].nodeCount`). Unseeded runs
resolve to the host `prefers-color-scheme` and ranged 0–7, so they are not a measurement state.

Measured pairs (`contrast-probe.mjs --theme dark --viewport desktop --settle 8000`, three public routes,
**120 nodes** total: `/sources` 104, `/sign-up` 12, `/register-tenant` 4):
`#ffffff` on `#faf9f4` **1.05:1** (card `h3.text-white`, ×14), `#fcfcfb` on `#f8f7f4` **1.04:1** (worst
contrast measured anywhere in this audit, replacing the previously published 1.17:1), `#ffffff` on
`#f9f8f3` **1.06:1**, `#00d492` on `#ffffff` **1.93:1**, `#ffa1ad` on `#f9f7f2` ≈1.9:1.

Root cause: `.dark` inverts the ramp (`index.css:269-270`, `--surface-950: #ffffff`), and the landing guard
`index.css:373` (`.dark main[class*="bg-surface-950"]`) was supposed to restore the navy ramp for these
roots — but **no element in the app matches it**: `PublicLayout.tsx:138` is the public `<main>` with class
`flex-1 flex flex-col`, `App.tsx:133` uses `bg-surface-50`, `AppLayout.tsx:363` uses `bg-surface-100`, and
the pages carrying `bg-surface-950` are `<div>`s by deliberate accessibility choice
(`Landing.tsx:81-82`: nesting `<main>` inside `PublicLayout`'s confuses AT navigation). The guard is dead
CSS, so a11y markup change silently un-protected the color contract. Full detail: [03 §11.1](./03-ACCESSIBILITY-AUDIT.md).

Consequences for this task:
- Scope is the **dark** theme, and it is bigger than "10 nodes": 120 measured nodes over three public
  routes in one pass.
- Two candidate fixes, both now concrete: (a) repair the guard so it actually reaches the dark-editorial
  page roots (explicit class hook rather than a `main[...]` selector), or (b) stop hardcoding light text
  (`text-white`, `text-rose-400`, `text-emerald-400`, `text-cyan-400`) in those components. (a) is the
  smaller change and matches the guard's documented intent.
- Gate command for any before/after: `node scripts/qa/a11y-assert.mjs --url <preview>/sources --forbid
  color-contrast --theme dark --settle 8000` (expect 104 → 0) **and** `--theme light` in the same pass
  (must stay 0). A single-theme run cannot judge this fix — and `contrast-probe.mjs` gained `--theme` in
  this pass precisely because a probe that cannot pin the theme cannot attribute its own output.
- A trial of fix (a) was applied and **reverted** on 2026-10-07 under the campaign's no-code directive;
  it is unmeasured. The implementation-ready version of this fix is a planning artifact, not shipped work.
- **Withdrawn:** the "203 nodes / mobile 0 because the catalogue had not populated" claim from the earlier
  note. No stored artifact contains a 203-node run and its theme was never recorded; at settle 12000 both
  viewports render 17 cards yet report 0 nodes, so population was never the variable.

### OPT-017 · Replace the six hand-rolled overlays with the existing Radix primitives

**Finding** A11Y-003 (2.4.3, 4.1.2) — GuidedTour is P0 on `/app/map` · **P1** · **L** · **Not started**
**Evidence** zero focus-trap implementations in `src/` and no trap dependency; `GuidedTour.tsx:121`
(`fixed inset-0`, no role/`aria-modal`/Escape, auto-opens 1500 ms after mount via `:87-95` +
`MapPage.tsx:6630`); `OnboardingModal.tsx:150` (mounted for all `/app/*` at `AppLayout.tsx:155`, no
Escape); `OnboardingFlow.tsx:143-147` (dialog semantics but no trap); `OmniSearchPalette.tsx:931-935`;
`WorkspacePanelLayout.tsx:476,505,534`. Correct references: `ui/Dialog.tsx:76-88`, `ui/Drawer.tsx:71-86`,
`ui/Sheet.tsx:85-98`.
**Do it in five sub-commits, one overlay at a time** (each independently revertable):
- [ ] 1. GuidedTour → `Dialog`: add `role="dialog" aria-modal="true"` via the primitive, Escape close,
  initial focus on the primary action, focus restored to the launcher. **Also stop auto-opening on load**:
  gate behind a user-visible trigger or a one-time `localStorage` acknowledgement — a full-screen takeover
  appearing mid-page-load with no announcement is itself the P0. Record the product consequence in the
  task record and flag it for the owner; if the owner requires the auto-open, the announcement + Escape
  path is the mitigation.
- [ ] 2. OnboardingModal, 3. OnboardingFlow, 4. OmniSearchPalette container, 5. the three
  `WorkspacePanelLayout` slide-overs → `Drawer`/`Sheet`.
- [ ] after each: `node scripts/qa/a11y-assert.mjs --url …/app/map --forbid focus-trap-required` is not an
  axe rule — so the test is the Playwright Tab-walk: open the overlay, press Tab 15×, assert
  `document.activeElement` stays inside the overlay root, press Escape, assert it closes and focus returns
  to the launcher. Record pass/fail per overlay.
**Risk** M-H: these are the onboarding and search surfaces; visual parity must be checked at 360/768.
**Rollback** per-overlay revert.

### OPT-018 · Semantics batch (state, current-page, live regions, headings, decorative canvas)

**Findings** A11Y-011 (1.4.1/4.1.2 chips), A11Y-012 (4.1.3 toast `type`), A11Y-013 (aria-current + locked
nav), A11Y-014 (global `prefers-reduced-motion`), A11Y-015 (`WebGLBackground` `aria-hidden`), A11Y-016
(map toast live region), A11Y-017 (search trigger ring), A11Y-018 (context menu role), A11Y-019 (`h1` on
auth pages), A11Y-020 (submit button name while loading) · **P2/P3** · **M** · **Not started**
Grouped as one task because each is 1–4 attributes and they share one verification pass; split the commit
per file so a reviewer can reject one.
- [ ] per-file edits, all additive: `OmniSearchPalette.tsx:1021-1069` `aria-pressed`; `Toaster.tsx:46`
  `type={…'prominent'…}`; `CollapsibleSidebar.tsx:350-361` `aria-current="page"` + locked items as
  `aria-disabled` buttons + `aria-hidden` on `<Lock>`; `index.css` reduced-motion block
  (`*,*::before,*::after{animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important}`
  inside `@media (prefers-reduced-motion: reduce)`) — **verify the header/skeleton spinners still read as
  loading** via `role="status"` labels that already exist (`Skeleton.tsx:44-45`), because a 0.01 ms spin
  removes the motion cue but not the announcement; `WebGLBackground.tsx:96,104` `aria-hidden="true"`;
  `MapPage.tsx:7172` `role="status" aria-live="polite"`; `MapPage.tsx:3793` focus-visible ring;
  `MapPage.tsx:7100-7160` `role="menu"` + `aria-label="Map actions"`; promote `<h2>` → `<h1>` at
  `SignInPage.tsx:208`, `SignUpPage.tsx:146`, `RegisterTenantPage.tsx:121` (class-driven size stays);
  `RegisterTenantPage.tsx:199-206` keep the label + `<span className="sr-only">Registering…</span>` and
  `aria-hidden="true"` on the spinner, or switch to `<Button loading>` which already sets `aria-busy`
  (`ui/Button.tsx:81`).
- [ ] verification: `node scripts/qa/a11y-assert.mjs` per public route with `--forbid
  label-heading-group,heading-order` (axe 4.x names vary — assert `heading-order` only), then a full
  `node scripts/qa/axe-diag.mjs` run (existing tool, `BASE_URL=http://127.0.0.1:4173`) before/after to
  prove no new violation family appeared.
**Risk** S, except the reduced-motion block: it is global. Check the map loading spinner and drawer
transitions by eye at 360/1350 before calling it done.

---

# Wave 2 — Bundle architecture (measure each change alone)

### OPT-020 · Instrumented diagnostic build (no product change)

**Findings** PERF-018, 02 §2 (identity of `es-*.js`) · **P1 (unblocks 3 decisions)** · **S** · **Not started**
- [ ] `npx vite build --outDir dist-perf-diag --sourcemap` then read the `es-D5UBpnFD.js.map` `sources`
  array with `node -e "console.log(JSON.parse(require('fs').readFileSync('dist-perf-diag/assets/es-D5UBpnFD.js.map','utf8')).sources.slice(0,25))"`
  → names the packages behind the 433,067-byte chunk. Record in 02 §2.
- [ ] Same build, compare `dist-perf-diag/assets/index-*.css` byte count against the current 328,588. Then
  temporarily add to `src/index.css` after `@import "tailwindcss"`:
  `@source "./"; @source not "../dist-perf"; @source not "../dist-perf-diag"; @source not "../docs";`
  rebuild and diff the CSS size. **Revert the edit afterwards** — this task proves or kills PERF-018; it
  does not ship it. `.gitignore:7` ignores `dist/` but not `dist-perf/`, and `:82` force-un-ignores
  `!docs/**/*.md`, which is the mechanism under test.
- [ ] DoD: 02 §2 has a named chunk, and 06 PERF-018 is either PROVEN (size drops) or REFUTED (size
  unchanged) with the numbers.

### OPT-021 · Take the Firebase graph out of the public boot path

**Finding** PERF-001 · **P1** · **L** · **Status** Not started · **Depends on** OPT-001, OPT-004
**Evidence** `/sign-in` 513 kB JS / 195 kB unexecuted; `vendor-firebase` 159 kB brotli preloaded on every
route (`dist/index.html:104-113`); chain `App.tsx:70 → AuthContext.tsx:66,69 → lib/firebase.ts:63-66`,
with import-time `firebase.ts:99 initializeAuth()`, `:155 initializeFirestore()`, `:156 getStorage()`;
`AuditService.ts:40` and `useProjects.ts:52 → firestoreRetry` reach it too.
**Change** (2 sub-commits) —
(a) `lib/firebase.ts`: convert the three initialised singletons to memoised lazy getters that
`await import('firebase/auth')` / `'firebase/firestore'` / `'firebase/storage'` on first use, preserving
every existing exported **name** so no call site changes;
(b) `AuthContext.tsx`/`AuditService.ts`/`useProjects.ts`: import the getters, not eagerly-created objects,
and confirm the public tree never triggers them before an interaction.
**Expected** initial JS on `/` and `/sign-in` 513 kB → toward the 200 kB ceiling (07); measurable by
`totalKB`/`jsKB` in `metrics.tsv` **without** a quiet machine (payload is load-insensitive), then TBT/TTI
confirmation behind the gate.
**Regression risk HIGH — this is the authorization triangle's client half.** Constraints:
`AuthContext.tsx:178-194` already defers the auth listener off `/app/*` via `requestIdleCallback`; that
defer must not become a *render-before-claims* path. `AppLayout.tsx:112-124`'s early-return auth gate and
`RequireAuth.tsx:71` / `TenantAuthGuard.tsx:74` must behave identically.
**Tests required** the repo's authorization/isolation suite (25 tests, exists but is **not wired to any
npm script** — run it directly, e.g. `npx tsx <the authorization test file>`; locate it with
`git ls-files | rg -i 'authoriz|isolat'`), `npm run test:quality`, plus:
`node scripts/qa/a11y-assert.mjs --url …/sign-in` unchanged, and OPT-002-guarded matrix rows for
PAGE-002/001/005.
**Rollback** revert sub-commit (b) then (a); each is independent.
**DoD** `/sign-in` initial JS < 300 kB measured, zero authorization-test regressions, no a11y/SEO delta.

### OPT-022 · Split the turf bucket and use subpath imports

**Finding** PERF-016 · **P2** · **M** · **Not started**
**Evidence** `vite.config.ts:130-135` buckets every id containing `/@turf/` (priority pin `:211`) so
`LandingMiniMap.tsx:54-55` (`@turf/helpers`, `@turf/circle`) pulls 372 kB / 78 kB brotli onto `/` — 77 kB
of it measured unexecuted; `MapPage.tsx:336-353,355` imports the `@turf/turf` barrel and rebuilds the
namespace object.
**Change** (a) remove the `@turf` pin and give `@turf/circle`+`@turf/helpers` their own group; (b) replace
the barrel import in `MapPage.tsx` with the 17 subpath packages already declared.
**Risk** chunk-hash churn (fine: `/assets/** immutable`) and a real possibility of *more* small requests —
measure request count too. **DoD** `/` JS drops by the turf delta with `reqCount` within the 07 budget.

### OPT-023 · Landing hero: decide, then reserve space

**Findings** PERF-002, PERF-003, PERF-006 · **P1** · **M** · **Not started** · **Needs owner decision**
**Evidence** `HeroSection.tsx:127-138` scene decision; `:130` returns `"fallback"` under `max-width:767px`;
`TerrainHeroMap.tsx:62-64` static `import * as maplibregl` + CSS + config → `vendor-gis` 231 kB brotli and
285 third-party tile requests on `/` desktop (335 total requests vs 42 mobile); CLS 0.258 with the shell
`<div class="relative z-[2] flex min-h-screen flex-col">` as the shifting node; ≥10
`InvalidStateError: The source image could not be decoded` console errors on `/` desktop only.
**Corrected 2026-10-08 by three deployed repeats (`08` §7.3): the desktop request count is not 335, it is
778 / 912 / 997 (median 912, third-party 743 / 877 / 962) — a 28.1 % intra-route spread, which fails OPT-004's own
25 % rule, so the desktop row is rejected as a budget input. Mobile is exactly 44/44/44 with third-party
16/16/16, i.e. the fan-out appears only where the hero map mounts. Every benefit figure below that quotes "285
requests" understates the desktop cost by 2.7–3.5× (778–997 ÷ 285); one quoting "335 total" understates it by
2.3–3.0× (778–997 ÷ 335). The two stale numbers are different quantities — 285 was Esri + `demotiles` tile
requests only, 335 was all requests — so each comparison must name its denominator.**
- [ ] **Step 0 — prove the console hypothesis before touching anything:** run the preview at a mobile
  viewport (hero = fallback) and at desktop (hero = map) and diff the `errors-in-console` list. If the
  `InvalidStateError` appears only with the hero, PERF-006 is attributed to the hero.
- [ ] **Step 1 — decision record for the owner**, three options with measured cost: (i) keep live map,
  self-host style/glyphs/sprite (then OPT-024) and accept the payload; (ii) pre-render a static hero
  visual + `rel=prefetch` the chunk on idle; (iii) hero = existing `ReducedMotionFallback` visual for all
  viewports. **Recommend (ii)** — it preserves the brand motion story while removing 285 requests and
  231 kB brotli from first paint.
**Re-measured 2026-10-07 (shift attribution, current build).** `/` desktop CLS = **0.2714**,
`/` mobile = **0.0104** — so this defect is **desktop-only**, which is why the `11` scorecard shows
PAGE-001 desktop 0.258 → 0.254 (untouched) while mobile looked fine. One entry carries it:
**0.2696 at 2119 ms** on `div[relative z-[2] flex min-h-screen flex-col]` = `HeroSection.tsx:298`,
moving `y: 81 → 481` inside `section[relative min-h-screen w-full overflow-hidden bg-surface-950]`,
with the sibling `p[mb-8 max-w-xl … text-surface-200]` reporting `previousRect.height = 0` at
`y: 658 → 0`. Reading: the hero column is not laid out to its final height until the scene decision
commits ~2.1 s in, then the copy reflows and pushes the document 400 px. The plan's predicted shifting
node ("`<div class="relative z-[2] flex min-h-screen flex-col">`") is confirmed exactly.
**Superseded 2026-10-07 (later same day) — root cause was wrong and the fix is shipped (see 06 §PERF-021).** The hero
column was never under-sized: a second attribution pass (`.qa/cls-attrib.mjs`, unambiguous
`prev`/`next` rects) showed the shifting node moving **down** 400 px with its bottom pinned at the
viewport edge by the section's `overflow-hidden` — the signature of something *entering the flow above
it*, not of a reflowing paragraph. The cause is MapLibre: `TerrainHeroMap.tsx:581` renders the map
container as `absolute inset-0`, MapLibre adds `.maplibregl-map` to that element, and
`.maplibregl-map{position:relative;overflow:hidden}` ships in the **lazy `vendor-gis` CSS chunk**
(`dist/assets/vendor-gis-*.css`), which is injected ~0.8 s after first paint with the same specificity
as Tailwind's `.absolute`. The container flips from backdrop to in-flow block and the hero copy drops
400 px. Fixed in `TerrainHeroMap.tsx` by pinning the layout contract with `absolute!`
(emits `position:absolute!important`); `HeroSection.tsx` was **not** touched, so the §18.4 collision
that held this item is moot. Measured, production build, 3 runs per viewport, 6 s settle:

| viewport | before | after | Δ |
|---|---|---|---|
| 1350x900 | 0.2707 (0.2696 in one entry) | **median 0.0077**, range 0.0027–0.0080, n=8 | −97.1% (median) |
| 412x915  | 0.0104 (n=1 pre-fix) | **median 0.0104**, range 0.0069–0.0140, n=6 | within noise — defect was desktop-only |

Residual after the fix is a webfont metric swap (desktop −6 px, mobile −26 px on the hero copy at
~1.5-1.8 s), **not** this task. Its run-to-run presence is what
produces the ranges above (the swap sometimes lands outside the 6 s settle window) — the earlier
"variance 0" note in this record was wrong and is corrected here: 8 desktop runs were never identical. Regression evidence:

**Correction 2026-10-08 — this residual was pointing at a task that does not own it.** The sentence above
first read "which is the OPT-024/`size-adjust` work item". OPT-024 (`:808`) is *self-host MapLibre glyph and
sprite assets from `demotiles.maplibre.org`* — map label glyphs fetched as `.pbf` by the renderer, an entirely
different subsystem from document webfonts. `grep -rn "size-adjust" docs/performance/` returns **exactly one
hit, this sentence**: no task in this plan owns the webfont metric override. Same defect class as the
`PERF-005` missing pointer found by the coverage sweep — a finding whose only owner was a wrong ID is
effectively unowned.

**And the named remedy is not implementable as written.** FACT: `grep -rn "@font-face" src/` → no matches,
`find public src -iname "*.woff*"` → no files, and `index.html:41-43` loads Inter, Space Grotesk and
JetBrains Mono from `fonts.googleapis.com` with `display=swap`. A CSS `size-adjust` / `ascent-override` has to
be authored on an `@font-face` rule we control, so the option is either (a) mirror Google's `@font-face` blocks
locally (keeping the remote `.woff2` URLs) and add the overrides, or (b) self-host the faces. Both are new
subsystem surface, not a CSS tweak.

**Recommendation: accept the residual, do not do font surgery.** The measured values — desktop median
**0.0077**, mobile median **0.0104** — are already inside the ≤ 0.10 CLS budget in `07`, and this campaign's
own rule is to avoid premature font work when fonts are not a meaningful bottleneck. If the owner later wants
0, prerequisite (a) above must be decided first, because it changes how every font on the site is delivered.
Recorded as **UNRESOLVED by choice**, not as a pass: nothing is implemented here and no task will be.
`getComputedStyle(container).position === "absolute"`, canvas 1350x2271, screenshot shows the terrain
mesh painting behind the copy, `a11y-assert` on `/` = 0 forbidden nodes on both viewports (was 1
`link-name` node on mobile at baseline), and `tsc`/`eslint`/`test:quality`(40/0)/`security:scan` clean.
Step 2 below is therefore **done via a different (correct) root cause**; Steps 0 and 1 (payload/console
decision for the hero map) remain open.

- [ ] **Step 2 — regardless of option, fix CLS**: give the hero slot an explicit aspect/`min-height` so
  the scene swap cannot reposition the document; verify CLS on `/` desktop drops from 0.258 to <0.10
  (this is measurable without a quiet machine: CLS is not CPU-sensitive).
**DoD** one option chosen and recorded; `/` desktop CLS < 0.10; request count ≤ 45; console clean or the
residual error explained.

### OPT-024 · Self-host glyphs and sprite; retire `demotiles.maplibre.org`

**Finding** PERF-020 · **P2 → P1** (operational risk, and now measured request cost) · **M** · **Not started**
**Priority raised 2026-10-08 on measurement, not opinion** (`08` §7.3): deployed `/` desktop carries
**743 / 877 / 962 third-party requests** per load across three repeats (28.1 % spread — the row fails
OPT-004's repeatability rule), against the 285 tile requests recorded when this plan was written. What the
measurement proves is the *reason for the raise*: the landing page's desktop request count has no stable
value while it pulls from an external tile host, so `07` cannot hold a desktop ceiling and this host is on
the critical path of that instability.
**What it does NOT prove — disclosed rather than assumed:** 743–962 is Lighthouse's *all third-party origins*
count. The repeats were not split by host, so how much belongs to `demotiles.maplibre.org` (this task's scope)
versus Esri tiles (OPT-023's) is **UNATTRIBUTED**; the only per-host split on record is the single 2026-10-07
sample (`02` §4: Esri 158 + maplibre 127 of 335). This task must therefore **not** claim a request-count
reduction equal to the third-party total. Validation requires a per-host request count before/after — which
`perf-matrix.mjs` does not currently emit; adding it is part of this task's DoD.
**Evidence** `MapPage.tsx:3562-3563` and `src/components/landing/storyMapStyle.ts` point `glyphs`/`sprite`
at MapLibre's demo host; `index.html:33-37` deliberately preconnects only, so per-glyph-range `.pbf`
requests begin after style resolution — inside the 8.8 s render delay on `/app/map`.
**Change** host glyphs/sprite as first-party assets (`/map-assets/**`), point the styles at them, add
`<link rel=preload as=fetch crossorigin>` for the two constant glyph ranges, and drop the demo-host
preconnect.
**Regression risk** label rendering parity per font/style — screenshot diff before/after on `/app/map` and
`Map3DPage`; confirm attribution requirements are met for any hosted tiles. **Depends on** nothing; pairs
naturally with OPT-023.
**DoD (2026-10-08 addition)** (a) no request to `demotiles.maplibre.org` in any deployed report; (b) labels
identical before/after on both map routes; (c) `scripts/qa/perf-matrix.mjs` reports **requests per host**, so
the `demotiles` share of the 743–962 third-party count is measured rather than assumed — without (c) this
task cannot state a request-count benefit anywhere in `10`/`11`.

---

# Wave 3 — Client data access (each change removes round-trips)

### OPT-030 · Hoist the unfiltered `verified_locations` read out of per-layer scope

**Finding** PERF-010 · **P1** · **S** · **Not started**
**Evidence** `useVerifiedLocations.ts:63-64` `query(collection(db,'verified_locations'))` with no filter,
no cache, `useEffect(…, [])` at `:60/:73`, called from `useVectorLayer.ts:371` — i.e. once per
`ActiveVectorLayer` instance; `ActiveVectorLayer` is rendered per layer (`MapPage.tsx:5599-5601`).
**Change** one shared fetch: a module-level memoised promise or a `@tanstack/react-query` key
(`['verified-locations']`, already a dependency) so N layers issue 1 read.
**Risk** tenant isolation: confirm the collection is tenant-safe to read unfiltered — if not, the "no
`where`" is a **security** finding, not a perf one, and must be escalated rather than optimised. Verify
before shipping. **DoD** network request count for the route falls by (layers − 1) × reads.

### OPT-031 · Kill the per-document fan-out inside the live listener

**Finding** PERF-011 · **P1** · **M** · **Not started**
**Evidence** `useImportedGeoJsonLayers.ts:69-76` `snapshot.docs.map(async doc => getDocs(collection(db,
'imported_geojson', doc.id, 'features')))` inside an `onSnapshot`; eagerly imported by
`MapPage.tsx:261`.
**Change** `getAll()`/`collectionGroup` batch or flatten features into the parent document; MSW-style
local test that asserts **one** read per snapshot, not per doc.
**Risk** if the flattening is chosen, that is a data-model migration → out of this plan's scope, escalate.

### OPT-032 · Replace the 30-attempt claims poll with a single snapshot

**Finding** PERF-012 · **P1** · **M** · **Not started**
**Evidence** `AuthContext.tsx:221` `maxAttempts = 30`, loop `:224-287` doing
`getIdTokenResult(forceRefresh)` (`:230`) + `getDoc(user_profiles/uid)` (`:249`) + 200 ms sleep (`:285`),
no abort, no cache.
**Change** `onSnapshot(doc(db,'user_profiles',uid))` + claim read, with the existing fallback retained for
the first-load race; keep every role-resolution invariant identical.
**Highest-risk task in the plan.** Required before merge: the authorization/isolation suite passes
run directly (not via npm — no script exists), `npm run test:quality`, and a manual check that a role
change propagates (the poll existed for a reason: find that reason in git log/blame first).
**DoD** one token read + one snapshot subscription where there were up to 30 of each.

### OPT-033 · Parallelise the preference waterfall

**Finding** PERF-013 · **P2** · **S** · **Not started**
**Evidence** `useLayerPreferences.ts:156 → :192 → :194 setDoc → :198` re-read, with an awaited IDB read at
`:144` before it and an awaited IDB write at `:208` before `setPreferences`.
**Change** `Promise.all` the two candidate docs; `setPreferences` from the IDB value first, then reconcile
from Firestore; make the mirror write fire-and-forget. Note `MapPage.tsx:485` and
`EnvironmentalContext.tsx:57` mount **two** instances (`App.tsx:197`) — collapse to one consumer.
**Risk** stale-preference flash: the epsilon-guarded viewport sync (AGENTS.md §4) must keep Firestore as
the conflict winner.

### OPT-034 · First-commit cost hygiene in `MapPage` + IndexedDB connection reuse

**Findings** PERF-005, PERF-014, PERF-017 · **P1 (was P2 — see below)** · **S** · **Shipped 2026-10-08 — VALIDATED for `PERF-005`, UNVERIFIED at runtime for `PERF-014`/`PERF-017`** (see "Result" below; the distinction is the point of the row)
*(Priority raised 2026-10-08 by the coverage sweep. `PERF-005` — "map workstation blocks the main thread through
first commit" — is registered in `06` as **P0/P1** and was cited by **no task anywhere in this plan**, so the
campaign's highest-severity performance finding had no owner. Its substance is this task, which was rated **P2**.
Leaving the pointer missing made the gap invisible to anyone scanning the plan by finding ID.)*
**Evidence — paths corrected and re-verified 2026-10-08. The originals in this block did not exist.**

| Claim | As first written | Verified actual location | Status |
|---|---|---|---|
| per-render read | `MapPage.tsx:491` | `src/pages/app/MapPage.tsx:491` `const initialSavedSessionRef = useRef(getSavedMapSessionState());` — used **only** at `:492` | CONFIRMED, line exact |
| the read's cost | `useMapSessionPersistence.ts:100-131` | `src/hooks/useMapSessionPersistence.ts:100` `getSavedMapSessionState(): MapSessionState` → `localStorage.getItem` + `JSON.parse` + legacy-layer `Set` map; key `capewise_map_session_state` at `:78` | CONFIRMED |
| dead single-flight guard | `src/hooks/useLayerPreferences.ts:89` | **wrong directory** → `src/contexts/useLayerPreferences.ts:89` `let syncInFlight = false;` inside the hook | CONFIRMED at the real path |
| connection reuse | `src/services/preferencesIndexedDB.ts:51`, calls at `:75,:97,:118,:146,:168,:196` | **wrong directory** → `src/utils/preferencesIndexedDB.ts:51`; actual call sites `:77,:99,:120,:148,:170,:196`; `grep -n "\.close()"` → **no matches** | CONFIRMED, six line numbers were each 2 low |

**Two things this verification changed about the fix itself:**

1. **The `syncInFlight` hoist is safe, and this is the reason it is safe.** The guard is not a bare flag: the
   body ends in `finally { syncInFlight = false; }` (`:120-122`), including the early `return` at `:97` and both
   `catch` blocks. So promoting it to module scope cannot strand the flag `true` and permanently disable syncing
   — the failure mode that would have made this "fix" a data-loss regression for offline layer preferences.
   At hook scope the flag is re-created `false` on every render, so the documented single-flight behaviour has
   never applied. Same edit, opposite risk verdict: it is only approvable because the `finally` exists.
2. **Magnitude: first attempt failed rather than returning zero; the gate is now cleared with a measured
   count.** A counter probe (`.qa/render-read-count.mjs`, gitignored) wrapped `Storage.prototype.getItem`, seeded
   a session value, opened `http://localhost:5199/app/map` on `vite@8.3.5` dev, waited 9 s, then fired 10 resize
   events. Output: `map canvas count: 0`, `session-key reads at load: 0`, `+0` after the resizes, `pageerrors: 0`.
   The shell was served (`GET /app/map → 200`, 7,448 B) and `.env` carries 32 `VITE_` keys, so this is not a
   missing-config error — the workstation simply never mounted within the window, so the probe measured nothing.
   **Reads = 0 here means "no observation", not "no reads"; it stays on the record as an invalid attempt, not a
   baseline.**
   Re-run 2026-10-08 against the deployed production origin —
   `timeout 240 node .qa/render-read-count.mjs https://capewise-fd-dev.web.app`:
   ```
   origin: https://capewise-fd-dev.web.app
     map canvas count          : 1
     session-key reads at load : 48
     session-key reads after 10 resize events: 58
     reads added by the 10 resizes: 10
     pageerrors observed: 0
   ```
   This measures the defect's mechanism, not a proxy: **10 forced renders produced exactly 10 additional
   `capewise_map_session_state` reads** — one read (plus its `JSON.parse`) per render — on a guest-reachable
   route, with zero page errors. Caveat kept on the record: the deployed artifact may lag this working tree, so
   the *load* figure (48) describes the deployed build; the **before/after comparison below is therefore run on
   two local production builds from the same tree**, so the only variable is the three edits.

**Sound without a browser, and later confirmed by measurement:** `useRef(expr)` evaluates `expr` on every render
— the value is discarded after the first, the side effect is not. That is language semantics, not a hypothesis,
and `getSavedMapSessionState()` touches `localStorage` and `JSON.parse`.

**Change** (updated to the verified paths, and chosen to preserve the value-across-renders semantics exactly):
`const [initialSession] = useState(getSavedMapSessionState);` — a lazy initialiser, called once, replacing
`:491-492` wholesale since the ref is referenced nowhere else · module-level `syncInFlight` in
`src/contexts/useLayerPreferences.ts` · a module-level memoised `openDB()` promise in
`src/utils/preferencesIndexedDB.ts`, with the rejection path removed from the cache so a failed open does not
poison every later call.

**Gate before applying** — set 2026-10-08, **met later the same day, and only then was the code touched:**
a non-zero before-count from a build in which `/app/map` actually renders. Refusing to implement on the strength
of the semantics alone was correct; an unquantified "improvement" to a 7,210-line component with 44 effects is
precisely the speculative change this campaign forbids.

**Result (2026-10-08, A/B on two local production builds of the same tree — the only variable is these three edits).**
`npx vite build --outDir .qa/ab/{before,after}` then `npx vite preview --outDir .qa/ab/<side> --port <5201|5202>`,
measured with `.qa/render-read-count.mjs` (guest session, seeded `capewise_map_session_state`, 1440×900,
9 s settle, then 10 forced `resize` events). Two runs per side:

| Measure | BEFORE (two runs) | AFTER (two runs) | Verdict |
|---|---|---|---|
| `capewise_map_session_state` reads at load | 35 · 54 | **1 · 1** | **VALIDATED** — one read at mount is exactly what a lazy initialiser must cost |
| reads added by the 10 resizes | +7 · +13 | **+0 · +0** | **VALIDATED** — the per-render side effect is gone |
| map canvas present | 1 · 1 | 1 · 1 | no functional regression: the workstation still renders |
| page errors (whole run) | 0 · 0 | 0 · 0 | no runtime regression |
| console errors (whole run) | 1 (404) · 1 (404) | 1 (404) · 1 (404) | identical on both sides → pre-existing, not introduced here |

The BEFORE load count varied 35→54 across runs while the AFTER count was pinned at 1: the before-figure is a
function of how many renders the component happened to take during the settle window, the after-figure is not.
That instability is itself the finding — the old code made localStorage traffic proportional to render count.

**UNVERIFIED at runtime, deliberately not claimed as fixed:** the third instrument line broke a comfortable
assumption. `indexedDB.open()` was **3 on both sides**, and bucketed by name it is
`{validate-browser-context-for-indexeddb-analytics-module: 1, firebase-heartbeat-database: 1, capewise-cadastre-offline-v1: 1}`
— **`capewise_offline_db` is never opened on a guest `/app/map` load at all.** `loadPreferences()` only reaches
IndexedDB when a `user` exists, so:
- **PERF-017** (six `openDB()` calls, no `close()`) — the memoisation is in place and type-checks, but its effect
  is **not measured**, because the measured route cannot execute it. Re-measure with an authenticated fixture
  (the same blocker as OPT-003 / task #17).
- **PERF-014** (`syncInFlight` hoist) — the guard is now genuinely shared, and the `finally` at `:120-122` proves
  the hoist cannot strand it; but `syncCachedPreferences()` is likewise user-gated, so the reduction in duplicate
  Firestore writes is **asserted by code, not observed**.
- **PERF-005** — measured, and the only one of the three this run can prove.

**Instrument defect found while writing this row.** The first version attached the `pageerror` listener *after* the
resize burst, so every "pageerrors: 0" published above 9 s into the run described roughly the final second, not the
load. The listener now attaches before navigation and the before/after numbers above were re-collected with the
corrected instrument. The deployed-origin probe quoted earlier (`reads at load: 48`, `+10`) was produced by the
**uncorrected** version; its read counts are still valid (that counter logic did not change), its error count is not.

**Gates run for this change:** `npx tsc --noEmit` (0 errors) · `npx eslint "src/" --quiet` (exit 0) ·
`npm run test:quality` (`SUMMARY passed=40 failed=0`) · `npm run security:scan` (`no leaks found`).

**Risk** S. The hoist and the connection cache are behaviour-preserving; the `useState` swap is equivalent because
the ref's initial value was already only honoured on the first render.

### OPT-035 · Get the API-URL rewrite off the tile hot path

**Finding** PERF-015 · **P2** · **S** · **Not started**
**Evidence** `main.tsx:58 → apiConfig.ts:120-138` patches `XMLHttpRequest.prototype.open` (a `startsWith`
+ `replace` per request) and wraps `fetch` (`:88`), so every tile of every layer pays for it.
**Change** resolve the base once at module scope; return the original method untouched when the base is
empty; early-return before string work for non-matching URLs (there is already an early return at `:84` —
tighten the ordering so the common case exits first).
**Risk** M: this interceptor is what makes production tile/API routing work at all (`resolveApiUrl`
precedent in git history). Verify with the map composition spec + a tile-request URL assertion.

### OPT-036 · Vector tiles instead of full GeoJSON per layer — **BLOCKED, needs escalation**

**Finding** PERF-007 · **P1** · **M** · **Status** Blocked
**Evidence** `ActiveVectorLayer.tsx:88` `useVectorTiles = false` default → `:91` → `useVectorLayer.ts:446,452`
GeoJSON path; per-feature main-thread validation `:96-120`; `geojson-vt`/`supercluster`/`vt-pbf` are
imported **only** by `src/backend/vectorTiles.ts:61-63`.
**Why blocked** the independent specification-reconciliation workflow found the tile endpoint sits
**outside** the tenant-isolation triangle (unauthenticated, no tenant predicate, bare-layerId cache key,
public `Cache-Control`). Routing more client traffic through it before that is resolved would be a
security regression dressed as a performance win. **First task here is to raise it to the owner, not to
flip the default.** Record the escalation in the task log and leave the default unchanged until the
authorization is fixed.

---

# Wave 4 — Document head, indexation policy, build hygiene

### OPT-040 · Per-route title/description/canonical on public pages

**Findings** SEO-003, SEO-001 (canonical + `og:url`/`twitter:url` origin), PERF-009 (SC-adjacent) · **P1** · **M** · **Partially shipped 2026-10-07** — title/description **VALIDATED**, canonical **still BLOCKED** (see the constraint below), plus a new finding **SEO-012** (detail pages are not crawlable) split out as OPT-047.
*(SEO-001 added to this line 2026-10-08 by the coverage sweep: the canonical-origin question this task's
Constraint section exists to answer is literally SEO-001's finding, but the ID was never cited anywhere in the
plan, so a P1 looked unassigned on the register. Substance was covered; the pointer was missing.)*
**Evidence** served head is byte-identical for `/` and `/sources`; `grep -rn "document.title|
useDocumentTitle|react-helmet" src/` → **0 hits**; `index.html:13` static canonical.
**Change** a small `src/hooks/useRouteMeta.ts` (title, description, canonical from a per-route map +
source-catalogue titles for `/sources/:id`) applied in each public page, plus a static `<title>` that is
correct for `/` in `index.html` (the shell stays honest for no-JS crawlers).
**Constraint** the canonical must name the origin that actually answers. **`capewise.co.za` returned
no response (`000`) from this machine — verify from a second network / with the owner before choosing
either value** (04 §2). Until that is answered, do not ship a canonical change.
**Validation** re-run the 04 §2 curl probe set; expected: distinct `<title>`/`description`/`canonical`
per route, OG/Twitter still present, `lang`/viewport/theme-color untouched (SEO regression rule).

**Shipped 2026-10-07 (title + description only).** New `src/hooks/useRouteMeta.ts` (sets
`document.title` and create-or-update `<meta name="description">`) wired into all six public pages:
`Landing.tsx`, `SignInPage.tsx`, `SignUpPage.tsx`, `RegisterTenantPage.tsx`, `SourcesPage.tsx`,
`SourceDetailPage.tsx`. Landing passes the **same strings as `index.html`** so the no-JS and JS renders
agree; `SourceDetailPage` derives its pair from the fetched source and has a fallback for the
not-found branch. `canonical`, `og:*` and `twitter:*` were deliberately not touched.

Measured with `.qa/meta-probe.mjs` (production build, live DOM, 2.5-4 s settle):

| route | `<title>` after | description chars | canonical | og:title |
|---|---|---|---|---|
| `/` | `CapeWise GIS — Urban Property Intelligence & Municipal GIS Platform` | 158 | `https://capewise.co.za/` (unchanged) | present |
| `/sign-in` | `Sign in — CapeWise GIS` | 112 | unchanged | present |
| `/sign-up` | `Create your account — CapeWise GIS` | 127 | unchanged | present |
| `/register-tenant` | `Register an organisation — CapeWise GIS` | 112 | unchanged | present |
| `/sources` | `Spatial data sources — CapeWise GIS` | 152 | unchanged | present |
| `/sources/<bogus-id>` | `Spatial data source — CapeWise GIS` (fallback branch) | 98 | unchanged | present |

Before this change every one of those routes served the identical homepage title and description
(SEO-003's evidence). **Gates:** `tsc --noEmit` 0 · `eslint src/ --quiet` 0 · `test:quality`
passed=40 failed=0 · `security:scan` no leaks · build ok. **Rollback:** delete the hook file and the six
call sites; nothing else was touched.

**Not verified — and it is a separate defect:** the `/sources/:sourceId` **success** branch was never
reached, because the probe could not find an `a[href^="/sources/"]` to follow. The catalogue navigates
from buttons, so the detail pages have no crawlable inbound link at all. Split out as **SEO-012 /
OPT-047** below.

### OPT-047 · Make `/sources/:sourceId` discoverable (finding SEO-012)

**Finding** SEO-012 · **P2** · **S** · **Not started — needs an owner decision (interaction change)**
**Evidence** `grep -n "navigate(\`/sources/" src/pages/SourcesPage.tsx` → `:293, :338, :383, :428`, each on
a `<button type="button" onClick>`; `.qa/meta-probe.mjs` on `/sources` reports *no
`a[href^="/sources/"]` element in the DOM*. Consequence: a crawler has zero paths into the detail pages,
they can never earn internal link equity, and users cannot middle-click, open-in-new-tab or copy-link a
dataset.
**Proposed change** replace the four card `<button onClick={navigate(...)}>` wrappers with
`<Link to={`/sources/${source.id}`}>` (real anchor, same SPA navigation), preserving the existing
classes, the keyboard behaviour and the ≥44 px target size.
**Validation** re-run `.qa/meta-probe.mjs` (must now find anchors and exercise the success branch of the
title hook) plus `a11y-assert --forbid button-name,target-size,color-contrast` on `/sources` before and
after; the counts must not increase.
**Why held** it changes the semantics of the catalogue's primary control (button → link). Correct for
navigation, but it is a user-visible behaviour decision rather than a measured defect fix, so it is
recorded for the owner instead of applied unilaterally.

### OPT-041 · Sitemap + robots policy

**Findings** SEO-002, SEO-004, SEO-007 · **P1** · **S** · **Status: change is SHIPPED and DEPLOYED
(2026-10-08 re-probe), but it produced a new P1 — SEO-013 — and the deliverable is not in version control.**
This task's status was still `Not started` when the re-probe contradicted it; the correction below is the
reason it matters.

**Evidence** 2026-10-07, as originally recorded: `curl /sitemap.xml` returned `<!doctype html>` (SPA shell);
`robots.txt` body had no `Sitemap:` line and explicitly `Allow: /app`, `Allow: /app/*`.
2026-10-08, against the deployed origin: `/sitemap.xml` → `200 application/xml`, 10 `<loc>`, 1810 bytes,
**byte-identical to `public/sitemap.xml`**; `/robots.txt` now carries `Disallow: /app/`, a single
`Allow: /app/map`, and `Sitemap: https://capewise.co.za/sitemap.xml`. `dist/sitemap.xml` is present with the
same size, confirming `public/` assets are served ahead of the `** → /index.html` rewrite — the exact
assumption the original Risk line said to verify rather than assume. **Verified.**

**Change** generate `public/sitemap.xml` for the public set (static pages + source-catalogue ids), add
`Sitemap: https://<chosen-origin>/sitemap.xml` to `public/robots.txt`, and drop the two `Allow: /app`
lines (auth-walled surfaces should not be invited). Keep `Disallow: /api/`.

**Two open defects this task created or exposed — neither is mine to close unilaterally**

1. **SEO-013 / host mismatch.** Every `<loc>` is a `capewise.co.za` URL while the file is served from
   `capewise-fd-dev.web.app`, and `capewise.co.za` still returns no response from this machine
   (`curl … -w '%{http_code}'` → `000`, which proves only "no response obtained here"). Per Google's documented
   cross-site sitemap rules, a sitemap listing another host's URLs is usable only when that host is a verified
   Search Console property or the file is served from it — a `robots.txt` on web.app cannot authorise a
   foreign-host sitemap. **INFERENCE, not measured:** the file is probably inert until `capewise.co.za` serves
   the app. The test that settles it is Search Console sitemap status, which requires an account this audit
   does not have. Do not report the sitemap as working.
2. **The deliverable is not committed.** `public/sitemap.xml` shows as untracked (`??`) and `public/robots.txt`
   as modified, yet production already serves their content. A deploy therefore ran from an uncommitted working
   tree. Anyone rebuilding from a clean checkout gets the *old* robots policy and no sitemap, and the next
   deploy silently reverts this fix. This is a reproducibility defect, not a style complaint — flagging it for
   the owner, since committing is explicitly out of scope for this campaign.
   **Same pattern, second surface (2026-10-08):** the `OPT-040` metadata work ships from
   `src/hooks/useRouteMeta.ts`, which is also untracked (`git status --porcelain` → `?? `), while all six of its
   consuming pages are tracked-but-modified (`M src/pages/Landing.tsx`, `RegisterTenantPage.tsx`,
   `SignInPage.tsx`, `SignUpPage.tsx`, `SourceDetailPage.tsx`, `SourcesPage.tsx`). A clean checkout therefore
   cannot even *build*: those pages import a module that is not in version control, which is worse than a revert
   risk — the deployed artifact is not reproducible from any commit.
   **It generalises to the documentation itself.** `git ls-files` over the five prose trees returns **0**, while
   they hold **79** markdown files on disk:

   ```
   docs/performance       md=12   tracked=0
   docs/specifications    md=23   tracked=0
   docs/planning          md=16   tracked=0
   docs/features          md=22   tracked=0
   docs/plans             md=6    tracked=0
   ```

   Every audit report, specification, plan and feature brief produced by this campaign is therefore
   working-tree-only — unrecoverable if overwritten, and invisible to CI, review, or a fresh clone.

**Also unresolved (unchanged from the original plan):** `/app/map` is now `Allow:`-ed *and* sitemap-listed at
`priority 0.9`. It is genuinely guest-renderable (`src/App.tsx:223`), so this is defensible — but indexing an
application surface is a product decision that should be recorded, not discovered in a diff.

**Risk** `firebase.json` rewrites `** → /index.html`; a real `/sitemap.xml` file in `public/` is served
before the rewrite — verified, no longer assumed.


### OPT-042 · Stop the soft 404

**Finding** SEO-006 · **P2** · **M** · **Not started**
*(ID corrected 2026-10-08: this block cited `SEO-005`, but `04` §1 registers the soft 404 as **SEO-006** and
**SEO-005** is "all page content is client-rendered". Citing the wrong ID silently swallowed a P1 — see the
coverage gap below.)*
**Evidence** `/definitely-not-a-route` → `200 text/html` carrying the homepage canonical.
**Change options** (classic Hosting cannot return 404 for a rewrite, so choose one and record it):
`<meta name="robots" content="noindex">` injected by the unmatched-route page (OPT-040's hook can set it),
or a `firebase.json` 404 `rewrite` to a hosted error page with the right status. Do **not** 404 real app
routes by accident; verify the full public set still returns 200.

**Plan coverage gap found by that correction — `SEO-005` has no task.** **P1**, and it is the root cause the
`SEO-003` partial supersession keeps running into: the served document is `<div id="root"></div>`
(`index.html:116`), with no SSR or prerender configured (`firebase.json` rewrites `** → /index.html`), so a
crawler that does not execute JS sees one title, one description, and no content on every route. Every SEO row
that "only works after JavaScript" is a symptom of this one finding, which is why fixing per-route metadata
(OPT-040) could not close SEO-003.

**Why it is unassigned rather than unplanned-by-oversight:** closing it means pre-rendering or SSR, which is an
architecture change to a SPA served from classic Firebase Hosting — outside this campaign's authority (the
objective forbids "introduce CDN/infrastructure complexity prematurely" and "modify backend architecture for a
frontend symptom without evidence") and it needs the owner's decision on hosting shape (App Hosting / prerender
service / static prerender at build). **PROPOSED CHANGE, not applied:** decide the rendering strategy, then write
a task for it. Until then, do not report the public pages as crawlable.

### OPT-043 · Icons + minimal structured data

**Findings** SEO-008, SEO-010 · **P2/P3** · **S** · **Not started**
**Evidence** `curl /favicon.ico` → `200 text/html`; `index.html:47-48` declares only an SVG icon
(`apple-touch-icon` as SVG is not honoured by iOS); `grep application/ld+json` → 0 hits; `/icon.svg` serves
`200 image/svg+xml`.
**Change** add `public/favicon.ico` (or a PNG touch icon) and a `Organization` + `WebSite` JSON-LD block.
**Explicitly out of scope** any `Property`/`Offer`/`AggregateRating`/`RealEstateAgent` type — the product
has no ratings and shows advisory-only valuation estimates; inventing those fields would be inaccurate
(04 §SEO-008).

### OPT-044 · Source maps and `public/` hygiene

**Finding** PERF-008 · **P2** · **S** · **Not started**
**Evidence** `valid-source-maps` fails in **all 22 reports** ("Large JavaScript file is missing a source
map") while `public/maplibre-gl-shared.mjs.map` (2.5 MB) + `…worker.mjs.map` (86 kB) deploy because they
sit in `public/`.
**Change** decide one: emit maps to a non-served location for error reporting, or keep shipping none and
stop shipping third-party maps out of `public/`. Record the decision — the current state is the worst of
both (no app maps, 2.6 MB of someone else's).

### OPT-045 · Baseline security headers on the public document

**Finding** SEO-009 / best-practices · **P2** · **M** · **Not started**
**Evidence** `curl -I /` returns only `cache-control`, `strict-transport-security`, `vary`; no CSP,
`X-Content-Type-Options`, `X-Frame-Options`/CSP `frame-ancestors`, `Referrer-Policy`, `Permissions-Policy`.
`firebase.json` already carries the `/**` and `/assets/**` header blocks, so this is a config addition.
**Risk** M: a naive CSP will break the Google Fonts stylesheet, MapLibre worker/blob, Azure Blob PUTs and
the SSE endpoint. Introduce `X-Content-Type-Options`/`Referrer-Policy`/`frame-ancestors` first, then a CSP
in **Report-Only** form, observe, then enforce. **This is a security-boundary change → owner approval gate
per AGENTS.md §11 approval gates.** Not a full security audit — say so in the record.

### OPT-046 · Timeout/abort/cache on landing fetches

**Finding** PERF-019 · **P3** · **S** · **Not started**
**Evidence** `HeroSection.tsx:630-641` bare `fetch(url)`; `LiveMvpGisCard.tsx:169-174` re-fires per
`current.suburb` change with only a `.catch`.
**Change** route both through the repo's existing robust-fetch helper (`src/lib/robustFetch.ts`) with an
`AbortSignal` and a module-level promise memo per key. Note the hotspot data itself is fixture-resolved
(`ServiceHotspotService.ts:140-141`) — do not add caching where there is no network.

---

# Wave 5 — Enforcement and closure

### OPT-050 · Budget checker + npm scripts + CI job

**Finding** 07 §4 · **P1** · **M** · **Not started**
**Change** `scripts/qa/perf-budget.mjs` reading `artifacts/diagnostics/metrics.tsv` against the 07 §2
ceilings (fail on breach), npm scripts `perf:matrix`, `perf:extract`, `perf:budget`, and a CI job that runs
matrix+budget on trunk pushes only (it costs minutes; today nothing prevents a regression landing).
**Constraint** a `scripts/qa/verify-documented-scripts.mjs` guard already fails on any `npm run <name>`
named in tracked governance that `package.json` does not define — so the script names in 07 and this plan
must be added to `package.json` in the same commit, or documented as PROPOSED.

### OPT-051 · Re-run, compare, report regressions

**Findings** all measured · **P1** · **M** · **Not started** · **Depends on** OPT-001, OPT-004
- [ ] same matrix, same conditions (never dev-before vs prod-after, never a different throttling profile),
  n=3 on critical rows.
- [ ] write `10-LIGHTHOUSE-AFTER.md` (same table shape as 08 §2, medians + spread + `hostLoad1`) and
  `11-BEFORE-AFTER.md` (per-route `Before | After | Δ | Result`).
- [ ] **hunt for inverses**: any metric improved while another worsened (LCP↓/CLS↑, bundle↓/latency↑,
  perf↑/axe-regression) recorded as REGRESSION, not omitted.

### OPT-052 · Documentation pass and session record

**P1** · **XS** · **Not started**
`docs-writer` pass per AGENTS.md §11 (FILE: headers of touched sources, `docs/specifications/` contracts if
a documented contract moved, AGENTS.md §15 freshness entry) + one note at
`.ai-memory/<ISO8601 SAST>+0200-qoder-<task-slug>.md` recording branch, phases done, files changed and the
verification tail (commands actually run + result, or an explicit "NOT RUN: reason").

---

### OPT-053 · Stop the workstation health probe from running on routes that render no consumer of it

**P3** · **S** · **VALIDATED 2026-10-09 (all five DoD items met with measured numbers)** · owns **PERF-023** · added 2026-10-08 from the `02` §4 per-host recompute

**Problem** Every anonymous load of the marketing and auth pages issues three health requests — two to
`services6.arcgis.com` and one to `/api/health` — for a state tree nothing on those pages reads. The set is then
re-issued every 5 minutes for as long as the tab stays open.

**Evidence** `02` §4's per-host table (recomputed from `artifacts/lh-page-001-{desktop,mobile}.json`,
`lh-page-002-desktop.json`): `services6.arcgis.com` = **2 requests / 8 kB** on `/` mobile and on `/sign-in`
desktop, where no map exists. Producer: `src/contexts/ConnectionHealthContext.tsx:86,93` (two of the four
`INITIAL_SERVICES` entries, `:75-104`). Mounted app-wide at `src/App.tsx:195`; scheduled by the effect at
`:234-251` (`requestIdleCallback(…, { timeout: 8000 })`, then `setInterval(…, 5 * 60 * 1000)`); fired
unconditionally by `checkAllServices`' `Promise.all` at `:227`.

**Root cause** Provider placement, not a bad request. It was mounted at the app root for convenience and has no
consumer-awareness.

**First, the prohibited approach — do not implement this.** The obvious edit ("move `ConnectionHealthProvider`
out of `App.tsx` and into `AppLayout`") **breaks two publicly indexed pages.** `/sources` and
`/sources/:sourceId` are public (`App.tsx:213,214`, inside `PublicLayout`, no `RequireAuth`) and both render
consumers: `SourcesPage.tsx:238` (`ConnectionDashboard`), `:260` and `SourceDetailPage.tsx:101,107`
(`DataStatusBanner`). `useConnectionHealth()` throws on a missing provider (`ConnectionHealthContext.tsx:284-288`)
and both components call it unconditionally (`:83`, `:52`). Relocating the provider therefore turns a 8 kB saving
into a white screen on `/sources` — the route that already carries PERF-004's TTFB problem. Rejected under
NO-SCORE-GAMING and the SEO regression rule.

**Proposed change** Keep `App.tsx:195` exactly as it is. Make the probe **consumer-aware instead of
route-aware**: the provider holds a subscriber count, `useConnectionHealth()` registers the consumer for the
lifetime of the component, and the idle/interval effect returns early when the count is zero. On `/`, `/sign-in`,
`/sign-up` and `/register-tenant` nothing subscribes, so nothing is fetched; on `/sources`, `/sources/:id` and
every `/app/*` route behaviour is unchanged.

- **Files:** modify `src/contexts/ConnectionHealthContext.tsx` (add the subscribe/unsubscribe in the hook at
  `:284`, guard the effect at `:234-251` and `checkAllServices` at `:227`); no change to `src/App.tsx`,
  `DataStatusBanner.tsx` or `ConnectionDashboard.tsx`.
- **Dependencies:** none. Independent of OPT-003/OPT-004. Must not be bundled with OPT-024 (hero tiles) —
  different host, different code path.
- **Expected:** request count −3 on PAGE-001/002/003/004 and −3 per 5-minute dwell window; `services6.arcgis.com`
  → 0 on those routes. **No timing claim**: these requests already issue from idle time and no before/after
  timing exists, so do not state an LCP/TBT benefit in `10`/`11`.
- **Regression risk:** M, and it is entirely in the provider/hook contract. Three specific checks: (1) the effect
  must re-arm when a consumer mounts *after* the zero-count early return — navigating `/` → `/app/map` in the
  same session must still probe, otherwise this fix ships a stale "operational" status; (2)
  `ConnectionDashboard`'s manual `checkAllServices()` (`:52`) must keep working when invoked directly even if the
  early return has fired; (3) unsubscribe on unmount must be symmetric or the count leaks upward and the probe
  never stops.
- **Validation:** `node scripts/qa/perf-matrix.mjs` + `perf-extract.mjs` on `/` and `/sign-in`, then re-run the
  `requestsByHost` field and confirm `services6.arcgis.com` is absent; repeat on `/sources` and `/app/map` and
  confirm it is **still present** (2 requests). `grep`-confirm `/app/map`'s `DataStatusBanner` and
  `ConnectionDashboard` render with real statuses, not the initial `operational` placeholder.
- **Tests required:** `npm run test:quality`; `npx tsc --noEmit`; `npx eslint src/ --quiet`. If the context gains
  a subscribe contract, add a case asserting `useConnectionHealth()` outside a provider still throws (that
  behaviour is the safety net the prohibited fix would have tripped over).
- **Rollback:** revert the one file; the probe returns to firing on every route. No persisted state, no schema,
  no deploy-order constraint.
- **DoD:** (a) `requestsByHost` shows `services6.arcgis.com: 0` on `/` and `/sign-in`; (b) unchanged (still 2) on
  `/sources` and `/app/map`; (c) in-app navigation from a no-consumer route to `/app/map` still refreshes statuses;
  (d) gates green; (e) `02` §4 and `06` §PERF-023 updated with the measured numbers, not with this paragraph's
  predictions.

**Result (2026-10-09) — shipped and measured. One file changed: `src/contexts/ConnectionHealthContext.tsx`.**

Same-build A/B: two `vite build` outputs from the same working tree (one before the edit, one after), each served by
`vite preview` on its own port and driven by `artifacts/probe/opt053-services6-probe.mjs` (Playwright + system Chrome,
request listener, 14 s settle, 25 s after the in-app navigation). Request counts are load-insensitive, so they are
reportable on this shared host; **no timing figure is claimed anywhere in this result.**

| Route (device) | `services6.arcgis.com` before → after | `/api/health` before → after |
|---|---|---|
| `/` (desktop) | 2 → **0** | 1 → **0** |
| `/` (mobile) | 2 → **0** | 1 → **0** |
| `/sign-in` (desktop) | 2 → **0** | 1 → **0** |
| `/sources` (desktop) | 2 → **2** (unchanged; consumers present) | 1 → **1** |
| `/app/map` (desktop) | 2 → **2** (unchanged) | 1 → **1** |

(a) met, (b) met, and (c) met in the stronger form: on the fixed build landing on `/` issues **0**, then the same
browser context clicking through to `/app/map` issues **2** — the probe re-arms on consumer mount, and the `/app/map`
chrome was confirmed mounted (`hasStatusBadge: true`, `hasBanner: true`). On the pre-fix build the identical
navigation issued **2 then 0**: it reused the landing probe's answer and refreshed nothing. The change therefore
removes waste *and* improves freshness, which is the opposite of a deferred-interaction trade.

**The first implementation was wrong and the A/B caught it.** Making the scheduling effect depend on the raw
subscriber **count** re-armed it on every additional consumer mount: `/sources` measured **4 requests / 2 probes**
instead of 2/1 — a 2× regression on the very route this task exists to protect. The cleanup did cancel the pending
`requestIdleCallback`, but the re-arm scheduled a second `checkAllServices()` that fired in a later idle window.
Fixed by depending on the **transition** (`hasConsumers = consumerCount > 0`), so 1→2 does not re-run and 0→1 does.
The table above is the corrected build; the 4-request intermediate is recorded rather than deleted, because "the
obvious implementation of this plan doubled the traffic on `/sources`" is the load-bearing fact for whoever touches
this provider next.

**Prohibited fix honoured.** The provider stayed at `App.tsx:195`; the `AppLayout` relocation was never attempted,
and the reason is now written into the file's AI AGENT NOTES (public `/sources` routes consume it, and
`useConnectionHealth()` throws without a provider → white screen on an indexable page).

**Not done / not claimed.** No `perf-matrix` Lighthouse run for this task — the metric that moved is a request count,
and adding a contaminated timing row to `10` would be noise (recorded there as a deliberate absence). `/sign-up` and
`/register-tenant` were not probed directly; they are inferred from `/sign-in` being the same kind of route (public,
no consumer) — stated as inference, not measurement. The deployed origin still serves the unfixed bundle; no deploy
was authorised.

**Gates on the final tree:** `tsc --noEmit` 0 · `eslint "src/" --quiet` 0 · `npm run test:quality`
`SUMMARY passed=40 failed=0` · `npm run security:scan` "no leaks found" · `vite build` 0 · `git diff --check` clean.

---

### OPT-054 · Register the workstation basemap host, and fix the preconnect list's inverted priority

**P2** · **XS** · **VALIDATED 2026-10-09 (both halves; timing claim deliberately withheld)** · owns **PERF-024** · added 2026-10-08 from the same per-host recompute

**Problem** Two separable things surfaced together, and only one of them is a code change:

1. `/app/map`'s largest third-party payload — **48 requests / 536 kB desktop**, **16 / 201 kB mobile** — comes
   from `services.arcgisonline.com`, a host that appeared in no finding, no table and no budget, because `02` §4
   collapsed two near-identical Esri hostnames into one "Esri ArcGIS" column computed from the landing reports.
2. While filing it: `index.html:38-40` preconnects `services.arcgisonline.com`, `services6.arcgis.com` and
   `demotiles.maplibre.org`, but **not** `server.arcgisonline.com` — the host that fans out **156 tile requests**
   on the landing page desktop, the largest single-host fan-out in the audit.

**Evidence** `02` §4 sum-asserted rows. Code: `MapPage.tsx:4776-4803` (one raster `<Source>` whose tile URL is
chosen by `baseMap`/`mapTheme`; four of the five options resolve to `services.arcgisonline.com`, `terrain`
resolves to `tile.opentopomap.org` at `:4783`), `:4805-4811` (labels source only when `baseMap === 'hybrid'`),
`Map3DPage.tsx:248,256`, `storyMapStyle.ts:59,67`.

**Root cause** For (1): a reporting bucket named after a vendor rather than a host. For (2): a preconnect list
written per-host-by-memory, not per-host-by-measured-fan-out.

**Proposed change**
- **Step 0 (no edit) — attribution check first.** Confirm `/app/map` and `/app/map3d` render the attribution Esri
  World Basemap terms require for these raster sources. This was **not checked** when the finding was filed and
  must not be assumed either way. If attribution is missing, that is a licensing/correctness defect that outranks
  the performance work and changes this task's priority.
- **Step 1 — the head change.** Add one element beside `index.html:38-40`:
  `<link rel="preconnect" href="https://server.arcgisonline.com" crossorigin />`. Nothing else in the head moves.
- **Step 2 — documentation, which is the larger half of this task.** `07` gains an explicit per-host third-party
  payload line so a vendor rollup can never hide a host again; `02` §4 already carries the split table.
- **Explicitly NOT in scope**: changing the basemap provider, dropping tiles, deferring the basemap behind
  interaction, or replacing a working map with a placeholder. The basemap is the product. Per NO-SCORE-GAMING,
  reducing 536 kB by degrading the map is not an optimization.

**Files** `index.html` (one link), `docs/performance/07-PERFORMANCE-BUDGET.md` (per-host line).

**Dependencies** none. Independent of OPT-053 and of OPT-024 (hero tiles) — different host, different route.

**Expected** One fewer TCP+TLS round trip before the first of 156 landing tiles, *if* the connection was not
already warm. That is a hypothesis with a defined test, not a claimed gain. Request count and payload are
unchanged by design.

**Regression risk** XS. A preconnect to a host the page will contact anyway cannot break rendering, a11y or SEO;
the only failure mode is an unused socket, which is measurable and bounded.

**Validation** `npm run build`; then a `perf-matrix` desktop run on `/` comparing the `server.arcgisonline.com`
first-request start time before/after — this is the only legitimate claim available, and it must be reported with
the host named. Note the standing PERF-000 caveat: timings on this shared host are not trustworthy until OPT-004's
quiet-host baseline lands, so if the before/after spread exceeds 25 % the result is "not measurable here", not a
number.

**Tests required** `npm run test:quality`; `npx tsc --noEmit`. No new tooling.

**Rollback** delete the one `<link>` element.

**Definition of Done** (a) attribution state for both map routes checked and recorded either way; (b) the
preconnect element present and `npm run build` clean; (c) `07` carries a per-host third-party payload line naming
both `server.arcgisonline.com` and `services.arcgisonline.com` separately; (d) any timing claim is stated with
its denominator and its repeatability, or explicitly withheld.

**Priority** P2 · **Complexity** XS

**Result (2026-10-09) — both halves shipped; the timing claim is withheld, not measured.**

Step 0 (attribution) did not just answer the licensing question, it **found a defect**, and it is now **PERF-030**:
`/app/map` renders **no provider attribution at all** while loading Esri raster tiles. MapLibre's own class names
prove it — the control is present but carries `maplibregl-attrib-empty`, its inner `<div>` is empty, and a
whole-document `innerText` scan finds **0** occurrences of Esri / Maxar / Earthstar / OpenStreetMap / CARTO /
MapLibre. Root cause is *not* the control: `MapPage.tsx:6086` mounts a working `<AttributionControl>`, but the
Esri `<Source>` declarations at `:4776-4803` and `:4806-4812` **omit `attribution`**, so no control could ever
render it. Fix = supply the attribution; the control then switches to `maplibregl-compact-show` and renders
`© Esri, Maxar, Earthstar Geographics` (verified in a production build, guest origin, canvas 1051×804).
`terrain` is credited to `© OpenTopoMap (CC-BY-SA)` — crediting Esri for OpenTopoMap tiles would have been a
second wrong-attribution bug. `/app/map3d` is **auth-gated** (`App.tsx:239`, verified: it redirects to `/sign-in`
on both deployed and localhost), so its runtime state is **UNVERIFIED** and stays blocked on `OPT-003`; only the
code fact is recorded (`Map3DPage.tsx:251` sets Esri credit; the second, also-Esri source at `:255-259` does not).

**The fix initially caused an accessibility regression, and the regression rule caught it.** With attribution
present, the compact toggle `<summary>` became a real target and axe reported **`target-size` (serious,
WCAG 2.5.8)** — `/app/map` desktop read **2 rules / 3 nodes, `target-size (serious) ×1 — summary`** (`.qa/opt054/a11y-ts.log`), against
the artifact committed **before** this task on the same route: **0 rules / 0 nodes**. (The other 2 nodes in that run
are `focus-order-semantics (minor)`, which that invocation did not forbid — the forbidden count was 1.) The reason is invisible to a code
read: the element measures 44×44 with `min-height: 44px`, so it *looks* compliant, but its `<details>` parent is
only 24 px tall, so axe scored the **unobscured** area as **44×7 with a 2 px safe distance**. Fixed by
`compact={false}` in both surfaces (`MapPage.tsx:6089`, `MapCanvasZone.tsx:284`): no toggle exists to be too
small, and the credit is now permanently visible rather than collapsible — better for the licence as well as for
WCAG. Verified in the two post-fix gate runs (`.qa/opt054/a11y-full.log`, `a11y-final.log`): `target-size` **gone**;
desktop **2 rules / 3 nodes** = `color-contrast (serious) ×1` (A11Y-022, not this change) +
`focus-order-semantics (minor) ×2`; mobile **0 rules / 0 nodes**. `tsc --noEmit` 0, `eslint src/ --quiet` 0, build 0.

**One thing found that is NOT mine, stated so it isn't buried:** the same run then showed
`color-contrast (serious)` on the "Cached Geospatial Mode (Offline)" badge (`.bg-rose-50 > .sm\:inline`). It is
not caused by this change — the badge **does not exist on the deployed origin at all** (`querySelectorAll
('[class*="bg-rose-50"]').length`: deployed 0, local 2), it lives in a file this task never opened, and the
overlap hypothesis was tested and rejected (attribution y=778, badge y=9.5, intersection null at both
viewports). It renders only in the offline state localhost enters. **Corrected the same day by direct measurement** (six axe
reads of that one node): the colour pair is fine — `animation: none` gives **5.49:1**, an AA pass — and
`animate-pulse` (`opacity` min measured 0.5) is what drags it to **2.64 / 2.67 / 3.83:1** mid-cycle. So the defect is
an opacity animation on a text-bearing container, not a token choice, and any contrast gate must freeze the
animation first or it can pass by luck. Full write-up: `03` §14. Filed as `A11Y-022` rather than absorbed into this
task; **no owner, unfixed.**

Step 1 shipped as written, and its premise was re-verified from archived evidence rather than from prose:
`lh-page-001-desktop.json` → `server.arcgisonline.com` **156 requests** (single run, not an aggregate),
`lh-page-001-mobile.json` → **0** (the map never mounts on mobile), and `lh-page-008-*` shows `/app/map` uses
the already-preconnected `services.` host (48 desktop / 16 mobile). So the missing hint helps `/` only.
**Timing effect: NOT MEASURED, deliberately withheld** — concurrent Lighthouse agents are running on this shared
host, so `perf-matrix` first-request timings would be untrustworthy under the standing `PERF-000` caveat, and
`OPT-004`'s quiet-host baseline has not landed. DoD (a)(b)(c) met, (d) met by withholding. **(c) was already satisfied before this task shipped**: `07` §2 carries a
"Third-party tile payload, **named per host**" row (added 2026-10-08) that lists `server.arcgisonline.com`
156 req / 384 kB and `services.arcgisonline.com` 48 req / 536 kB desktop + 16 / 201 kB mobile as separate lines, so
the vendor-rollup blind spot Step 2 was written to close is closed and no `07` edit was needed. Reading the plan's
own DoD against the file rather than from memory is what turned up the fact.

---

### OPT-055 · Name and fix the landing page's image-decode exception (PERF-025)

**Priority** P2, with a defined path to P1 · **Complexity** S · **Status** **MEASURED 2026-10-09 — Step 2 complete,
fix decision deliberately NOT taken** · **Owns** PERF-025

**Problem.** The deployed landing page throws `InvalidStateError: The source image could not be decoded.` at desktop
viewport. It is the error behind `08` §3's long-standing "lowest best practices — PAGE-001 desktop — 96 (console
errors)" entry, which had never been named.

**Evidence.** `08` §7.4: both desktop rows whose `finalDisplayedUrl` was `/` (PAGE-001 and the PAGE-008 bounce) fail
`errors-in-console` with that message and report `best-practices = 0.96`; the mobile rows of the same document report
`1.00` and carry only the CSP notice. Source reports: `.qa/baseline-v2-evidence/full/baseline-v2/PAGE-001-desktop-*.json`.

**Root cause.** **NAMED — Branch A fired** (revised 2026-10-08, superseding this section's earlier "NOT ESTABLISHED").
`src/components/landing/TerrainHeroMap.tsx:370-374` declares the hero's `raster-dem` source as
`'demotiles-terrain': { type: 'raster-dem', tiles: ['https://demotiles.maplibre.org/terrain-tiles/tiles.json'], tileSize: 256 }`.
A `tiles` array must hold a `{z}/{x}/{y}` template; this one holds the source's own **TileJSON manifest**, so every
"tile" MapLibre requests returns a JSON document which the image decoder rejects. Reproduced with **zero app code** in
`ab33-demgate.json`: the arm with that manifest-as-template logged **19** decode errors over 87 `demotiles` requests,
the identical arm with a real `{z}/{x}/{y}.png` template logged **0**. The earlier constraints still hold and are now
moot: the `/` document has no `<img>`/`<picture>`, `grep -rln "createImageBitmap" src/` is empty, so the decode call is
MapLibre's.

**The obvious fix is falsified — this is why OPT-055 was still open.** The manifest advertises
`tiles: ["…/terrain-tiles/{z}/{x}/{y}.png"]`, `bounds [-180,-85.05,180,85.05]`, `maxzoom 12`. Direct probing shows that
advertisement is **false**: `0/0/0`, `3/4/2`, `4/8/5` return `image/png`, but `4/0/0`, `4/4/4`, `4/8/9` (Cape Town) and
**every z≥5 tile attempted, including the Mont Blanc demo area** `12/2102/1461`, return **404 with a 9379-byte HTML
body**. `demotiles.maplibre.org/terrain-tiles` is a small region-limited demo pyramid, so correcting the template to
demotiles converts JSON-decode failures into HTML-404-decode failures and still renders **no relief over Cape Town**.
**Step 1's Branch A is therefore insufficient as written** — the defect is not only a malformed key, it is a data
coverage gap for the region the product depicts.

- [x] **Step 1 — DONE, Branch A recorded** (see `06` PERF-025, 2026-10-08).
- [x] **Step 2 — DONE 2026-10-09 (measured). Decision NOT taken — see Result below.** All four variants were built
  in isolated trees and run at both viewports, warm and cold, 3 runs each. Instrument:
  `.qa/opt055/variant-probe.mjs`, evidence tracked at `docs/performance/artifacts/probe/opt055/`.
- [ ] **Step 3 — NOT DONE, deliberately.** "Fix at the source" requires choosing V1 or V3, and Step 2's own data
  says the choice cannot be made on the evidence produced: V1's benefit is a visual claim that the screenshots
  cannot support (they fail against a same-build control), and V3 deletes a shipped feature. Fixing the malformed
  `tiles:` key by retargeting demotiles was already falsified in Step 1's revision (region-limited pyramid).
- [ ] **Step 4 — NOT DONE:** no application code changed, so there is nothing to re-measure.

#### OPT-055 Result (2026-10-09)

| Step | Outcome | Evidence |
|---|---|---|
| 1 — name the defect | **DONE** — Branch A: `demotiles-terrain` declares `tiles: […/tiles.json]`, a manifest where a `{z}/{x}/{y}` template is required | `06` PERF-025; `artifacts/hero-map/ab33-demgate.json` (19 decode errors vs 0, zero app code) |
| 2 — variant matrix (cost) | **DONE** — V0 60 DEM req / **0.8 KB**; V1 15 req / **1,199.8 KB** (page 1,099 → **2,286 KB**); V2 85 req / 1,569.7 KB and **LCP 2,608 ms**; V3 0 req / 1,058 KB | `artifacts/probe/opt055/matrix.json` |
| 2 — variant matrix (errors) | **DONE, negative** — **0 decode errors in every cell**, warm and cold, both viewports. The exception does not reproduce on this host | `matrix.json` `decodeErrors_*`; `v0-nocache.json` |
| 2 — visual question | **FAILED ITS OWN CHECK** — V0 vs V1 map-region means 27.33 vs 27.94 against a same-build control spread of 27.33 vs 27.55; `compare` AE V0↔V1 2.98 % vs **V0↔V0b 2.91 %** | `shot-v0.png`, `shot-v0b.png`, `shot-v1.png`, `shot-v3.png` |
| 3 / 4 — fix + re-measure | **NOT DONE** — no shippable evidence; see "Not done, and why" | — |

**What this task found that was not in the plan.**

1. **PERF-025 is deployed-only.** The plan assumed a local reproduction would be available to fix against. It is not:
   locally every `demotiles.maplibre.org` response is HTTP 200 (`demHosts[].status {"200": 59}`), while the
   deployed-origin probes got 404 + a 9379-byte HTML body for the same tiles. The mechanism of that divergence is
   **not established**, and no claim is made about it — but the consequence is binding: a green local run can never
   close this finding.
2. **`positiveControlAllPassed` does not mean what it looks like here.** It is the CLS observer's control (force a
   shift, require the observer to see it). It is not evidence that the error channels work. The error-channel
   evidence is `errorCollectorAttached: true` — which is **false on every mobile run**, so the mobile zeros are
   uninstrumented and were excluded from the claim.
3. **The local Lighthouse best-practices 96 is a different bug.** Local mobile returned bp 0.96 with `consoleErrors`
   = a 404 and "No CSP found in enforcement mode" — not `InvalidStateError`. Two 96s, two causes; merging them would
   have produced a false closure. Local **desktop** Lighthouse is `NOT MEASURED`: both attempts produced a null LHR.
4. **A visual claim needs a same-variant control before it needs a diff.** Four screenshots of four builds are
   worthless without a fifth screenshot of one of them twice. With it, the V0/V1 difference disappears.

**Not done, and why.** No hero data source was changed. The measurement that Step 2 produced is a cost table, not a
benefit: V1 removes 45 same-URL requests and adds **1,187 KB** of page transfer on the most-visited indexable
document, against a `07` transfer ceiling this page already fails. Paying that requires a demonstrated visual gain,
and the delivered screenshots cannot demonstrate one (they cannot even separate two runs of the same build). V3 is
cheaper and is the option the campaign prohibits by default because it deletes a shipped feature. Choosing either on
this evidence would be a guess with a payload attached.

**Gate tails actually run for this task.** No application code was modified, so the repo gates were not re-run for
OPT-055 itself; the tree-wide tails (tsc / eslint / `test:quality` / gitleaks) are recorded under OPT-056 and
OPT-060 in this file and were run again at close-out.

**Step 2 brief as written on 2026-10-08 (kept for provenance — the measurements that replaced it are above).** A
keyless global DEM was verified working over Cape Town:
`https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png` with `encoding: 'terrarium'`, 200
`image/png` at every zoom probed (z8 91873 B/1.57 s · z9 72872 B/1.62 s · z10 71636 B/1.41 s · z11 32031 B/1.15 s ·
z12 31741 B/1.20 s · z13 39298 B/1.19 s · z14 81059 B/1.39 s · z15 68631 B/1.46 s). It was **not automatically the
right answer**: the campaign separately measured **237–347 DEM requests** at the shipped hero camera
(`ab32-arms.json`, `ab33-demgate.json`), so an uncapped terrarium source could ship hundreds of 32–92 KB raster tiles
on a marketing page. The four variants to build in an isolated worktree, measuring terrain request count, terrain
bytes, decode-error count and whether hillshade is visibly rendered, at BOTH the initial and the settled camera:
**V0** current (control) · **V1** terrarium with a low `maxzoom` so MapLibre overzooms a handful of coarse tiles ·
**V2** terrarium near the data ceiling · **V3** no DEM source, no `hillshade` layer, no `setTerrain()`.
V3 is a legitimate engineering answer and a prohibited shortcut at the same time: it **removes a shipped visual
feature**, so it may only be chosen with the visual loss stated plainly, never presented as free.

**One thing the brief asked for and the run did not deliver:** it says to measure "at BOTH the initial and the
settled camera". Every arm reported `camera: "14@55"` (settled) and the initial-camera column is absent, so the
initial-camera half of Step 2 is **NOT MEASURED**. At z14 the DEM fan-out is exactly what the brief feared, which is
why the settled-camera numbers are the conservative ones and the initial-camera gap is not load-bearing for the
decision taken.

**Regression risks.** Any change to the hero's media path risks LCP (the hero block), CLS (PERF-021's history on this
exact route) and SEO (the landing page is the primary indexable document). Mobile must be measured too — the error is
absent there today, so a fix that introduces it on mobile is a net regression.

**DoD.** (a) branch recorded with evidence; (b) `errors-in-console` score 1 on `/` desktop in a 3-run repeat of the
same route; (c) `/` desktop CLS still ≤ 0.011 and mobile ≤ 0.011 (the accepted residual band from PERF-021/#23); (d)
`/` a11y and SEO unchanged; (e) no new console entry on `/` mobile.

**Prohibited:** silencing the exception. A decode failure means content is not being shown; hiding the error converts
a visible defect into an invisible one and is exactly the "make Lighthouse happier" class the campaign bans.

---

### OPT-056 · Attribute and close `/sources/:sourceId` mobile CLS 0.096 (PERF-026)

**Priority** P2 · **Complexity** S · **Status** **VALIDATED 2026-10-09** (all five DoD items met with measured
numbers — Result block below) · **Owns** PERF-026, and closed two accessibility defects found by its own retest gate
(`03` A11Y-023)

**Problem.** `/sources/C0160000000000` measures CLS **0.0964 mobile** (range 0.0964–0.0969 across runs) and
**0.0471 desktop** — four thousandths inside the "poor" boundary on an indexable detail route that has never had a
baseline row.

**Evidence.** `08` §7.4 rows PAGE-007 mobile/desktop; source reports
`.qa/baseline-v2-evidence/full/baseline-v2/PAGE-007-*.json`. Notable: this is the *most stable* timing-class number in
the entire matrix, which is why it is quotable when almost nothing else in the same run is.

**Root cause.** **Was UNKNOWN, and was written here as unknown rather than guessed; now attributed by measurement.**
Every PAGE-007 report carried `shiftElements: []` despite a 0.096 CLS — the harness was not capturing shift
attribution for this row. The nearest analogue (PERF-021, lazy CSS flipping a container into flow) was a class match,
not a diagnosis, and PERF-022 is the house example of a plausible diagnosis that did not survive measurement. The
measured answer, which the guessed "async record content reflows the card" is **not**: the site `footer` is displaced
363.6 px **twice**, because the route commits its 915 px terminal not-found shell before its 551.4 px loading
placeholder (`isLoading` initialises `false`, `src/hooks/useSourceCatalog.ts:292`). See `06` PERF-026 for the
frame-rate table.

- [x] **Step 1 — harness: capture shift attribution.** `scripts/qa/perf-matrix.mjs` now populates `shiftElements` from
  the `layout-shifts`/`layout-shift-elements` audit details for every row (the field shipped under OPT-004's harness
  work). **Proven on this route, not asserted:** the OPT-056 A/B runs record the shifting node by name —
  `.qa/opt056/lh/full/opt056/OPT056-BEFORE-mobile-1.json` →
  `{"node": "CAPEWISE SPATIAL NODE • CITY OF CAPE TOWN…", "score": 0.09640}` and the same node at 0.04707 desktop.
- [x] **Step 2 — attribute.** The `.qa/cls-attrib.mjs` / `.qa/cls-cause.mjs` pair could not close this on its own —
  what worked was a purpose-built frame-rate probe (`.qa/opt056/cls-ab.mjs`, rAF sampling of `<main>` height, the
  footer rect and the `layout-shift` source list at once). Shifting node + reason written into `06` PERF-026.
  **A step-2 lesson worth keeping:** the 1-second-grid diagnostic (`diag.mjs`) reported the placeholder arriving
  *first* and the not-found shell *second*; the frame-rate trace showed the opposite order (shell at 303.3 ms,
  placeholder at 304.7 ms). A sampler coarser than the transition invents a causal story.
- [x] **Step 3 — reserve layout for the identified node** in `src/pages/SourceDetailPage.tsx`: the in-flight
  placeholder and the settled not-found state now render into **one** reserved `min-h-screen` shell instead of two
  sibling branches with different heights. Measured, 3 agreeing runs (see Result).

**Regression risks.** **SEO first:** this is an indexable public page in the sitemap, so a reserved-height container
must not clip the record content or leave a skeleton that never swaps — verify the rendered text is still present in a
browser after the change. Second: `03`'s `/sources` CLS history (CLS-REG-001) shows this route family shifts under
data-loaded state, so measure the list route again too, to prove the sibling was not re-broken.

**DoD.** (a) `shiftElements` non-empty for PAGE-007; (b) PERF-026's "root cause" line replaced with a node + reason;
(c) mobile CLS ≤ 0.05 with 3 agreeing runs; (d) `/sources` list-route CLS unchanged; (e) the detail page's record
content still present and readable in a real browser at mobile width.

**Result — VALIDATED 2026-10-09, all five DoD items met with numbers.**

| DoD | Met? | Measured |
|---|---|---|
| (a) `shiftElements` non-empty for PAGE-007 | **yes** | BEFORE names the footer at 0.09640 mobile / 0.04707 desktop; AFTER mobile run 2 records `shiftElements: []` with CLS **0** |
| (b) root cause = node + reason | **yes** | `footer` displaced 363.6 px twice; reason is the 915 px not-found shell committing before the 551.4 px placeholder (`useSourceCatalog.ts:292`) |
| (c) mobile CLS ≤ 0.05, 3 agreeing runs | **yes** | 0.00476 / 0.00476 / 0.00485 (from 0.19352) — −97.5 %; desktop 0.00116 / 0.00120 / 0.00124 (from 0.05937) |
| (d) `/sources` list route unchanged | **yes** | 0.01254 mobile / 0.00132 desktop before and after, identical to five decimals; seeded detail branch 0.00052 → 0.00052 |
| (e) record content still rendered in a real browser | **yes** | seeded detail byte-identical: h1 "City of Cape Town Open Data Portal", innerText 1,028 chars, 11 links; mobile-width screenshots compared side by side (`.qa/opt056/{before,after}-docs-mobile.png`) |

**What this task found that was not in the plan.** Two accessibility defects on the same node the CLS fix touched,
caught by running the a11y gate rather than by looking: the placeholder's `text-surface-500` on `bg-surface-950`
measured **4.24:1** (WCAG 1.4.3 fail) and the not-found state had no level-one heading. Both fixed in the same change
and filed as **A11Y-023** in `03`, with the phase-dependence caveat — the contrast node is only on screen during the
loading phase, so a gate that settles after the read resolves cannot see it, and axe reported 2 rules at 2500 ms and
1 at 9000 ms on the *same* unpatched build.

**Not done, and why.** The 0.00476–0.00485 residual (the loading block re-centring inside the unchanged shell) is left
open: it is 5 % of the Class-A ceiling, and closing it means fixing the placeholder's height — a P3 polish item, not
worth a second build cycle at this position. **The patched build has not been probed on the deployed origin**
(`capewise-fd-dev.web.app`) — the A/B is local `vite preview` of production builds, same tree both sides, which is the
comparable-condition rule but not a field measurement.

**Gates run for this change** (tails pasted from the actual runs, 2026-10-09):
`npx tsc --noEmit` → exit 0, no output. `npx eslint src/pages/SourceDetailPage.tsx
src/contexts/ConnectionHealthContext.tsx --quiet` → exit 0. `npm run test:quality` →
`SUMMARY passed=40 failed=0`, exit 0. `npm run security:scan` → `INF 742 commits scanned. … no leaks found`, exit 0.
**Nothing is committed** — `src/pages/SourceDetailPage.tsx` remains a working-tree change awaiting the user's
instruction.

---

### OPT-060 · Stop the offline badge from animating the text container's opacity (A11Y-022)

**Priority** P2 · **Complexity** XS · **Status** **VALIDATED 2026-10-09** (all five DoD items met with measured
numbers — Result below) · **Owns** A11Y-022

**Problem.** The connection-health badge in the authenticated app chrome renders its *offline* state with
`animate-pulse` on the `<button>` itself. WCAG 1.4.3 requires 4.5:1 for 14 px text at all times; because pulse fades
the whole container, the label and its own background fade together toward the header's composite and the ratio
collapses mid-cycle — while a user is being told a geo provider is down.

**Evidence.** `03` §14 and `docs/performance/artifacts/diagnostics/a11y-badge-contrast.json`: six axe 4.13 reads of one
live node inside one page load — **pass 4.54 @ opacity 0.5243, violation 2.67 @ 0.5190, violation 2.64 @ 0.7221,
violation 3.83 @ 0.8688, pass 4.79 @ 0.9636, pass 5.27 @ 0.9997**, and **pass 5.49 with the animation paused**.
`src/layouts/AppLayout.tsx:301` (`bg-rose-50 text-rose-700 border-rose-200 animate-pulse …`), icon at `:310`
(`WifiOff … animate-bounce`), composited over `HEADER.flex-shrink-0 = oklab(… / 0.9)` at 1350×900 on `/app/map`.

**Root cause.** The animation, not the colour pair. `rose-50 / rose-700` measures **5.49:1** at rest, already above the
AA line, so darkening the tokens would be fixing a number that is not broken. `animate-pulse` is
`opacity 1 → 0.5 → 1` (measured minimum 0.5243), and axe composites element opacity into both foreground and
background, which is how a compliant pair becomes 2.6:1.

**Proposed change.** Remove `animate-pulse` from the `<button>` class list on the offline branch and keep the
attention affordance on a **transform** animation instead — the `animate-bounce` already on the `WifiOff` icon, which
moves without touching opacity. One class deleted, no new CSS, no token change.

**Exact files / modules.** `src/layouts/AppLayout.tsx` (offline branch of the connectivity badge). Header comment
CHANGE NOTES must record why the pulse was removed, per §8.

**Dependencies.** None. Independent of OPT-004 and of the map work.

**Expected impact.** Accessibility: the node passes 1.4.3 at every phase of the animation instead of ~50 % of one
cycle. Nothing else moves — no bytes, no requests, no metrics.

**Regression risks.** (a) **Losing the salience cue** — a status badge that a provider is down should still attract
attention, so the change must keep a motion affordance rather than silently delete one; that is why the bounce stays
and is checked in the browser after the edit. (b) **Shared chrome** — this button renders on every `/app/*` route, so
the retest is a full-document `a11y-assert` on `/app/map`, not a scoped one, to prove no other rule (notably
`target-size`, which OPT-054 broke once already) regresses. (c) The `transition-all` on the same class list also
animates properties during hover; it must not be mistaken for the cause — it was present in the passing paused read.

**Validation procedure.** Same-tree build pair (`before` = current tree, `after` = one class removed), `vite preview`
on two ports, `/app/map` at 1350×900 where the badge renders offline because Firestore is unreachable locally.
Sample axe `color-contrast` **with the animation running** at ≥ 6 phase points per build and record the opacity plus
the computed ratio for each; then run the full `scripts/qa/a11y-assert.mjs` on both builds. The gate must not pause
the animation when judging the *after* build — passing because the sampler froze it proves nothing.

**Tests required.** No unit test exists for this; the browser probe is the test. `tsc`, `eslint`, `test:quality`,
`security:scan` after the edit.

**Rollback strategy.** Re-add `animate-pulse` to the same class list. One line, no state or data implications.

**DoD.** (a) ≥ 6 axe reads of the live badge on the `after` build, all `pass`, animation running, minimum sampled
opacity ≈ 1; (b) the `before` build still reproduces a violation in the same session (the counterfactual — without it,
(a) is just a quiet sample); (c) full-document `a11y-assert` on `/app/map` shows no new rule/node versus `before`,
with `target-size` explicitly checked; (d) the badge is still visibly animated in the browser (the affordance
survived); (e) A11Y-022 status → FIXED in `03` with the measured before/after table.

**Result — VALIDATED 2026-10-09, one class deleted, all five DoD items met.**

Same-tree production-build pair (`vite build --outDir .qa/a11y022/{before,after}` → `vite preview` on :4231 / :4232),
`/app/map` at 1350×900, badge forced into its offline branch with a real `navigator.onLine === false`, twelve axe
`color-contrast` reads of the live label at ~170 ms intervals **with the animation running**:

| DoD | Met? | Measured |
|---|---|---|
| (a) after: all reads pass, animation running | **yes** | **12/12 pass, 5.49:1 at every read, opacity pinned at 1.0**, `animationName: none` on the button |
| (b) before: counterfactual still violates | **yes** | **7 violations / 5 passes**, ratios `5.33, 5.27, 4.12, 2.77, 2.56, 3.05, 4.31, 5.26, 5.49, 5.04, 3.77, 2.77`, opacity 0.51–0.999, `animationName: pulse` |
| (c) full-document gate, no new rule/node | **yes** | `a11y-assert --forbid all --settle 9000`: BEFORE desktop **1 rule / 1 node** (`color-contrast`) → FAIL; AFTER **0 rules / 0 nodes** on both viewports → PASS. **`target-size` did not appear in either run**, so OPT-054's earlier regression class is not reintroduced |
| (d) affordance survived | **yes** | the `WifiOff` icon still reports `animationName: bounce`; only the opacity animation was removed |
| (e) `03` updated | **yes** | A11Y-022 row → FIXED; §14 carries the sweep table, both self-corrections and the honest bounds |

**Two corrections this task made to its own filing, recorded rather than smoothed over.** (1) A11Y-022 was written as
failing on "every `/app/*` route"; at 412 px the visible label is `hidden sm:inline` + an `sr-only` "Offline", so axe
had **0 nodes to score on mobile** both before and after — the measurable WCAG failure was **desktop-only at this
fixture**. (2) A clean local load no longer renders the offline badge at all (all four probed services answer from this
host), so the 09:40 reads could not be reproduced without the real offline signal; the counterfactual was rebuilt
explicitly rather than carried over from the earlier file.

**Not done / not claimed.** No performance metric was expected to move and none was measured — this is a correctness
change, and inventing a Lighthouse row for it would be noise. The other `animate-pulse` text pairs in the same chrome
(`AppLayout.tsx:214,283,295,304,330`, listed by A11Y-014) remain **unprobed**; this change does not claim to fix that
class. Local builds only, deployed origin not probed (the live build contains no such element).

**Gates run** (tails from the actual runs, after the edit): `npx tsc --noEmit` → exit 0;
`npx eslint src/layouts/AppLayout.tsx --quiet` → exit 0; `npm run test:quality` →
`SUMMARY passed=40 failed=0`; `npm run security:scan` → `no leaks found`; `git diff --check` → no output.
Working tree only — **not committed**.

---

### OPT-061 · **CLOSED REJECTED** — the "late `/` layout shift" it was created to attribute was the probe's own positive control (PERF-031)

**Priority** ~~P2~~ → **no defect** · **Complexity** — · **Status** **CLOSED REJECTED 2026-10-09, same day it was
opened** · **Owned** PERF-031, now retracted · **Found by** OPT-055's artifacts, 2026-10-09 — not by looking for it.

> **Retraction (2026-10-09, ~11:55 SAST).** This task was opened to attribute a 0.22222 desktop / 0.32787 mobile
> layout shift on `/`. It is **not a page event**. `.qa/opt055/variant-probe.mjs` line ~228 injects its own CLS
> positive control — `document.body.prepend(<div style="height:300px">)` — and samples `cls.value` immediately
> *before* the injection, which is why the value excludes it and the `cls.parts` array contains it. The magnitudes
> are viewport arithmetic: 300/900 × 600/900 = **0.22222** (desktop 1350×900) and 300/915 = **0.32787** (mobile
> 412×915). An independent instrument with no injected content (`.qa/cls-attrib.mjs`, 65-second settle, current-tree
> build) reports **desktop 0.0080 / mobile 0.0104** with a single early event each and **nothing at 31–57 s**,
> corroborating the published 0.0077 / 0.0104. **No application change is warranted and none was made.** The full
> record, including what the mistake teaches about instrument design, is in `06` §PERF-031.
>
> **The one instrument-hygiene action that does belong to this task, and is not scheduled,** because it is a change to
> diagnostic code the campaign owns rather than to the application: any probe that mutates the DOM to prove its own
> observers must tag the resulting entries (or write the control's value to a separate field) so a later reader
> cannot mistake it for an observation. `.qa/opt055/variant-probe.mjs`, `.qa/ab40-cls-cause.mjs` and
> `.qa/ab41-cls-mechanism.mjs` all use the same `document.body.prepend` pattern.
>
> **Cross-check performed while retracting:** `.qa/opt056/cls-ab.mjs` — the instrument behind PERF-026's
> 0.19352 session CLS — contains no `createElement`/`prepend`. That finding is unaffected.

The plan text below is the task **as written before the retraction**, kept so the reasoning that produced the false
positive remains auditable. Its Problem, Evidence, Root cause, Steps, DoD and Prohibited sections do not describe a
real defect.

**Priority** P2, with a defined escalation to P1 · **Complexity** S (attribution) then XS–S · **Status** Not started ·
**Owns** PERF-031 · **Found by** OPT-055's artifacts, 2026-10-09 — not by looking for it.

**Problem.** `/` records a layout shift of **0.22222 (desktop)** and **0.32787 (mobile)** that is excluded from every
CLS number this audit has published for the route, because it fires 31–57 s after navigation while the reads happen at
14 s and 30 s. Summed over the session, `/` is **0.2301 desktop / 0.3383 mobile** — over the 0.10 CWV line on the
site's most-visited indexable page — where the published figure is 0.0077.

**Evidence.** `docs/performance/artifacts/probe/opt055/{v0,v1,v2,v3,v0-nocache,opt059-prefix}.json`, field
`runs[].cls.parts`. Present in **34 of 34 runs**, both viewports, all four hero variants and the pre-OPT-059-Step-2
build, warm and cold. The magnitude is byte-identical across builds (0.22222 / 0.32787), which makes it a
deterministic geometry change rather than a data-dependent one.

**Root cause.** **UNKNOWN, deliberately.** The artifacts attribute it to a `div` with nothing further. PERF-026 is
the house example of a near-boundary CLS with no attribution and what that costs; PERF-022 is the house example of a
plausible cause that died on measurement. The timing candidates (auto-advancing carousel, scroll-reveal height
change, hero camera finishing, a lazily-mounted section) are named in `06` as *tempting and unsupported*.

- [ ] **Step 1 — attribute.** Run the existing `.qa/cls-attrib.mjs` / `.qa/cls-cause.mjs` pair (the tooling that
  closed PERF-021 and OPT-056) against `/` at desktop **and** mobile with a read window of at least 60 s, and record
  the shifting node, its displacement in px, and whether it is above the fold. Write the node + reason into `06`
  PERF-031, replacing "UNKNOWN".
- [ ] **Step 2 — decide severity from Step 1, not from preference.** Above the fold → P1 (mis-targeted-click risk
  for a reader still looking at the hero); below the fold and only visible while scrolling → P3.
- [ ] **Step 3 — only then** reserve layout for the identified node, smallest change, and re-measure 3 runs at a
  60 s window on both viewports.

**Regression risks.** `/` is the route with this audit's only published CLS **regression** history (CLS-REG-001) and
its fix (PERF-021) is the reason the current 0.0077 is good; a reservation that clips a section is the same failure
mode OPT-056 explicitly rejected. SEO: `/` is the primary indexable document — the rendered text must still be
present in a real browser after any change. A11y: re-run the full-document axe gate, because a late-shifting element
is also a late-shifting focus target.

**DoD.** (a) PERF-031's "root cause" line replaced with a node + reason; (b) session-window CLS for `/` measured at
≥ 60 s on both viewports, before and after; (c) severity re-declared from evidence; (d) if a fix ships: session CLS
≤ 0.10 on both viewports and the landing text unchanged in a browser.

**Prohibited:** capping the window to make the number match; deleting the late content because it shifts; a
`min-height` chosen from a screenshot rather than from the measured node.

---

## Dependency order (execute top to bottom)

```
OPT-001 ─┬─▶ OPT-002 ─▶ OPT-003 ─▶ OPT-004 ─┐
         └─▶ OPT-010 … OPT-018 (Wave 1, axe-verifiable, no gate needed)
                                             ├─▶ OPT-020 ─▶ OPT-021 ─▶ OPT-022 ─▶ OPT-023 ─▶ OPT-024
                                             ├─▶ OPT-030 … OPT-035   OPT-036 BLOCKED (escalate)
                                             ├─▶ OPT-040 … OPT-046   (OPT-045 owner gate; OPT-040 needs the
                                             └──────────────────────   capewise.co.za answer first)
                                                        └─▶ OPT-050 ─▶ OPT-051 ─▶ OPT-052

OPT-053 is independent of every chain above (single-file provider change, no gate, no owner decision) and may be
executed at any point; it must NOT be bundled into the OPT-023/OPT-024 hero-tile work — different host, path.

OPT-054 is also independent (one head element + one attribution check + a budget line). It is the only task in
this plan whose Step 0 can raise its own priority: if Esri raster attribution is missing on `/app/map`, that is a
licensing defect, not a performance one, and it goes first.
```

## Plan review gate — answered before any edit begins

| Question | Where it is answered |
|---|---|
| What are we fixing? | each task's **Finding** + 06/03/04 IDs |
| Why? | 00 (impact ranking), 07 (ceilings), 05 (per-route numbers) |
| Where is the evidence? | every task cites `artifacts/diagnostics/*` or a `file:line` pointer |
| What file is responsible? | the **Files** block of each task |
| What metric should change? | **Expected**/DoD per task; 07 §2 ceilings as the target set |
| How will we measure it? | *axe assertion*, *matrix*, payload/request counts; OPT-051 for the comparison |
| What might regress? | **Regression risk** per task + the two named regression rules |
| How will we test that? | Tests-required blocks (authorization suite, `test:quality`, map composition spec, before/after axe) |
| Is there a smaller/safer solution? | OPT-023 step 1 (measure before choosing), OPT-016 decide-by-experiment, OPT-034 as the cheap-first alternative to OPT-021, OPT-036 deliberately blocked |

### OPT-057 — Attribute and reduce the landing hero's desktop tile fan-out (owns PERF-027)

**Problem.** `/` desktop issues **1,104 requests** where `/` mobile issues **44** — a 25× asymmetry for the same
route in the same build, and 95.3 % of it belongs to two third-party raster hosts.

**Evidence (MEASURED & ATTRIBUTED, 2026-10-08 14:30 SAST).** Deployed origin, 3 runs per viewport, cold,
load-gated, `bounced=false`, `landed=/`, `docs/performance/artifacts/lighthouse-p001-host.json`; request counts
1,050–1,106 (spread 5.1 %, *stable* under the `08` §7.4 per-metric rule) vs 44 (spread 0 %). Host split, sums
asserted: `server.arcgisonline.com` 652 req / 80 kB, `demotiles.maplibre.org` 400 req / **1 kB**, first-party
`*.web.app` 34 req / 877 kB. Full write-up `06` §PERF-027; census `02` §4.1.

**Root cause — Step 1 is DONE (2026-10-08); hypothesis (a) is FACT, (b) is still open.** The hero declares its DEM
source with the wrong MapLibre key:

```ts
// src/components/landing/TerrainHeroMap.tsx:326-330  (as measured)
'demotiles-terrain': { type: 'raster-dem', tiles: ['https://demotiles.maplibre.org/terrain-tiles/tiles.json'], tileSize: 256 },
// src/components/landing/storyMapStyle.ts:71-77 declares the SAME source correctly:
hillshadeSrc: { type: "raster-dem", url: "https://demotiles.maplibre.org/terrain-tiles/tiles.json", … }
```

`tiles` must be a `{z}/{x}/{y}` template; the value supplied is a tileJSON **document** (`200 application/json`,
641 B, advertising `terrain-tiles/{z}/{x}/{y}.png`, `format: png`, `maxzoom: 12`, global `bounds`). Nothing is
substituted, so the page requests that one document 400 times. Coverage is **not** the problem — bounds are global,
which was checked rather than assumed. Full evidence: `06` §PERF-027, `02` §4.1.

Still open (b): whether the 652 `server.arcgisonline.com` requests are needed to paint the 1440×900 hero. Note
`audits['network-records'].details.items` is **absent under Lighthouse 13** (probed: 0 items), so distinct-URL
counting needs a CDP/Playwright capture, not these reports.

**Proposed change — deliberately not the obvious one-liner until the pixels are known.** Step 2 is a same-build A/B
of three variants on local production builds (`vite build --outDir .qa/ab/{current,url-key,tiles-key}`, `vite preview`
on separate ports, 1440×900, hero in view, ≥2 runs each):

| Variant | Change | What it must show |
|---|---|---|
| current | none (baseline) | 400 requests for one 641 B document — and record what the hero actually paints |
| `url:` | `tiles:` → `url:` (matches `storyMapStyle.ts`) | one tileJSON fetch + real terrain PNGs; hillshade/elevation visibly present |
| templated `tiles:` | `tiles: ['…/terrain-tiles/{z}/{x}/{y}.png']` | real terrain PNGs without the extra JSON fetch — fewer requests, but hard-codes what tileJSON exists to publish |

Choose by measurement; prefer `url:` only if it is not measurably worse — consistency with the sibling file is not a
reason to ship a regression. **Do not "fix" the count by deleting the DEM source**: that removes a visual product
feature to flatter a metric, which the objective prohibits.

**Exact files / modules.** `src/components/landing/TerrainHeroMap.tsx:326-330` (the key), consumed at `:354`
(`hillshade`) and `:436-439` (`setTerrain`). Secondary on the same source: document `maxzoom: 12` vs
`SETTLE_CAMERA.zoom: 14` (`:114-120`). `index.html:40` preconnects to the demo host — **out of scope** as a fix
(below). `storyMapStyle.ts` is correct and must not be edited. `TerrainHeroMap.tsx` is **not** in the other agent's
modified-file set, so this change is collision-free.

**Dependencies.** Requires nothing; `OPT-001`'s load gate is already in force and this row passed it.

**Expected impact.** Request count and connection churn on the site's highest-traffic route; the `07`
request-count budget line. **No LCP/CLS/TBT improvement is promised** — mobile already renders this route at 44
requests and its numbers are no better, so tile count is not proven to be the timing cost.

**Regression risks.** The hero map is a product feature. Removing or throttling tiles can leave the hero blank,
frozen, or visibly lower-resolution on large screens — that is functionality removal and is prohibited. Any
change must be verified by **screenshot and request count together**; a request reduction that changes what the
hero paints is rejected, not accepted.

**Named prohibited non-fix.** Adding `preconnect`/`dns-prefetch` for `server.arcgisonline.com` and closing the
task: it changes when requests start, not how many there are, and it would let the count be reported as "handled".

**Validation.** Re-run the targeted PAGE-001 × 3 both viewports with the current harness and compare
`requestsByHost` per host, not just the total; mobile must stay at 44; desktop tile hosts must be individually
accounted for. Then `npx tsc --noEmit`, `npx eslint "src/" --quiet`, `npm run test:quality`,
`npm run security:scan`.

**Rollback.** Single-component/style-config change, revertible by reverting the commit; no data or routing effect.

**Definition of done.** Both hypotheses resolved to FACT or explicitly rejected; desktop request count reduced
*with* a screenshot proving the hero still paints as before; mobile unchanged; `02` §4.1 and `06` PERF-027 updated
from HYPOTHESIS to a stated cause; `07`'s request-count line re-checked against the new number.

**Priority** P2. **Complexity** S.

---

### OPT-057 Step 2 — OUTCOME (2026-10-08): REJECTED, no code change shipped

The three-variant same-build A/B ran. Full numbers are in `06` PERF-027; the decision-relevant result:

| Variant | DEM requests | Terrain tiles fetched | Pixels vs the `current` noise floor |
|---|---|---|---|
| `current` (shipped) | **0** | 0 | noise floor itself: 0.252 / 0.57 % (run 2 vs run 1) |
| `url-key` | 1 (tileJSON, 318 B) | **0** | 0.563 / 1.10 % |
| `tiles-template` | **27** | **27, all z12** | 1.591 / 2.96 % |

**Neither variant is a performance fix.** `url:` produces a dead source (metadata fetched, no tiles). The templated
`tiles:` is the only configuration that makes the declared DEM real — and it *raises* the request count from 0 to
27. So the task's premise ("cut the hero's tile fan-out by fixing the DEM declaration") is falsified: the DEM
contributes nothing to the count today, and the count that matters is Esri, driven by a canvas measured at
**1440 × 2231** for a 900 px viewport.

**Deferred, not dismissed:** whether the hero *should* show terrain relief is a product decision now that it is
measurable (27 tiles at z12, `maxzoom: 12` clamping the z14 camera). If it is taken, it belongs to design, and the
validation rule from Step 2 still applies — screenshot plus request count together, never count alone.

**Tooling built for this step stays for reuse:** `.qa/ab27-build.sh`, `.qa/ab27-build2.sh` (patch → build → restore
with a `cmp` assertion), `.qa/ab27-patch.mjs` (exact-count needle replacement; refuses to write unless it matches
exactly once), `.qa/ab27-probe.mjs` (per-host census, canvas box, pixel stats, pixel diff, noise floor),
`.qa/ab27-worker.mjs` (worker-vs-main-thread request attribution). Artifacts: `.qa/ab27/probe.json`,
`.qa/ab27/worker.json`, 12 PNGs. `.qa/ab27-reconcile.mjs` exists but its Lighthouse pass dies on
`Inspected target navigated or closed`; use `scripts/qa/perf-matrix.mjs`, which already survives that.

**Definition of done — status:** both hypotheses resolved (Esri → FACT, canvas geometry; `demotiles` → REJECTED as
the mechanism, with one Lighthouse-vs-Playwright conflict left UNRESOLVED and named in `06`); no code changed, so no
regression is possible and the gates were not required.

### OPT-058 — Make the hero's layer toggles address the layers they name (owns PERF-028)

**Problem.** The hero's four layer toggles do not control the layers they name: the first click hides **all six**
hero overlay layers permanently, and the buttons keep reporting a state the map does not have.

**Step 1 — DONE 2026-10-08, and it falsified this task's opening claim.** `docs/performance/artifacts/hero-map/ab28-fiber.json`
(read-only fiber walk) and `docs/performance/artifacts/hero-map/ab29-interact.json` (click sequence) measured the live
map: at rest all six layers are `(unset)` → **visible**, not pinned to `none`. After the **first** toggle click all six
become `none` and never return, while `aria-pressed` still reads `true` for the toggles that were never clicked. So the
defect is real but **latent until the first interaction**, and it hides *every* layer rather than the one clicked.
The deciding test I wrote here ("needs the map instance exposed to the probe, which is a deliberate change to
`TerrainHeroMap`") was not needed — the React fiber tree yields the live instance with zero code change, so Step 1 was
completed as a pure measurement.

**UNBLOCKED 2026-10-08 15:14 SAST — OPT-059 Step 1 is complete.** Order matters: land OPT-059 Step 2 (hero readiness)
first, because until the ready body runs, the layers a corrected toggle would address are never *styled*, and
`hero-analysis-ring-fill` does not exist at all — the Analysis toggle has literally nothing to toggle. Then run this
task's Step 2 and re-run the click probe between the two so each change is attributed separately.

**NOW GENUINELY UNBLOCKED (2026-10-08 16:20 SAST) — OPT-059 Step 2 is implemented and measured, not just planned.** The
prerequisite named above is satisfied by measurement: `hero-analysis-ring-fill` and `hero-analysis-ring-stroke` read
`(unset=visible)` on the live map where they were MISSING in the same-tree before arm, terrain is applied and the
camera reaches `SETTLE_CAMERA` (`09` OPT-059 Step 2 outcome; `docs/performance/artifacts/hero-map/ab36-pair.json`). The
Analysis toggle therefore has a real layer to toggle from here on. Two cautions carried into this task: re-running the
`ab29-interact` click probe is still deliberately **not** done for OPT-059 (it is this task's instrument, and blending
the two changes would misattribute the result), and OPT-059's own added-request-count measurement is still outstanding,
so `requestsByHost` for PAGE-001 desktop ×3 should be captured once, on the build that carries **both** fixes.

**Evidence.** `TerrainHeroMap.tsx:498-511` compares `visibleLayersState` (`LayerToggleId`: `buildings|parcels|
analysis|flows`, `heroCanvasTypes.ts:61`) against MapLibre layer ids (`hillshade`, `hero-buildings-fill`,
`hero-parcels-fill`, `hero-parcels-stroke`, `hero-flow-lines`, `hero-labels`). Disjoint sets, so `visible` is always
`false` once the effect runs. `HeroSection.tsx:187-192` starts all four layers `true` and `:499` publishes that as
`aria-pressed`, but `:268-275` mounts the map without `visibleLayers`, so the child never learns it. The assertion
`id as LayerToggleId` compiles clean — verified with the repo's own `tsc --strict --target es2020`, exit 0 — so no
gate will catch a recurrence.

**Root cause.** Two vocabularies for the same concept with no mapping between them, plus a prop that is never passed.

**Proposed change.**
1. ~~Establish the runtime half first~~ — **done, see above.**
2. Only after OPT-059 Step 1: introduce one mapping the compiler can check — a
   `Record<LayerToggleId, readonly string[]>` from toggle id → layer ids, with `hillshade` and `hero-labels` given
   their own non-toggleable defaults — and pass `visibleLayers={layersAsIds}` from `HeroSection`.
3. Re-measure with the click probe, asserting the pair that matters: for each toggle, `aria-pressed` and the
   `visibility` of exactly that toggle's layers must agree, and clicking one toggle must not change any other
   toggle's layers.
4. The labels/parcels/flows must be *visible in the screenshot* before the request count is interesting.

**Exact files.** `src/components/landing/TerrainHeroMap.tsx`, `src/components/landing/HeroSection.tsx`,
`src/components/landing/heroCanvasTypes.ts` (if the mapping type lives there). None of the three is in the other
agent's modified set as of 2026-10-08 (`git status` checked at A/B time).

**Expected impact.** Correctness and a11y-state; a *worse* request count (vector tiles for `openfreemap-buildings`
and whatever the labels layer adds) is the honest price of the feature working. That trade is deliberate: the
objective's rule is user experience over a vanity number, and `07`'s request line is a budget to report against,
not a reason to keep layers invisible.

**Regression risks.** (a) Revealing layers increases Esri/OpenFreeMap traffic and could regress the `07` request
budget — measure, disclose, do not suppress. (b) The parcels/flows layers are the hero's visual identity; if design
chose the current bare look, the fix is to the `aria-pressed` state and the defaults, not the visibility. (c) Do not
"fix" it by hiding the toggle bar.

**Validation.** Screenshot before/after at 1440×900 plus the `06` PERF-028 pixel-diff method; `requestsByHost` from
`scripts/qa/perf-matrix.mjs` for PAGE-001 desktop × 3; then `npx tsc --noEmit`, `npx eslint "src/" --quiet`,
`npm run test:quality`, `npm run security:scan`, `npm run build`.

**Rollback.** One component + one parent prop; revert the commit.

**Definition of done.** For each of the four toggles, `aria-pressed` and the `visibility` of that toggle's own layers
agree, and clicking one toggle leaves the other toggles' layers untouched — shown by the click probe, not asserted.
`06` PERF-028's UNVERIFIED half is now closed; `03` must gain the `aria-pressed` control-state finding (WCAG 4.1.2)
because the mismatch is measured, not candidate.

**Priority** P1. **Complexity** S. **Ordering** — implement after OPT-059 Step 2 (readiness), not before.

### OPT-059 — Decide whether the hero's `load` failure is application code or harness (owns PERF-029)

**Problem.** Every side effect the hero puts inside `map.on('load')` is dead in the measured build: no terrain, no
analysis ring, no click-to-inspect, no `onReady`, camera frozen at `INITIAL_CAMERA`. Before any of that is "fixed",
the question of *where* it fails has to be answered, because the two answers imply opposite actions — one is a code
change, the other is a harness correction that must be retracted from the audit.

**Evidence (MEASURED 2026-10-08 14:17 SAST).** `docs/performance/artifacts/hero-map/ab30-attrib.json` (see its
README). `once('load')` attached at ≈1 s and never fired by 21 s in **all three** DEM variants; `isSourceLoaded`
false for `esri-dark-gray`, `esri-dark-gray-labels`, `demotiles-terrain`, true for `openfreemap-buildings`,
`hero-parcels`, `hero-flows`; **zero** `map.on('error')` events; **zero** failed requests; the only HTTP ≥ 400 on the
page was first-party `GET /api/health` → 404 (OPT-053's subject). `getTerrain()` null, `hero-analysis-ring-fill`
MISSING, zoom 10.8.

**Root cause — was HYPOTHESIS, now narrowed by measurement (see Step 1 outcome below).** The earlier framing offered
two alternatives — (a) an application/style defect, (b) a headless-Chromium/`vite-preview` raster-decode artifact —
and Step 1 eliminated (b) outright: the deployed origin, a headed browser and a 120-line no-app page all fail to
deliver `load` identically. Of the two candidates inside (a), the ESRI rasters are exonerated (they complete in 2.4–6.4 s
without the DEM) and the DEM key is exonerated for `load` specifically, leaving the `raster-dem` + `hillshade`
combination and the shipped camera's tile volume. The one difference that still separates my harness from the app —
`Worker failed to load` in every arm vs zero MapLibre errors in the app — is recorded as a bound rather than resolved,
and Step 2 is deliberately designed to be correct whichever mechanism the app is on.

**Proposed change — Step 1 is a three-arm test, and no code is touched by it.**
1. **Arm A — minimal reproduction.** Write `.qa/ab31-min.html`: one `<div id="m">`, one `new maplibregl.Map({...})`
   with exactly the hero's six sources and the hero's `INITIAL_CAMERA`, plus a `once('load')` timer. No React, no app
   bundle, no Tailwind. Serve it from the same origin the app preview uses. If `load` fires here, the hero's own
   configuration/effect code is implicated; if it does not, the library/environment is.
2. **Arm B — same page, headed.** Run Arm A with `chromium.launch({ headless: false })` under `xvfb-run` if needed.
   Headless-vs-headed is the single most likely confounder for WebGL raster decode.
3. **Arm C — deployed origin.** Run the fiber probe against `https://capewise-fd-dev.web.app/` (read-only, no
   credentials, no authenticated route involved) and record `loadFiredAt`, per-source `isSourceLoaded`, terrain and
   zoom. This is the arm that decides whether users are affected at all.
4. Only after A/B/C: if the failure is application code, the fix is to stop gating the ring/terrain/camera/`onReady`
   on a whole-style `load` (gate on the specific sources that must exist, e.g. `isSourceLoaded('hero-parcels')` or
   `once('idle')` with a bounded retry) — and the DEM key error from OPT-057 can be handled in the same change, now
   as a *visual* fix rather than a performance one.

**Step 1 outcome — COMPLETE 2026-10-08 15:14 SAST. All three arms ran, and the answer is "neither/or": the
harness is not the explanation, and the DEM key is not either.**

First, the reason Arm A failed last time was **my probe, not the app**: `maplibre-gl@6.11.2`'s
`dist/maplibre-gl.mjs` has **no default export** (verified: zero `export default` occurrences; the export list is
entirely named), so `import maplibregl from 'maplibre-gl'` aborts the rolldown build with
`[MISSING_EXPORT] "default" is not exported by "node_modules/maplibre-gl/dist/maplibre-gl.mjs"`. The app already does
the right thing — `import * as maplibregl from 'maplibre-gl'` (`TerrainHeroMap.tsx:66`, `maplibreConfig.ts:54`) — and
so does the corrected page. Three more fidelity corrections came out of re-reading the shipped style: `INITIAL_CAMERA.pitch`
is **62**, not 60 (`TerrainHeroMap.tsx:111`; MapLibre clamps it to 60 at runtime, so 62 is a dead value — recorded, not
fixed here); the style root declares **no `glyphs`** and has **no symbol layers** (all seven are raster / hillshade /
fill-extrusion / fill / line), so glyph fetching was never a candidate; and there is no `canvasContextAttributes`.
My first revision had invented all three, which is exactly how a bisect page ends up reproducing its own author.

Results (`docs/performance/artifacts/hero-map/ab32-arms.json` 7 arms headless+headed;
`ab33-demgate.json` 6 arms read at 14 s and 30 s):

| Arm | Style content | `load` | `loaded()` | notes |
|---|---|---|---|---|
| control | empty style | **279 ms** | true | the probe *can* reach `load`, so every row below is interpretable |
| B2 | 2 ESRI `raster` + hillshade-free layers | **6 350 ms** | true | 174 Esri requests, **0** decode errors → **the Esri rasters are exonerated** |
| B3 | B2 + `demotiles-terrain` (`tiles:[…tiles.json]`) + `hillshade` | **never** (14 s, 30 s) | **true** | all 3 sources `isSourceLoaded` true; **19** `The source image could not be decoded` over 87 requests |
| D7 | B3 with the DEM key swapped to `{z}/{x}/{y}.png` | **never** (14 s, 30 s) | **true** | **0** decode errors, 135 requests → the key changes the errors, **not** `load` |
| B3b/D7b | the two above at the shipped camera | never | false @14 s | **686** Esri + 237–347 demotiles requests; labels and DEM still unloaded @14 s |

So Step 1 produced three separate, usable conclusions:

1. **PERF-029 is an application-adjacent defect, not a harness artifact.** Arm C (deployed origin), Arm B (headed) and
   Arm A (no React, no app bundle, no Tailwind) all fail to deliver `load`. Retraction was a legitimate outcome of this
   task and is now ruled out by three independent paths.
2. **OPT-057's rejection stands, for a third reason.** B3 and D7 differ only in the DEM declaration and behave
   identically. Nobody may present the DEM key as the hero fix.
3. **The `load` event is not the reliable readiness signal for a style that contains a `raster-dem` source** — B3 and
   D7 reach `loaded() === true` and `isStyleLoaded() === true` with all three sources loaded and still never fire
   `load`, at 30 s. Whether the app's own missing `load` runs through that same mechanism is **NOT proven**, because
   every arm of my built page also logs `Worker failed to load. Check that the worker URL is correct.` while the app
   logs zero MapLibre errors (`ab30`). That single unresolved difference is stated here rather than papered over, and
   it is why Step 2's fix is written to be correct under **both** mechanisms.

**Exact files.** Diagnostic (already written, gitignored): `.qa/ab31/{index.html,main.js,vite.config.js}`,
`.qa/ab32-arms.mjs`, `.qa/ab33-demgate.mjs`. Tracked evidence: `docs/performance/artifacts/hero-map/`. Production
code to change in Step 2: `src/components/landing/TerrainHeroMap.tsx` only.

**Proposed change — Step 2 (unblocked, and now safe to implement).**
1. ~~Replace the `map.on('load', …)` gate at `TerrainHeroMap.tsx:434` with a **ready handler that is idempotent and
   driven by state, not by one event**: attach both `load` and `styledata`, and inside the callback run the body only
   once, guarded by `if (map.isStyleLoaded() && !readyRef.current)`. `styledata` fires repeatedly and
   `isStyleLoaded()` is the public predicate, so the hero becomes ready as soon as the map *is* ready even when `load`
   is never delivered. The guard keeps `setTerrain`/`setAnalysisRing`/`onReady`/the click handler from running twice —
   idempotence by state, not by a timer.~~ **FALSIFIED BY MEASUREMENT, and this is on the record deliberately.** This
   attempt was implemented first and probed: at 30 s it returned `terrain=null`,
   `hero-analysis-ring-fill` MISSING and zoom 10.8 — unchanged from the dead state — because **this app's style never
   completes at the shipped camera**, so `isStyleLoaded()` is never `true` and a gate that waits on it never opens.
   Whole-style readiness is not an available signal here (see Step 2 outcome below); the shipped gate is per-source.
2. Keep `prefersReducedMotion` handling as-is; the camera choreography stays inside the ready body (that is the
   feature, per risk (c) below).
3. Fix `INITIAL_CAMERA.pitch` 62 → 60 (or set `maxPitch`) so the declared intent and the rendered camera agree — a
   one-line correctness fix made legitimate by measurement rather than by taste.
4. Separately, and only as the *visual/console* fix it now is: give `demotiles-terrain` a real tile template or drop
   the source+`hillshade`, because leaving it means 87–347 requests per desktop hero load whose responses are JSON
   documents that cannot be decoded as images (PERF-025). This must not be sold as the PERF-029 fix.

 Disclose that making
the hero work may *add* requests (the ring/labels/parcels layers, plus terrain PNGs) and that this is the honest
price of the feature working, exactly as recorded for OPT-058.

**Step 2 outcome — IMPLEMENTED AND MEASURED 2026-10-08 16:20 SAST. Status VALIDATED for the readiness effect.**
One file changed, `src/components/landing/TerrainHeroMap.tsx`, **+22/−2** (the component is committed on `main` as of
this entry; no other production file was touched). Proposed-change items 3 (`INITIAL_CAMERA.pitch` 62 → 60) and 4 (the
DEM tile template) were **not** taken up — both are deliberately out of scope of this change, so the pitch stays a dead
declared value and PERF-025/OPT-055 stays open.

What shipped is the same idempotent-by-state idea as item 1, but gated on **content** instead of on whole-style
readiness, because item 1's gate measured dead (strikethrough above):

```
const HERO_GEOJSON_SOURCES = ['hero-parcels', 'hero-flows'];
const heroContentReady = () =>
  !!map.getLayer('hero-labels') && HERO_GEOJSON_SOURCES.every((id) => map.isSourceLoaded(id));
```

`runReadySideEffects()` is registered on `load`, `styledata` **and** `sourcedata`; it returns early unless
`heroContentReady()` and `!isReadyRef.current`, then `map.off`s all three listeners before running the unchanged body
(`setTerrain` → `setAnalysisRing` → `isReadyRef.current = true; onReady?.()` → click handler → the
`prefersReducedMotion`-gated `easeTo`). No timer was introduced as a gate, so the named prohibited non-fix is respected,
and `getLayer('hero-labels')` is in the predicate because the ring layers need it as their `beforeId` target.

Measurement (`docs/performance/artifacts/hero-map/ab36-pair.json` — a **same-tree** pair: two production builds of one
working tree, `trunk 6f4e940253`, differing in exactly this file; read-only fiber probe, chromium headless,
1440×900, dSF 1, `vite preview`, read at 14 s and 30 s with identical results; corroborated by an independent later read
of the final code in `ab35-verify.json`):

| Read on the live `map` | BEFORE | AFTER |
|---|---|---|
| `getTerrain()` | `null` | `{"source":"demotiles-terrain","ex":0.8}` |
| `hero-analysis-ring-fill` / `-stroke` | MISSING / MISSING | `(unset=visible)` / `(unset=visible)` |
| camera | z10.8, pitch 60, `[18.4241,-33.82]` (`INITIAL_CAMERA`) | z14, pitch 55, `[18.4241,-33.9249]` (`SETTLE_CAMERA`) |
| `loaded()` / `isStyleLoaded()` | false / false | **false / false** |
| six overlay layers, nine `aria-pressed`, canvas | visible / unchanged / 1440×2231 | **identical** — no regression |
| decode-failure console lines | 0 | 0 |

**Definition of done — Step 2, scored against the measurements rather than asserted.**

- `getTerrain()` non-null — **MET**, measured both sides of the pair.
- the ring layer present — **MET** for `hero-analysis-ring-fill` and `-stroke`. `hero-inspected-point` is still MISSING
  in both arms because it is created only by a click and the probe never clicks: that is not a pass and not a fail, it
  is unexercised.
- camera settled — **MET**, the readout equals `SETTLE_CAMERA`'s zoom/pitch/center (bearing was never read by the
  probe, so it is not claimed).
- `onReady` called — **INFERENCE, not measurement.** Nothing counts the callback; it is concluded from the ready body
  reaching its last statement (the scheduled `easeTo`) plus its position immediately before that statement in the same
  synchronous block. Stated as inference per §10 discipline.
- each shown in a screenshot pair at 1440×900 **and** in the probe readout — **MET for the probe; the screenshot pair
  exists** (`.qa/ab36-before.png` / `.qa/ab36-after.png`) but stays in the gitignored `.qa/` tree by the campaign's
  rule against committing enormous artifacts without reason; the pointer is recorded in `hero-map/README.md`.
- the added request count measured and reported — **NOT MET.** `ab36-pair.json` records `requests.total: 0` on **both**
  sides, i.e. that capture collected no request data, so the traffic the restored layers add is still unmeasured and
  regression risk (b) below is still open. `scripts/qa/perf-matrix.mjs` `requestsByHost` for PAGE-001 desktop ×3 is the
  deciding test and has not been run.
- OPT-058 unblocked — **MET**, and now genuinely: the layers a corrected toggle addresses exist on the live map.

**Bounds on this outcome (the ones that make it easy to over-claim).** `map.loaded()` and `map.isStyleLoaded()` are
still `false` at 30 s, so this change is *not* "the style now finishes loading" and must never be reported that way —
it removes the hero's dependency on those two flags. The deployed origin has **not** been re-probed with the fixed
build (ab31 proved the defect live; the live bundle is still the unfixed one), and no Lighthouse run was repeated, so
there is no CWV or category delta for this change anywhere in this campaign. The Step-1 harness bound also stands
carried forward: every arm of the bisect page logs `Worker failed to load` while the app logs zero MapLibre errors, so
that conclusion is a **mechanism candidate, not the app's proven root cause** — and the per-source gate is correct under
either explanation, which is why it was chosen.

**Gates run on the final code:** `npx tsc --noEmit` exit 0 · `npx eslint src/components/landing/TerrainHeroMap.tsx
--quiet` exit 0 · `npm run test:quality` `SUMMARY passed=40 failed=0` · `npm run security:scan` no leaks found ·
`git diff --check` clean. `npm run build` was exercised by the A/B builds themselves (both tails recorded above).

**Regression risks.** (a) A ready handler that runs on `styledata` can fire while a style swap is in progress — the
`readyRef` guard plus `isStyleLoaded()` is what bounds this; verify by screenshot, never by the probe alone.
(b) Restoring terrain + ring + labels raises Esri/demotiles traffic and can regress the `07` request budget — measure
with `scripts/qa/perf-matrix.mjs` `requestsByHost` for PAGE-001 desktop ×3, disclose the number, do not suppress it.
(c) Do not "fix" the missing camera settle by calling `easeTo` outside the ready body; the choreography is the feature.
(d) If Step 2 makes `onReady` fire for the first time, `HeroSection`'s `visibleLayers` path (OPT-058) becomes live in
the same release — land OPT-059 Step 2 first, then OPT-058 Step 2, and re-run the click probe between them.

**Validation.** The `.qa/ab29-interact.mjs` click probe re-run against the built app must now show `loaded=true`,
`terrain='demotiles-terrain'`, `hero-analysis-ring-fill` present and zoom moving off 10.8; then OPT-058's probe; then
`npx tsc --noEmit`, `npx eslint "src/" --quiet`, `npm run test:quality`, `npm run security:scan`, `npm run build`.
**Correction after Step 2 (2026-10-08): the `loaded=true` half of this criterion was derived from the discredited
whole-style-readiness approach and is withdrawn** — the measured state is `loaded()===false` **with** terrain applied,
the ring present and the camera settled. The remaining three criteria are the ones that mattered, and all three are
met. The `.qa/ab29-interact.mjs` **click** probe has deliberately not been re-run yet: it is OPT-058's instrument and
re-running it now would blend two changes into one measurement, per risk (d) below.

**Rollback.** One component, one event-name change plus a guard: revert the commit.

**Definition of done.** Step 1: **MET** (three arms recorded, harness defect found and corrected, attribution
published with its bounds in `06`). Step 2 (as written before the fix existed — scored item by item against the
measurements in the Step 2 outcome block above, which supersedes this paragraph): hero readiness demonstrably reached —
`getTerrain()` non-null **MET**, the ring layer present **MET**, `onReady` called **INFERENCE only, not measured**,
camera settled **MET**, each shown in a screenshot pair at 1440×900 *and* in the probe readout — **probe MET, screenshot
pair captured in gitignored `.qa/`**, the added request count measured and reported — **NOT MET, uncaptured**, OPT-058
unblocked — **MET**.

**Priority** P1. **Complexity** S for Step 1 (done), S for Step 2 (**done and confirmed S**: one file, +22/−2).
**Blocks** OPT-058 Step 2 — **block lifted 2026-10-08 16:20 SAST.**

**Named prohibited non-fix.** Adding `map.setStyle()`/`map.triggerRepaint()` calls, or replacing `load` with an
unguarded `setTimeout`, to make the side effects run. That is a brittle hack aimed at the probe's output, not at the
reason the sources never complete.



### OPT-062 · Prerender the public routes at build time (owns SEO-005, unblocks SEO-003 in full)

**Finding** `04` §SEO-005 · **Priority** P1 · **Complexity** M · **Status** **Planned — NOT authorized for
implementation.** Strategy chosen by the operator 2026-10-09 and recorded as
[`QDR-015`](../engineering/DECISION-RECORDS.md#qdr-015--seo-005-rendering-strategy); this task exists so the
decision has an owner, which is the defect that kept SEO-005 invisible for a day (a mis-cited pointer made a P1
look handled).

**Problem.** Every route is client-rendered (`index.html:116`; no SSR, no prerender), so a crawler that does not
execute JavaScript receives one homepage `<title>` and no body content on all 10 sitemap URLs. SEO-003 could only
be superseded *in part* for the same reason: its per-route title mechanism runs in a `useEffect` and therefore
never reaches the served HTML.

**Approach (chosen).** Render each **public** route to static HTML during `npm run build`, so the served document
already contains the route's title, meta description and above-the-fold text. `/app/*` stays client-rendered —
it is auth-gated and §12/§19.7 forbid optimising private surfaces for indexing without a product decision.

**Routes in scope** — exactly the sitemap's public set: `/`, `/sources`, `/sources/cct_open_data_portal`,
`/sources/google_maps_platform`, `/sources/google_street_view`, `/sources/google_solar_api`, `/sign-in`,
`/sign-up`, `/register-tenant`. `/app/map` is in the sitemap but is an application surface; whether it belongs
there is a separate open question in `04` §SEO-013 and is **not** resolved by this task.

**Files.** `vite.config.ts` (build step), possibly a new `scripts/qa/prerender-routes.mjs`; `index.html`
untouched; no router change; **no new dependency without stating its bundle and build-time cost first (§9 §L)**.

**Acceptance criteria.**
1. `npm run build` emits one static HTML per in-scope route, and `curl` against `vite preview` of that `dist/`
   returns the route's own `<title>` and non-empty body text **with JavaScript disabled**.
2. The existing `useEffect` title mechanism still wins on hydration — prerendered and hydrated titles agree, so
   there is no flash of a wrong title and no divergence between what a crawler and a user see.
3. Zero layout shift introduced: re-run the CLS gate on `/` and `/sources` (PERF-021/OPT-056 baselines) and show
   the numbers, because prerendered HTML that hydrates into a different tree is a CLS generator.
4. `tsc`, `eslint --quiet`, `test:quality`, `docs:links` and `security:gate` all pass with output tails.
5. Rollback is a config revert with no data or schema effect, and the SPA fallback in `firebase.json` still serves
   unknown routes.

**Explicitly out of scope.** Adopting Next.js/Angular or Firebase App Hosting (root §12 — no Blaze upgrade;
§19.5 — do not introduce Next.js from historical prose); serving different HTML to Googlebot than to users
(cloaking); any change to `capewise.co.za` DNS, certificates or Firebase Hosting domain attachment — that is
infrastructure owned by the operator, recorded in `QDR-016`, and no sitemap edit follows from it.

**Do not start this task without explicit authorization.** It changes the production build path.

No library replacement, no dependency addition, no memoization sweep, no blanket lazy-loading, no
preload-everything, no CDN/infrastructure work, no backend schema change, no destructive upgrade, no
score-only CSS or head tweaks, no touching `functions/lib`, no commits without instruction, and no
measurement claims made from the contended baseline that is currently on disk.
