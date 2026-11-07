<!--
FILE: docs/performance/08-LIGHTHOUSE-BASELINE.md
PURPOSE: The measurement record for this audit — exact test conditions, the master baseline table, and the
  ranked extremes that drive engineering priority. Everything here is lab data from synthetic runs.
LAST-VERIFIED: 2026-10-07 for §1–§6 (re-derived from docs/performance/artifacts/lh-page-*.json, Lighthouse 13.5.0,
  channel "node", reduced by scripts/qa/perf-extract.mjs to artifacts/diagnostics/metrics.tsv); §7, §7.1–§7.4 are
  2026-10-08 entries — §7.1–§7.3 describe the harness and §7.4 is the first completed 16-row deployed matrix.
CHANGE NOTES:
  - §7.4 (2026-10-08 13:50): the deployed matrix completed for the first time (exit 2, 15 detached rejections
    survived). All 16 rows still fail the 25 % rule, so §2 is NOT replaced. What it settles: the soft-404 mounts the
    full landing page (1,097 req / 1.55 MB desktop), §3's BP-96 console error is now named, four routes get their
    first payload/category baseline, and the per-host split did **not** arrive (the running process predates the
    harness edit). What it refuses to claim: any a11y improvement (PAGE-006 reports 1.00 alongside a failing axe
    audit — mutually exclusive, UNRESOLVED) and any `/app/map` regression delta (cross-build subject).
  - §7.1 replaces the remedy §7 originally recorded. The runner already caught per-run failures and retried; the
    crash was a DETACHED Lighthouse rejection, which Node 24 treats as fatal. Three guards (rejection recorder,
    wall-clock run cap, per-row wanted/failed accounting) were added and each verified separately.
  - n = 1 per row for the deployed target. No medians are claimed. The critical-path rows must be
    re-run 3× behind a load gate before any before/after table is produced.
  - Rows are the canonical PAGE ids from 01-ROUTE-INVENTORY §8. The seven auth-bounced alias rows are
    excluded from this table entirely, not averaged into it.
  - Timing columns are flagged CONTAMINATED where host load makes them non-comparable; payload,
    request-count, a11y and console columns are unaffected by load and stand as CURRENT.
-->

# 08 · Lighthouse Baseline

## 1. Test conditions (recorded before the scores, per the method)

| Condition | Value | How known |
|---|---|---|
| OS / arch | Linux (Kali) `7.1.5+kali-amd64`, x86-64, **12 cores** | `uname`, `nproc` |
| Browser | Google Chrome (headless=new), `/usr/bin/google-chrome`, driven by chrome-launcher | Lighthouse `channel: "node"` |
| Lighthouse | **13.5.0** | `lighthouseVersion` in every report |
| Node / npm | Node v24.15.0, npm 11.14.1 (repo targets Node 22; **CI installs 22** — a real divergence) | `node -v`, `.github/workflows/ci.yml` |
| Application build | **Production** — `vite build` (Vite ^8.3.5, rolldown), never the dev server for scoring | build command |
| Target | deployed Firebase Hosting SPA `https://capewise-fd-dev.web.app` (primary), local `vite preview` on `127.0.0.1:4173` from `dist-perf` (secondary reference) | report `requestedUrl` |
| Build identity | **not recorded for §2** — the omission that made "is this the same subject?" unanswerable (§7.2). Recorded as of 2026-10-08 12:49: deployed entry JS `index-OTJhu-kH.js`, deployed CSS `index-BTkAmk6g.css`; the working-tree build emits `index-ClF1zG3Y.js` with the **same** CSS hash, which is how the §2 build was shown to have moved | `curl https://capewise-fd-dev.web.app/`, `dist/index.html` |
| Categories | performance, accessibility, best-practices, seo | `configSettings.onlyCategories` |
| Throttling | **`simulate`** — `rttMs 150`, `throughputKbps 1600`, `cpuSlowdownMultiplier 4` | `configSettings.throttling` |
| Mobile viewport | `screenEmulation` 360×800, DPR 2, `mobile: true` | `configSettings.screenEmulation` |
| Desktop viewport | 1350×900, DPR 1 (matrix default in `scripts/qa/perf-matrix.mjs`) | runner source |
| Cache | cold (storage reset per run) | default runner behaviour; `--cache warm` sets `disableStorageReset` |
| Max wait | 25,000 ms navigation budget | `configSettings.maxWaitForLoad` |
| Auth state | **anonymous only** — see the bounce finding in 01 §6 | `finalDisplayedUrl` |
| Page state | default landing state per route; empty/heavy/error/dialog states **not yet measured** | scope gap |
| Known limitation | host load average **14.4** during collection (parallel agent browsers); results in `Other` main-thread inflation and TBT instability | `/proc/loadavg`, `ps` during the run |

## 2. Master baseline — deployed target, valid rows only (n = 1)

