# SDD ledger — plan: .superpowers/sdd/dossier-trust/plan.md

- Branch: `feat/property-intelligence-package` (worktree moved here by external
  agent; was `feat/udz-tax-dossier-hardening`); base: `b90e315`
- Campaign start (UTC): 2026-09-14T10:39:52Z
- Task 1: complete (commit 8f48567, 3 allowlisted files; review SPEC 5/5 PASS,
  QUALITY Approved; suite 23/23; gates green)
- Task 2: complete (commit 21ea451, 5 allowlisted files; review SPEC PASS,
  QUALITY approve-with-nits; suite 18/18; gates green)
- Task 3: complete (commit bafdaa0, 4 allowlisted files; review APPROVED, no
  blocking issues; dossier suite 50/50 = 23 T1 + 27 new; udz-tax 97/97 intact)
- Reviews: T1 clean, T2 approve-with-nits, T3 approve, whole-branch READY
  (no blocking issues). Fix rounds: 0. Campaign end (UTC): 2026-09-14T11:41:53Z
  (~62 min, inside 60-90 target).
- Integration: full `npx eslint --quiet "src/"` exit 0; `npm run build` green;
  dossier suite exit 0 (23 T1 + 27 T3); udz-tax 97/97; tsc 0.
- Deferred: T3 reviewer nits (useMemo deps if buildTaxSection grows; shared test
  constants); T2 minors (hermetic-only tests by design; 401 console.info noise);
  owner decisions (TECH_DEBT/RISK gitignore handling; push/merge).
- Final checkpoint: branch feat/property-intelligence-package at bafdaa0,
  3 scoped campaign commits on b90e315. New foreign untracked file appeared
  post-gates (`src/components/property/PropertyOverviewCard.tsx`) — NOT ours,
  left untouched. No push/merge (trunk protection).

## CHECKPOINT 0 — highest-value problem (2026-09-14T10:39Z)

Fabricated figures in the client-ready PDF dossier (P0 integrity) + ungated
expensive AI actions (P0 security/TD-1). Verification reserve (20%) + recovery
(10%) reserved before any implementation.

## Discovery evidence

- `src/components/report/PropertyPDFReport.tsx:61` erf-digit risk score;
  `:60` hardcoded 1.8km; `:72` R1.85M fallback; `:73-81` invented 3.8% history;
  `:122` "Verified Spatial Record"; `:170` "High (AVM)". 4 call sites:
  RightDetailDrawer/ReportGeneratorPanel (via pdfGenerator), ParcelDetailPage,
  ProjectDetailPage (direct print refs).
- `server.ts:1074-1099` chat/insights ungated (only limiter); areaSummary gated
  at `:1115-1124` (pattern to mirror). Client callers: geminiService (5 proxy
  paths), AIZoningPanel:72, FeatureVerificationPage:259. Token pattern:
  `auth.currentUser?.getIdToken()` (@/lib/firebase) + Bearer header
  (azureStorageProvider:75-94). server.ts boots on import (`startServer()`:7509)
  → tests use file-content assertions (capewise-quality precedent).
- TECH_DEBT TD-1 + RISK_REGISTER R-1 (High) name this exact gap.

## Rulings

- Ruling: T2 IMPORTANT (debt-doc rows uncommittable under .gitignore *.md)
  accepted as owner decision, not a fix loop — no implementer action can
  version those rows without overriding repo ignore policy. Code fix committed;
  rows updated truthfully on disk. Owner options: `git add -f TECH_DEBT.md
  RISK_REGISTER.md` or add gitignore exceptions. Recorded in final report.
- Ruling: campaign continues on the worktree's current branch
  (`feat/property-intelligence-package`) at b90e315 — no cherry-pick, no reset,
  no branch surgery; the external agent's merge already carries our UDZ history
  forward. All BASE→HEAD review ranges are commit-pinned, so the branch rename
  changes nothing about traceability.
- Ruling: `parseQuery` stays public (no ID gate) — guest map search is a core
  public-first journey (D-01); it uses the cheap flash model and is already
  bound by limiter + length validation. Only chat/insights (pro models,
  thinking, search grounding) get gated —
  cost if wrong: parseQuery abuse burns cheap-model quota; mitigated by
  existing geminiLimiter + 2000-char cap; revisit if abuse observed.
- Ruling: Task tool has no model parameter (env constraint); serial general
  implementers + code-reviewer reviewers. Parallel fan-out retried once as
  serial — if provider 429s persist, controller implements with deviation noted.
- Ruling: dossier tax section uses a fixed illustrative R10m refurbishment
  scenario, explicitly labeled illustrative — no per-user capex input exists in
  the PDF path; eligibility itself is parcel-specific and real.

## Risks

- External agent campaign active on this branch (its scope: drawer/confidence/
  domain). Mitigation: disjoint allowlists + pre-start dirt check → BLOCK.
- Gating chat/insights changes guest UX for MarketChat/AI panels — mitigated by
  mandatory local fallbacks in the brief.

## Deferred (minor review findings)

- T1 review MINOR: brief said 4 call sites, repo has 2 JSX + 2 via pdfGenerator.
- T2 review MINORs: file-content-only tests (no live HTTP coverage, by design);
  401-fallback console.info noise (consider debug level).
- T2 UNVERIFIABLE, controller-confirmed from the reviewed diff: parseQuery
  limiter + validation intact (server.ts route still wrapped in geminiLimiter,
  validation block above gate unchanged); no token caching in resolveIdToken
  (accepted for P0, optimize later).

- Flood badge, autocomplete SG badges, official UDZ dataset, TD-2, TD-3.
- Dossier map-thumbnail fallback (backlog area 8) — needs server rendering work.
