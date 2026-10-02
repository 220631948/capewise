# SDD ledger — plan: .superpowers/sdd/udz-tax-intelligence/plan.md

- Branch: `feat/udz-tax-dossier-hardening`; base: `99886f0`
- Task 1: complete (gates green on 68cfc60 — tsc 0, eslint 0, tax suite 68/68,
  diff-check clean; verified by controller re-run, no re-review needed for a
  mechanical gate task absorbed by external commit)
- Task 2: complete (commit 8b3ca2e, exactly the 7 allowlisted files; review:
  SPEC PASS 5/5, QUALITY Approved; tax suite 79/79 with 11 new provenance
  assertions; tsc/eslint/diff-check green)
- Task 3: complete (commit f9e1cac, exactly the 2 allowlisted files; review:
  SPEC PASS 4/4, QUALITY Approved; tax suite 97/97 with 18 new §8 extraction
  assertions; tsc/eslint/diff-check green)
- Reviews: Task 2 clean, Task 3 clean, whole-branch APPROVE-WITH-NITS
  (no blocking issues). Fix rounds: 0.
- Integration: full `npx eslint --quiet "src/"` exit 0; `npm run build` green
  (vite 3.09s + server.cjs bundled); tax suite 97/97 on HEAD f9e1cac.
- Deferred minor findings: 6 total — 2 from Task 2 review (root untracked files;
  external edits to App/PricingSection/MapPage), 0 from Task 3 beyond 2 minors
  folded below, 4 final-review nits (regex bare-suffix tightening; valuation-sync
  button inert without valuation records; client retry-after for geminiLimiter;
  export-time modal warning once dossier export exists).
- Final checkpoint: branch feat/udz-tax-dossier-hardening at f9e1cac, 3 scoped
  commits on top of 99886f0; external uncommitted dirt (public/maplibre vendor
  + App/PricingSection/MapPage) is NOT ours — left untouched, needs owner triage
  before any PR. No push/merge performed (trunk protection).

## Post-campaign reconciliation (2026-09-14, ~12:33 SAST)

- External Gemini CLI agent merged our work (`ae75b21` merge of the UDZ range)
  and committed its own edits as `84eab50` (11 files, +57/-24): signin/signup
  aliases, PricingSection Link fix, address-fallback verdict guards (server +
  panel), RightDetailDrawer Shell/Content split (React #310 claim), AppLayout
  role="main", MapPage interactive-layer readiness gating, maplibre vendor
  2-line patches. Triaged coherent and benign; our UDZ scope untouched
  (`git diff f9e1cac HEAD -- <udz paths>` empty).
- Gates re-verified on HEAD `84eab50`: tsc 0, eslint 0 (all touched files),
  tax suite 97/97. Tree clean.
- Parallel Task fan-out for next-campaign recon failed with provider 429s;
  per budget policy (no blind retries) substituted controller-led recon —
  forensics + gate check + absorb-commit triage all completed directly.

## Reconciliation (2026-09-14)

- HEAD `99886f0`; worktree carries uncommitted UDZ tax-dossier WIP (11 modified +
  6 new files). Nothing reset or stashed; campaign builds on the WIP.
- Gates on WIP: `npx tsx scripts/test-udz-tax.ts` 68/68 PASS; `npx tsc --noEmit`
  FAILS (2 errors, turf type imports in UdzTaxService); `git diff --check` flags
  4 trailing-whitespace lines. Route order (`/api/layers/udz` vs
  `/api/tiles/:layerId`) verified safe; MapPage consumes `activateLayers` state.
- GitHub: open PR #43 (agent-docs compress, base main) and PR #29 (dependabot
  typescript 7.0.2, base master). No interaction; local branch is the work surface.
- Roadmap: Phases 0–4 largely done; Phase 5 lists dossier generation (5.3, Medium).
  This campaign hardens the tax-dossier WIP; full dossier export stays deferred.

## Rulings

- Ruling: Task 1 closed by gate evidence, not by its commit criterion —
  mid-task, an external "Gemini CLI Agent" committed the entire 17-file WIP as
  `68cfc60` (verified via git log/show; tree clean). That commit already used
  valid `GeoJSON.Feature<GeoJSON.Point>` types and absorbed the whitespace
  fixes, so the brief's tsc-failure premise was stale and criterion 5
  (allowlist-only commit) became unmeetable without a forbidden reset. Controller
  re-ran all gates on HEAD: tsc 0, eslint 0, 68/68, diff-check clean. Task 1 =
  complete; new base for Task 2 is `68cfc60` —
  cost if wrong: a concurrent external agent may still be editing this branch;
  mitigated by verifying status clean + exact BASE→HEAD diffs at each review.
- Ruling: proceed without an interactive scoping gate —
  the /boost command plus explicit "go" authorizes this exact SDD operating model,
  and the work continues existing branch WIP rather than starting new scope —
  cost if wrong: user wanted a confirmation pause; mitigated by local-only commits
  and no push/merge.
- Ruling: Task tool exposes no model parameter, so explicit per-role model
  selection is impossible in this environment; using general implementers +
  code-reviewer reviewers, sequential, one at a time —
  cost if wrong: higher spend than a cheap tier; accepted for reliability.
- Ruling: no browser validation in this campaign (headless env, no seeded auth);
  verification rests on tsc + eslint + targeted tsx suite + diff review —
  cost if wrong: UI regressions unseen; mitigated by small, additive UI diffs and
  a follow-up browser pass recorded as deferred work.
- Ruling: UDZ polygons treated as indicative approximations until replaced by an
  official dataset (Task 2 labels them as such) —
  cost if wrong: users over-trust boundaries; mitigated by explicit UI + evidence
  disclaimers.

## Deferred (minor review findings)

- Task 2 review MINOR: untracked files in repo root (implementer left untouched;
  out of remit; verify they are env/ignored and never committed).
- Task 2 review MINOR: external concurrent edits to `src/App.tsx`,
  `src/components/landing/PricingSection.tsx`, `src/pages/app/MapPage.tsx`
  present uncommitted in worktree — not ours, do not touch/commit/reset;
  Task 3 must confirm these are the ONLY tracked modifications before starting.

## Risks

- Hand-drawn UDZ geometry vs gazetted demarcations (addressed by Task 2).
- Hardcoded planner inputs mislead agent answers (addressed by Task 3).
- Dependabot TS 7.x bump (PR #29) may break `~5.8.2` assumptions — out of scope,
  flagged only.

## Deferred

- Full dossier PDF export with tax section (roadmap 5.3).
- Replacing indicative UDZ polygons with an official CoCT dataset.
- Browser golden-path pass for the tax studio (needs seeded auth + map runtime).