| Page ID | Route | Device | Perf | A11y | BP | SEO | FCP | LCP | TBT | CLS | SI | TTI | Req | Transfer | JS |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| PAGE-001 | `/` | mobile | 63 | 100 | 100 | 100 | 1,394 | **4,019** | 1,038 | 0.022 | 3,888 | 7,089 | 42 | 743 kB | 600 kB |
| PAGE-001 | `/` | desktop | **40** | 100 | 96 | 100 | 445 | 1,831 | 1,484 | **0.258** | 4,578 | 10,945 | **335** | **1,299 kB** | 972 kB |
| PAGE-002 | `/sign-in` | mobile | 89 | 100 | 100 | 100 | 1,236 | **1,236** | 399 | 0.001 | 3,467 | 6,885 | 38 | 657 kB | 513 kB |
| PAGE-002 | `/sign-in` | desktop | 62 | 100 | 100 | 100 | 648 | 1,742 | *11,136* | 0.001 | 1,281 | 16,121 | 38 | 657 kB | 513 kB |
| PAGE-005 | `/sources` | mobile | **34** | 96 | 100 | 100 | **5,452** | **12,788** | 999 | 0.000 | **23,363** | 14,435 | 36 | 587 kB | 446 kB |
| PAGE-005 | `/sources` | desktop | 46 | 96 | 100 | 100 | 1,615 | 3,463 | 463 | 0.001 | 9,558 | 5,661 | 36 | 587 kB | 446 kB |
| PAGE-006 | `/app/map` | mobile | 38 | 96 | 100 | 100 | 1,366 | **12,804** | **43,114** | 0.000 | 7,343 | **60,973** | 103 | 1,346 kB | **1,149 kB** |
| PAGE-006 | `/app/map` | desktop | 42 | 96 | 100 | 100 | 426 | 3,363 | 5,437 | 0.000 | 5,079 | 12,217 | 135 | 1,320 kB | 1,149 kB |

Italics = timing value contradicted by the same route's opposite form factor (load contamination, see §4).
Excluded: 14 reports whose `finalDisplayedUrl` was `/sign-in` (alias rows 009, 010, 021, 025, 029, 037, 038).

### LCP breakdown, as reported by `lcp-breakdown-insight`

| Row | TTFB subpart | Element render delay | LCP element |
|---|---|---|---|
| PAGE-001 mobile | 539 ms | 986 ms | text block in the hero |
| PAGE-001 desktop | 183 ms | 1,346 ms | hero content |
| PAGE-002 mobile | 277 ms | 264 ms | form heading block |
| PAGE-006 mobile | 251 ms | **8,822 ms** | `<p class="text-base text-surface-300 …">` "Enterprise spatial analytics" — a **text** LCP, 278×156 px |
| PAGE-005 desktop | 10,182 ms ⚠ | 4,707 ms | inconsistent with the row's own 3,463 ms LCP → UNRESOLVED |

Read the map row properly: **97 % of the worst LCP in the audit is render delay on a text node with a
251 ms TTFB.** No network, image or font fix can move that number; it moves only when the code that
blocks the main thread stops blocking it. The `/sources` desktop subparts do not sum to its LCP, so that
cell is reported as anomalous rather than reinterpreted to fit a story.

## 3. Ranked extremes (priority input, not a scoreboard)

| Question | Answer | Value |
|---|---|---|
| Lowest performance score | PAGE-005 `/sources` mobile | 34 |
| Worst LCP | PAGE-006 `/app/map` mobile (PAGE-005 mobile 12,788 ms is a close second) | 12,804 ms |
| Worst TBT | PAGE-006 `/app/map` mobile | 43,114 ms |
| Worst TTI | PAGE-006 `/app/map` mobile | 60,973 ms |
| Worst CLS | PAGE-001 `/` desktop | **0.258** (mobile same route: 0.022) |
| Lowest accessibility | PAGE-005, PAGE-006 (both form factors) | 96 — **but read `03` §1 before using this number**: failing axe audits can carry zero weight in Lighthouse 13's a11y aggregation, so 96-vs-100 is not a reliable outcome measure (`08` §7.4 re-confirms it: `/app/map` scores 1.00 while still failing `label-content-name-mismatch`) |
| Lowest SEO | none | 100 across all rows — and see 04 §2 for why that score is misleading |
| Lowest best practices | PAGE-001 desktop | 96 (console errors) |
| Largest transfer | PAGE-006 mobile | 1,346 kB |
| Largest JS | PAGE-006 both | 1,149 kB |
| Most requests | PAGE-001 desktop | **335** (vs 42 mobile — see 02 §4) |
| Highest measured script evaluation | PAGE-006 mobile | 9,668 ms (`bootup-time` numeric) |

## 4. Why no median is quoted, and the contradiction that proves it

The same route cannot cost 11,136 ms of TBT on desktop and 399 ms on mobile when desktop runs
**unthrottled CPU** and mobile is simulated at 4× slowdown. Every bounced row shows the same inverted
pattern on `/sign-in`, which is the tell that the cause is the host, not the page: during collection the
machine carried load average 14.4 on 12 cores with two Lighthouse Chromiums resident, and the fingerprint
in the traces is `mainthread-work-breakdown → Other ≈ 15 s` against `Script Evaluation ≈ 0.4 s`
(PAGE-002 desktop). Starved threads produce long tasks that belong to no bundle.

