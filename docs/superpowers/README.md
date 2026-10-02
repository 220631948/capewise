# Superpowers Spec-Driven Development (SDD) Archive

This directory is the canonical, git-tracked home of all Superpowers SDD campaign
artifacts for CapeWise. It previously lived in the untracked root directory
`.superpowers/sdd/`; on 2026-10-01 it was migrated here so campaign history is
version-controlled alongside the product docs.

> **Layout rule:** SDD *artifacts* (plans, briefs, reports, diffs, ledgers) live
> here under `docs/superpowers/`. Transient agent *state and configuration* lives
> under `.agents/` (see AGENTS.md §15). Do not recreate a root `.superpowers/`.

## Directory layout

```
docs/superpowers/
  README.md      <- this file
  specs/         <- design specifications (pre-campaign thinking)
  plans/         <- implementation plans (cross-campaign, long-horizon)
  sdd/           <- per-campaign execution ledgers (see below)
  state/         <- resumable progress state
```

## `sdd/` campaign anatomy

Each campaign is a directory named for its slug, containing a flat set of
Markdown artifacts:

| File | Role |
| :--- | :--- |
| `plan.md` | Campaign goal, branch/base commit, task breakdown, dependency graph |
| `campaign-plan.md` | Larger campaigns only: multi-phase orchestration plan |
| `progress.md` | Append-only SDD ledger: per-task status, review rulings, environment caveats |
| `task-N-brief.md` | Dispatch brief for task N (scope, acceptance criteria, constraints) |
| `task-N-report.md` | Completion report for task N (what changed, verification evidence) |
| `task-N-diff.md` | Review-range diff for task N |
| `branch-diff.md` | Full branch diff versus base, for final review |
| `verification-matrix.md` | Requirement-to-evidence traceability |
| `dependency-graph.md` | Task ordering constraints |

`progress.md` is the **resume point** for any campaign: it records the branch,
base commit, campaign start, per-task state, review rulings, and environment
caveats (e.g. which dev servers are owned by other agents and must not be
restarted). Read it before dispatching new work on a campaign.

## Campaign index (as of 2026-10-01)

| Campaign | Theme |
| :--- | :--- |
| `capewise-coherence` | Cross-cutting coherence pass |
| `capewise-landing-spatial-depth-reveal` | Landing page spatial depth reveal |
| `capewise-spatial-ui-evolution` | Spatial UI evolution campaign |
| `dossier-trust` | Property dossier trust labeling |
| `evidence-to-decision-pipeline` | Evidence-to-decision pipeline |
| `map-perf` | Map performance hardening (vector tiles, pbf filtering) |
| `planning-scheme-heritage` | Planning scheme heritage dataset |
| `property-intelligence-package` | Property intelligence feature package |
| `udz-tax-intelligence` | UDZ tax & investment dossier hardening |

## Conventions

- **Never fabricate progress.** Append to `progress.md` as tasks complete; a gap
  in the ledger means a task is unverified, not that it succeeded.
- **Review rulings are permanent.** Approvals, MINOR/IMPORTANT advisories, and
  fix-round counts stay in the ledger so later campaigns inherit the context.
- **Trust labeling.** Per AGENTS.md §2 and the `property-data-integrity` rule,
  approximated geometry must never be presented as authoritative — indicative
  data carries provenance. Campaigns touching property boundaries must preserve
  this (see `dossier-trust`).
- **Historical paths inside artifacts are preserved verbatim.** Migrated files
  still reference `.superpowers/sdd/<campaign>/` in their prose; that is an
  intentional historical record, not a live path.