Therefore:
- **Valid and load-independent (CURRENT):** category scores for a11y/BP/SEO, transfer sizes, request
  counts, per-chunk unused JS, console errors, axe failure nodes, LCP *element* identity, and the two
  extreme TBT/LCP rows (43 s and 12.8 s on the map are far outside any plausible contamination band for a
  38-point page whose script evaluation is 9.7 s — the route is genuinely heavy).
- **Not valid (UNRESOLVED):** any median, any cross-run delta, any claim of "improvement", and the
  `/sign-in` desktop TBT. Re-collection is serial, with a load gate, at 3 runs per critical row.

## 5. Secondary target (local `vite preview` from `dist-perf`), for reference only

`scripts/qa/perf-matrix.mjs --tag baseline --repeats 3` completed PAGE-001 mobile ×3 before it was
stopped to end the contention; medians of those three: **perf 53, LCP 8,892 ms, TBT 665 ms, CLS 0.0005**,
TTFB ≈ 4 ms (localhost). An earlier single smoke run on the same target gave FCP 3,758 ms, LCP 5,874 ms,
44 requests, 851 kB. These rows prove one thing and are used for nothing else: **the multi-second TTFB
figures on `/sources` are a deployed-host/network effect, not the application**, because the same build
served locally answers in single-digit milliseconds.

## 6. Instrument now in place

| Tool | Purpose | Status |
|---|---|---|
| `scripts/qa/perf-matrix.mjs` | repeatable matrix (route × form factor × repeats × cache), full reports + compact summary | CURRENT |
| `scripts/qa/perf-extract.mjs` | reduces reports to `metrics.tsv`, `by-file.tsv`, `diagnostics.json`; flags `VALID`/`BOUNCED` | CURRENT |
| load gate (proposed) | refuse to start / pause between runs while `loadavg(1)` exceeds a threshold, and stamp each run with the load it ran under | **PROPOSED — OPT-000 in 09** |
| authenticated harness (proposed) | Playwright sign-in → CDP → Lighthouse, asserting `landed === requested` | **PROPOSED — OPT-001 in 09** |

No field (real-user) data source exists for this project, so **every CWV number in this audit is lab
data**. `max-potential-fid` and TTI are lab estimates; no INP is reported, because none was measured.


## 7. Attempted quiet-host re-baseline (2026-10-08, OPT-004) — failed at run 2, and what that proves

**State: UNRESOLVED. No medians are published by this section.** The one measurement gap in this report is that
every timing row is n=1, because the host was never quiet long enough to trust a median. Today's window looked
different: `load average 2.50 / 4.78 / 8.52` on 12 cores (`nproc` = 12, `uptime` at 11:54 SAST) — the quietest
reading recorded in the campaign. So the re-baseline was attempted, properly detached, and it failed.

Attempt, in full (script retained at `.qa/quiet-baseline.sh`, gitignored):

1. `npm run build` → fresh `dist/` **including today's OPT-034 change** (so the after-state is what gets measured).
2. `npx vite preview --host 127.0.0.1 --port 4173 --strictPort` — bound to `127.0.0.1` explicitly, because the
   route file targets `http://127.0.0.1:4173/` and vite otherwise binds `localhost`/`::1` only. Served `200`.
3. `node scripts/qa/perf-matrix.mjs --routes docs/performance/artifacts/routes.json --out .qa/quiet-2026-10-08
   --tag quiet --repeats 3` → **8 routes × 2 devices × 3 repeats = 48 runs**.

Result:

```
START 2026-10-08T11:57:23+02:00 load=3.35/12
PREVIEW pid=2086729 ready=200
PAGE-001 mobile run 1/3
  PAGE-001 mobile run 2/3
Error: Protocol error (Runtime.evaluate): Inspected target navigated or closed
    at async checkForQuiet (lighthouse/core/gather/driver/wait-for-condition.js:239:7)
MATRIX exit=1 load=7.88/12
END 2026-10-08T11:59:45+02:00
```

Two things this failure adds to the record, both consistent with everything else in this report:

- **The host did not stay quiet.** Load went **3.35 → 7.88** during a 2½-minute window, i.e. it doubled back
  toward the contamination level the baseline was collected at (14.4). A quiet-host re-baseline on this machine is
  a race against another agent, not a schedule you can pick. Any "just wait for a quiet moment" plan for OPT-004
  must therefore assume it will be interrupted and be *resumable per row* — the current runner dies on the first
  failed row instead of recording it and continuing.
- **`checkForQuiet` is the fragile seam, not the page.** The crash is Lighthouse's own CPU-quiet wait losing its
  CDP target while the SPA is still navigating — on `/`, the landing route, not an exotic one. That is a harness
  limitation to fix before the medians can exist, and it belongs to OPT-004 rather than to the routes.

### 7.1 Correction to the remedy recorded above (same day, after measurement)

The retry recipe as first written here was **wrong**, and the log proves it. It said to "make `perf-matrix.mjs`
catch a per-run `LighthouseError`, mark that row `errored`, and continue". That code already existed at the moment
of the crash: `runWithRetry()` at `:253` retries twice, the per-run `catch` is at `:311`, and a zero-run row is
pushed as `error` at `:315`. Decisive evidence they never fired — `grep -c retry .qa/quiet-matrix.log` → **0**.
A rejection that bypasses an awaited `try/catch` can only be a **detached** one (Lighthouse rejects a poll promise
nobody awaits), and Node 24's default `unhandledRejection` behaviour is *fatal*. Reproduced deliberately with
`.qa/scratch/probe-detached.mjs`: a detached rejection carrying the same message and the same `protocolMethod`
own-property prints a byte-for-byte equivalent report — code frame at the `new Error(…)` site, the `{ … }`
own-properties block, `Node.js v24.15.0`, `exit=1`. **INFERENCE from FACT:** the crash class was never "an error
the runner failed to handle" but "an error the runner could not see".

Three guards were added to `scripts/qa/perf-matrix.mjs` on that reading, each separately verified:

| Guard | What it does | Verification actually run |
|---|---|---|
| `process.on('unhandledRejection')` | records `{at, message, protocolMethod, stack}` into `detachedErrors`, keeps the matrix alive; the array is written into the summary and counted on stderr | **live, in the real pass** (see below): the same rejection fired on `PAGE-001 desktop run 1/3`, was recorded, and the matrix continued to `run 2/3`. Isolated probe `.qa/scratch/probe-guard.mjs` confirms the mechanism: `MATRIX COMPLETED, detachedErrors = [ … ]`, `exit=0` |
| wall-clock `--run-timeout-ms` (default 180 000) around every run | an abandoned chain that never settles can no longer hang the matrix; the launched Chrome handle is published to the caller and killed in the `finally` | forced end-to-end: `--run-timeout-ms 4000` on a real route → `retry 1/2`/`2/2` lines, `!! … failed: RUN TIMEOUT after 4000ms`, matrix **continued** to the next device |
| `wantedRuns` / `failedRuns` / `short` per row | a median built from fewer runs than requested is visible in the data instead of implied by silence | same run: rows carried `runs=0 wanted=1` with `failedRuns[0] = {stage:"lighthouse", load1:2.41, msg:"RUN TIMEOUT…"}` |

The forced-failure pass ended `wrote … (2 route/device rows)` + `ERRORED 2 row(s) have zero usable runs — never
table these` + **`MATRIX_EXIT=3`** — a non-zero exit that still leaves a usable summary, which is the property the
campaign needed and did not have.

**Residual, stated rather than papered over:** the timeout path cannot kill a Chrome that has not finished
launching yet, because the handle does not exist at that instant; such a run is cleaned up by `runOne`'s own
`finally` once Lighthouse's internal `maxWaitForLoad` (25 s) trips. Chrome process count across the forced-failure
pass moved 44 → 45 on a host where other agents are launching browsers continuously, which is not attributable
either way and is recorded as **not measured**.

**Integration proof — the crash recurred in the wild and this time the matrix survived it (same day, second
attempt).** On the re-baseline pass, `PAGE-001 desktop run 1/3` hit the identical failure and the runner kept going:

```
  PAGE-001 mobile run 1/3
  PAGE-001 mobile run 2/3
  PAGE-001 mobile run 3/3
PAGE-001 mobile: perf=0.51 lcp=5723ms tbt=923ms cls=0.01044664028211553 load1=4.5
  PAGE-001 desktop run 1/3
  host busy (load1 6.28 > 6.00), waiting 15s
  ~ unhandled rejection recorded (1): Protocol error (Runtime.evaluate): Protocol error (Runtime.evaluate): Inspected target navigated or …
  PAGE-001 desktop run 2/3
  host busy (load1 13.72 > 6.00), waiting 15s
```

This matters more than the isolated probe: it is the **same protocol error, on the same route, at the same point in
the audit** that terminated the 2026-10-08 11:57 pass, and the pass now continued to the next run instead of
exiting 1. `PAGE-001 mobile` also completed all three repeats — the row that had killed the earlier attempt at
`run 2/3`. The rejection count is carried in `summary.detachedErrors`, so the surviving row is auditable rather
than silently repaired.


What remains true meanwhile: no median, no field data, and **no INP or field-CLS claim anywhere in this campaign**.
Counts, payload bytes, request counts, unused-JS-by-file, axe results and console evidence are load-insensitive and
unaffected by this failure — which is exactly why OPT-034 was validated with a read counter rather than a TBT delta.

### 7.2 The third attempt was measuring the wrong subject entirely (2026-10-08, found by inspection after measurement)



The host-load story above is real but secondary. The controlling defect is simpler: **OPT-004's command measures the
secondary target while §2 and `07` describe the primary one.**

| Link in the chain | Evidence |
|---|---|
| `09` OPT-004 Step 1 says `node scripts/qa/perf-matrix.mjs --tag baseline-v2 --repeats 3` | no `--routes`, so the harness default applies |
| Harness default routes file | `scripts/qa/perf-matrix.mjs` `arg('routes', 'docs/performance/artifacts/routes.json')` |
| Every row in that file is local | 8/8 URLs are `http://127.0.0.1:4173/…` (dumped 2026-10-08) |
| §1 declares the primary target | `08` §1 "Target" row: deployed `https://capewise-fd-dev.web.app` (primary), local `vite preview` (secondary reference) |
| §2 is that primary target | §2 heading "deployed target"; `artifacts-baseline/lh-page-001-{mobile,desktop}.json` `requestedUrl` = `https://capewise-fd-dev.web.app/` |

So attempts #1–#3 could never have produced numbers comparable with §2, and `baseline-v2` as named in the plan would
have replaced `07`'s CURRENT column with a different subject's measurements. The harness's own note — "never edit the
route list mid-campaign" — was obeyed literally while the real problem was that **no deployed-target matrix existed
as a file at all**. The untracked `routes.json` was local-only from the start.

**Control that was supposed to prove the two subjects are the same build — and does not (corrected within the same
hour it was written).** This section first asserted "no deploy was run during this campaign, so deployed is still the
build §2 measured." That was published before it was measured. Measuring it contradicts it:

| Probe (2026-10-08, 12:49 SAST) | Result |
|---|---|
| deployed CSS asset (`curl https://capewise-fd-dev.web.app/`) | `assets/index-BTkAmk6g.css` |
| freshly built working-tree CSS asset (`dist/index.html`) | **the same** `index-BTkAmk6g.css` |
| `grep -c 'position:absolute!important'` deployed / local | 1 / 1 |
| JS entry asset deployed / local | `index-OTJhu-kH.js` / `index-ClF1zG3Y.js` — different |

**INFERENCE:** the deployed CSS already matches the post-fix source tree, so at least one deploy happened after §2 was
collected (2026-10-07T11:13). The differing entry-JS hash is consistent with the uncommitted OPT-034 edits and says
nothing about CSS, so it does not refute the inference. **Consequence:** `baseline-v2` is *not* a repeat of §2's
subject. It is the first median baseline of the **current deployed build**; §2 remains the record of the 2026-10-07
build, and the two must never be joined into one series — that would be the same category of error wearing a better
label.

**The behavioural test that settles whether the hero fix is actually live is already running:** §2 logged `/` desktop
CLS = 0.258. If `baseline-v2`'s deployed desktop row comes back near that, the fix is not on the host; if it comes
back well under 0.10, it is. **PENDING** — the CSS rule alone is not proof, because Tailwind emits
`position:absolute!important` for *any* `absolute!` usage, not only the hero container.

**Root cause worth naming:** §1 and §2 never recorded a **build identity** (entry-JS and CSS asset hashes) for the
target, so "same subject" was an assumption nobody could check — including me, twice in one hour. A row has now been
added to §1; every successor table must state the hashes it measured.

**Remedy still valid:** `docs/performance/artifacts/routes-deployed.json` (same 8 PAGE IDs, origin rewritten to the
deployed host), dispatched 12:41:10 with `--tag baseline-v2 --repeats 3 --require-landed 1
--quiet-timeout-ms 900000` (the OPT-002 bounce gate is on because 14 of 22 §2 reports measured `/sign-in`).

**Incidental data from the invalid pass, kept because it was measured — labelled secondary-target reference, NOT
`baseline-v2`, never to be tabled against §2:**

| row | runs | load1 | perf | LCP | TBT | CLS | Req | Transfer |
|---|---|---|---|---|---|---|---|---|
| PAGE-001 mobile (`/` local) | 3/3 | 5.49 / 5.87 / 5.59 | 0.49 / 0.43 / 0.47 | 5,335 / 6,667 / 6,147 | 989 / 1,255 / 1,005 | 0.0113 / 0.0104 / 0.0146 | 44 / 44 / 44 | 850 / 851 / 850 kB |
| PAGE-001 desktop (`/` local) | 1/3 | 5.10 | 0.25 | 11,475 | **75,116** | **0.0027** | **924** | 1,624 kB |

Two things follow, and only one is a confirmation:

1. **Desktop CLS 0.0027 on the current build** is a third, independent observation of the PERF-021 fix — this time
   through Lighthouse rather than `.qa/cls-attrib.mjs` — against §2's deployed pre-fix desktop CLS of 0.258.
2. **924 requests vs §2's 335** for the same route and form factor is **unexplained**. HYPOTHESIS: on desktop `/`
   the hero MapLibre tile/glyph fetch count tracks viewport, zoom and tile-cache state, so request count is *not*
   the load-insensitive counter §4 assumed for that row. TEST (now running): the three desktop `/` repeats in
   `baseline-v2` expose intra-route request spread; if it exceeds 25 %, `07`'s request-count budget for PAGE-001
   desktop must be restated as a range rather than a number. **Not concluded.**

**Gate-calibration question, stated not resolved.** TBT 75,116 ms was recorded at `load1 = 5.10`, i.e. *inside* the
OPT-001 gate (`cores 12 × 0.5 = 6.0`). Either the row is contaminated and the threshold is too permissive on a box
that also runs interactive Chrome sessions, or the local desktop hero genuinely costs that much. **NOT MEASURED** —
`09` OPT-004's DoD does not depend on answering it, but `07`'s TBT target does.

**Dispatch-script hygiene defect (mine, and the reason not to reuse `.qa/quiet-baseline3.sh`):** it printed
`PREVIEW pid=2120859 ready=200` while that process had already exited with `Port 4173 is already in use`
(`.qa/quiet-preview.log`); the readiness `curl` was answered by an **orphaned preview from an earlier attempt**
(pid 2086745, since stopped). The served content was *not* stale — the response referenced the current
`dist/index.html` hashes — but a readiness probe that can be satisfied by a different process is not a readiness
probe. The deployed run needs no preview at all, so the failure mode is removed rather than papered over.

### 7.3 The `/` desktop request count is not a number, it is a range (2026-10-08, from the three deployed `baseline-v2` desktop repeats)

This closes the HYPOTHESIS raised in §7.2 ("924 requests vs §2's 335 is unexplained") using the deployed runs, so the
attribution is made on the primary target rather than on the local preview. Counts, unlike timings, are
load-insensitive on this host, which is why three rows measured at `load1` 5.03–5.56 are admissible evidence at all.

| `baseline-v2` deployed `/` | run 1 | run 2 | run 3 | median | spread | §2 (n = 1) |
|---|---|---|---|---|---|---|
| requests, **desktop** | 778 | 912 | 997 | 912 | **219 = 28.1 %** | 335 |
| of which third-party | 743 | 877 | 962 | 877 | 29.7 % | — |
| requests, **mobile** | 44 | 44 | 44 | 44 | **0 %** | 42 |
| of which third-party | 16 | 16 | 16 | 16 | 0 % | — |

**Verdict — the desktop row is REJECTED under OPT-004's own rule** ("reject any row whose intra-route spread exceeds
25 % and record why"). It is not tabled, not averaged into anything, and not allowed to set a budget.

**Why, with the evidence that decides it.** Every extra desktop request is third-party, and the mobile row — which
renders the hero as its `ReducedMotionFallback` because `HeroSection` returns `"fallback"` below 767 px — never varies
at all (44/44/44, third-party 16/16/16). So the variance is not network noise: it is the **live hero MapLibre map
requesting tiles/glyphs for whatever viewport it settles on**, and the fan-out is ~740–960 requests per load, not the
285 originally recorded. §2's 335 was one sample of a quantity that has no stable value, taken from a build that has
since been replaced (§7.2) — so that cell was never the fact it looked like.

**What this changes elsewhere:** `07`'s request-count ceiling for PAGE-001 desktop cannot be a single number, and
OPT-023's "`request count ≤ 45`" DoD is unreachable on desktop while the hero pulls from a tile host at all — it is
met on mobile today (44). The finding raises the priority of OPT-024 (self-host glyphs/sprite, retire
`demotiles.maplibre.org`): that fan-out, not payload, is what leaves the landing page's desktop request count
with no stable value. Recorded in `09` at OPT-023/OPT-024.

**Propagation, completed 2026-10-08:** `07` §2's request row relabelled (its "excluding tiles" label had never
matched its own 335, which `02` §4 shows as 158 Esri + 127 maplibre tile requests) and its desktop ceiling
withdrawn; `02` §4 item 1 marked n = 1 and understated; `06` PERF-002's impact/benefit restated and
**PERF-020 raised P2 → P1**; `00` §5.5 gained the OPT-024 row.
**The caveat carried into all of them:** 743 / 877 / 962 is Lighthouse's *all third-party origins* count. The
repeats were never split by host, so the share belonging to `demotiles.maplibre.org` (OPT-024's scope) versus
Esri tiles (OPT-023's) is **UNATTRIBUTED** — the only per-host split on record is this single 2026-10-07
sample. Neither task may claim a request reduction equal to the third-party total until `perf-matrix.mjs`
counts requests per host, which is now written into OPT-024's DoD.

**Cross-check, 2026-10-08 13:15 — the new per-host field reproduces the mobile third-party number exactly.**
One verification run of deployed PAGE-001 mobile (`.qa/hosttest-evidence`, tag `hosttest`, `--repeats 1`, taken to
prove the field exists, **not** to measure the site) reported `network: 44` and
`requestsByHost`: `capewise-fd-dev.web.app` **27** (first-party) + `(non-host)` **1** + `fonts.gstatic.com` 3 +
`firestore.googleapis.com` 3 + `apis.google.com` 2 + `capewise-fd-dev.firebaseapp.com` 2 + `www.googleapis.com` 2 +
`services6.arcgis.com` 2 + `fonts.googleapis.com` 1 + `capewise-fd-dev-api.azurewebsites.net` 1. The externals sum
to **16**, which is the same 16 that `originSummary`'s Third-party kind gave in all three mobile repeats above — two
independent derivations of the same quantity agreeing. The host cells also confirm PERF-002's root cause
independently: **no `demotiles.maplibre.org` entry appears on mobile at all**, because that viewport never mounts
the hero map. **Per-host desktop numbers did NOT arrive with the next pass after all** — the completed matrix in §7.4
was launched before the field existed and carries none; see the correction recorded in `02` §4.

**Not claimed:** no causal link from request count to the desktop TBT/LCP values in the same rows — those repeats were
taken on a contended host and are timings, so they stay out of any table for the reason §4 gives.

## 7.4 The first completed matrix (2026-10-08 12:41 → 13:50 SAST): timings still rejected, four other things settled

`.qa/baseline-v2-deployed.sh` finished for the first time — 8 routes × 2 form factors, 3 repeats on PAGE-001 and
PAGE-006 and 2 on the rest, cold cache, load gate 6.00 on 12 cores, 15 detached Lighthouse rejections survived,
wall clock 1 h 09 m, **exit 2**. Subject: the deployed Firebase Hosting SPA (`capewise-fd-dev.web.app`), entry JS
`index-OTJhu-kH.js`. Source: `docs/performance/artifacts/lighthouse-baseline-v2.json` (16 rows) and the 36 reduced
per-run reports under `.qa/baseline-v2-evidence/full/baseline-v2/`.

**Every one of the 16 rows fails the 25 % intra-rule on at least one metric, so §2's table is not replaced and no
median is published in its place.** Spread is `(max − min) / min`; a row whose minimum is 0 (four TBT rows measured
no blocking at all) is shown as `n/a` rather than as infinite, because a percentage of zero is not a measurement.

| Row | Device | FCP spread | LCP spread | TBT spread | SI spread | Verdict |
|---|---|---|---|---|---|---|
| PAGE-001 `/` | mobile | **443 %** | **74 %** | n/a (min 0) | 20 % | reject |
| PAGE-001 `/` | desktop | **72 %** | **72 %** | 7 % | 3 % | reject |
| PAGE-002 `/sign-in` | mobile | 0 % | 1 % | n/a (min 0) | 0 % | reject on FCP floor only |
| PAGE-002 `/sign-in` | desktop | **40 %** | 18 % | **109 %** | 12 % | reject |
| PAGE-003 `/sign-up` | mobile | 2 % | 2 % | **119 %** | 3 % | reject on TBT only |
| PAGE-003 `/sign-up` | desktop | 11 % | 14 % | **46 %** | 16 % | reject on TBT only |
| PAGE-004 `/register-tenant` | mobile | **574 %** | **27 %** | **657 %** | **170 %** | reject — worst row in the matrix |
| PAGE-004 `/register-tenant` | desktop | **25 %** | 1 % | **54 %** | **43 %** | reject |
| PAGE-005 `/sources` | mobile | **350 %** | **49 %** | **370 %** | **31 %** | reject |
| PAGE-005 `/sources` | desktop | **28 %** | 5 % | **76 %** | 6 % | reject |
| PAGE-006 `/app/map` | mobile | **644 %** | 2 % | **1 %** | **25 %** | reject on FCP/SI only |
| PAGE-006 `/app/map` | desktop | **65 %** | 8 % | **2 %** | 10 % | reject on FCP only |
| PAGE-007 `/sources/:id` | mobile | **193 %** | **340 %** | **33 %** | **38 %** | reject |
| PAGE-007 `/sources/:id` | desktop | 4 % | 1 % | **201 %** | 13 % | reject on TBT only |
| PAGE-008 unmatched → `/` | mobile | 1 % | 11 % | **79 %** | **30 %** | reject (and see bounce below) |
| PAGE-008 unmatched → `/` | desktop | **52 %** | 4 % | **1 %** | 1 % | reject on FCP only |

### The row-level rule is the wrong unit of rejection, and this matrix proves it

Look at what the rule throws away. PAGE-006 desktop TBT is **53,817 ms with a 2 % spread across three runs** and its
LCP is 11,168 ms at 8 %; PAGE-006 mobile TBT is **103,360 ms at 1 % spread**; PAGE-007 mobile CLS is
0.0964 with a range of 0.0005 (0.5 %). Those are stable numbers. They are currently unquotable only because
**FCP** — the single most host-sensitive metric in the set — swung 644 % in the same row. Rejecting a 1 %-spread
TBT median because an unstable FCP shares the row does not reduce error; it destroys evidence.

**PROPOSED correction to OPT-004's own acceptance rule (not a relaxation):** apply the 25 % test **per metric**, mark
each cell `stable` / `rejected`, and refuse the rejected cells exactly as now. The unstable metric stays out of the
table; the stable one becomes quotable with its spread printed beside it. The rule exists to stop quoting unreliable
numbers, and reliability is a property of a metric, not of a row. Recorded as a step inside OPT-004, not as a new
task, because the harness already computes per-metric min/max.

### Four things the completed matrix settles

1. **The soft-404 (SEO-006) is not a stub page — it mounts the landing page and pays for it.** All four PAGE-008
   runs bounced to `/` (`finalDisplayedUrl`), and `curl -o /dev/null -w '%{http_code}'` returns **200** for
   `/definitely-not-a-route` and for `/sources/DOESNOTEXIST`. The bounced desktop row transferred **1,097 requests /
   1,551,727 bytes**; the same route family that should be a nothing-response costs more than `/app/map` (135 /
   1,351,237). SEO-006's evidence line gains a payload figure it never had. **Harness consequence:** the run exited 2
   *only* because `--require-landed 1` was applied to a probe whose entire purpose is not to land. The guard is
   correct for every other row and structurally unsatisfiable for PAGE-008; `routes-deployed.json` needs a per-route
   `expectLanding: false` (OPT-004 step). This is why a complete matrix reported failure.
2. **§3's "PAGE-001 desktop BP 96 (console errors)" now has a named error.** Both desktop rows that landed on `/`
   fail `errors-in-console` with `InvalidStateError: The source image could not be decoded.`; the mobile rows of the
   same document do not carry it (best-practices 1.00 there). It is a deployed-origin error, so it is **not** the
   PERF-022 case (Maps-key referrer, `/app/map`, local origins only) and it is not dev-only. Filed as **PERF-025**.
   A source-image decode failure at desktop viewport on the marketing landing page is a visible-content question
   before it is a score question, which is why it is filed rather than noted.
3. **`/app/map` and `/` desktop block for tens of seconds reproducibly.** `/app/map` TBT 103,360 ms mobile / 53,817 ms
   desktop at 1–2 % spread; `/` desktop 77,581 ms (7 %) and the same document seen through the bounce row 75,342 ms
   (1 %), while every non-map route on desktop stays under 700 ms in the same matrix. Two independent rows landing on
   the same document agreeing to within 3 % is not host noise — the magnitude is a property of those two documents
   under the desktop profile. **What is NOT claimed:** the mechanism. §4's contamination story explains the FCP
   columns in this table; it does not explain a 1 %-spread 53-second TBT, and no causality is asserted here. The test
   that would decide it is recorded in PERF-025/OPT-023 scope: one row, 3 runs, same build, hero map not mounted.
   Also **not claimed:** that 53,817 ms is a regression against §2's 5,437 ms. §7.2 established that the deployed
   build moved between those two collections, so the pair is a cross-subject comparison. It is logged as
   **REGRESSION-CANDIDATE**, and only a same-build A/B may convert it into a delta.
4. **Coverage quadruples on the load-independent columns.** `/sign-up`, `/register-tenant`, `/sources/:sourceId` and
   the unmatched route have never had a baseline row at all. They now have request counts, transfer bytes and
   category scores: `/sign-in` 38 / 670,934, `/sign-up` 37 / 667,932, `/register-tenant` 35 / 665,852,
   `/sources` 43 / 697,402, `/sources/:id` 46 / 675,782 (mobile figures; desktop transfer agrees within 0.3 %).
   Four of those routes were unmeasured in §2 and none of them exceeds 46 requests — the request-count problem is
   confined to the two routes that mount a map, which is the same conclusion PERF-002/PERF-024 reach from the
   opposite direction.

### The accessibility column must NOT be read as an improvement

All 16 rows report `accessibility = 1.00` with zero spread, against §2's 96 on `/sources` and `/app/map`. That looks
like the a11y wave paying off and it is **not quotable as such**: PAGE-006's reduced reports list
`label-content-name-mismatch` among their failing audits in all six runs while the category still scores 1.00.

The mechanism is already documented, in this audit's own words — `03` §1 item 2: failures that fire "barely moved the
score, which strongly suggests the failing audits carry low or zero weight in Lighthouse 13's a11y aggregation", with
the test named (`categories.accessibility.auditRefs[].weight`). A zero-weight audit can fail forever without denting
the category score. So this is **not a contradiction and not a harness bug** — it is the score-gaming trap `03` §1
and `06` PERF-008 warn about, observed a second time. Two things follow, and both are corrections to what an earlier
draft of this section claimed:

1. **No accessibility improvement may be inferred from 96 → 100.** The scores differ, but a category score whose
   failing audits can be weight-0 is not an outcome measure. §3's "lowest accessibility 96" stays as the record; the
   claim that would need `03`-grade evidence (node counts per rule, from axe, not the category number) is not
   available in these artifacts because the stored node count for that violation is `0` — which is a genuine
   harness-extraction gap, just not the one this section first blamed.
2. **`/app/map` still fails `label-content-name-mismatch`**, while `03` A11Y-001 is marked VALIDATED on the strength
   of `/` re-measuring 1 → 0. Recorded against A11Y-001 where it belongs.

**UNRESOLVED** stands on the a11y delta, with the same test `03` §1 already specifies: read `auditRefs[].weight` for
`label-content-name-mismatch` and `target-size`, and gate CI on axe node counts rather than on the category score.
This is precisely the class of claim the audit has been correcting all week, so it is caught here rather than
published.

### What did not arrive: the per-host split

`02` §4 and `07`'s new per-host budget row both point at "the next `perf-matrix` run", which "now emits
`requestsByHost`". **This run does not contain the field** — `grep -c requestsByHost` on the v2 artifact returns 0,
and none of the 16 per-run reports carry it, while the single-run verification at 13:15 (`02` §4's cross-check,
tag `hosttest`) does. INFERENCE, chain stated: the matrix process started 12:41 and runs one long-lived Node process
for all 16 rows; `requestsByHost` was added to `perf-matrix.mjs` at ≈13:10 during the hosttest work; a running Node
process does not pick up edits to its own module. So every row in this matrix was measured by pre-edit code even
though later rows were timed after the edit. Consequence: **the `/` desktop third-party fan-out is still
UNATTRIBUTED by host** — the 912 median here (consistent with §7.3's 743/877/962 range, and the bounce row's 1,097
now the largest single observation on record) cannot be split between Esri tiles and `demotiles.maplibre.org`, so
neither OPT-023 nor OPT-024 may convert it into a claimed reduction. The cheapest discharge is a targeted
`--routes` re-run of PAGE-001 desktop × 3 with the current harness, not another full matrix. Corrected in `02` §4.
