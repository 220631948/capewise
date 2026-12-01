<!--
FILE: docs/agents/issue-tracker.md
PURPOSE: Tells the mattpocock engineering skills (to-tickets, triage, to-spec, wayfinder) where issues and specs live for this repo: a hybrid of GitHub Issues and local markdown under .scratch/.
LAST-VERIFIED: 2026-11-29
CHANGE NOTES:
  - 2026-11-29: created by /mattpocock-skills:setup-matt-pocock-skills. Hybrid tracker chosen in the setup interview (GitHub remote + issue templates exist, but the authoritative internal dispatch queue is docs/planning/15-NEXT-WORK-QUEUE.md with PBI numbering).
-->

# Issue tracker: Hybrid

Two surfaces. Pick by the nature of the work, not by convenience.

| Work item | Surface |
| --- | --- |
| Externally visible: user-reported bugs, feature requests, security reports, anything needing a public roadmap entry | **GitHub Issues** |
| Internal engineering work: skill-generated tickets, specs, prototypes, wayfinding efforts that have not been promoted into the repo queue | **Local markdown** under `.scratch/` |

`docs/planning/15-NEXT-WORK-QUEUE.md` remains the **sole authoritative dispatch queue** for
repo work (see `docs/AGENTS.md`). Neither surface below replaces it: a `.scratch/` ticket is a
candidate, not a dispatched task. Promoting one into the queue follows the repo's normal
planning process — a skill must not write to `15-NEXT-WORK-QUEUE.md` on its own authority.

## Surface A — GitHub Issues

Use the `gh` CLI for all operations. Repo is inferred from `git remote -v`
(`https://github.com/220631948/capewise.git`).

**Auth caveat (verified 2026-11-29):** the stored `gh` token is invalid —
`gh auth status` reports *"The token in default is invalid."* Run `gh auth login -h github.com`
before any `gh` operation. If auth still fails, fall back to Surface B and say so; do not
pretend a GitHub write succeeded.

Conventions:

- **Create an issue**: `gh issue create --title "..." --body "..."`. Use a heredoc for multi-line bodies.
- **Read an issue**: `gh issue view <number> --json number,title,body,labels,comments`.
- **List issues**: `gh issue list --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'` with appropriate `--label` and `--state` filters.
- **Make an issue a sub-issue of a parent**: `gh issue create --parent <parent> ...`, or `gh issue edit <parent> --add-sub-issue <child>` afterwards (`gh` 2.94+). Without sub-issues, put `Part of #<parent>` at the top of the child body.
- **Comment on an issue**: `gh issue comment <number> --body "..."`
- **Apply / remove labels**: `gh issue edit <number> --add-label "..."` / `--remove-label "..."` (labels per `triage-labels.md`)
- **Close**: `gh issue close <number> --comment "..."`

Existing issue forms: `bug_report.yml`, `feature_request.yml`, `security_report.yml`
(`.github/ISSUE_TEMPLATE/`). Prefer the matching form URL for reporter-facing work.

## Surface B — Local markdown (`.scratch/`)

Issues and specs live as markdown files in `.scratch/` (session-local).

⚠️ **`.scratch/` is NOT git-ignored in this repo** (verified 2026-11-29 — no matching rule in
`.gitignore`). Ticket files will therefore appear as untracked paths in `git status`. Stage
explicit paths only; never `git add -A`, or internal tickets get committed. Adding `.scratch/`
to `.gitignore` is a one-line change that would remove the hazard.

- One feature per directory: `.scratch/<feature-slug>/`
- The spec is `.scratch/<feature-slug>/spec.md`
- Implementation issues are one file per ticket at `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01`, never a single combined tickets file
- Triage state is recorded as a `Status:` line near the top of each issue file (role strings per `triage-labels.md`)
- Comments and conversation history append to the bottom of the file under a `## Comments` heading

## Wayfinding operations

Used by `/wayfinder`. The **map** is a file (or, on Surface A, an issue) with one **child** per ticket.

**Surface B (default for wayfinding — no auth dependency):**

- **Map**: `.scratch/<effort>/map.md` (the Notes / Decisions-so-far / Fog body).
- **Child ticket**: `.scratch/<effort>/issues/NN-<slug>.md`, numbered from `01`, with the question in the body. A `Type:` line records the ticket type (`research`/`prototype`/`grilling`/`task`); a `Status:` line records `claimed`/`resolved`.
- **Blocking**: a `Blocked by: NN, NN` line near the top. A ticket is unblocked when every file it lists is `resolved`.
- **Frontier**: scan `.scratch/<effort>/issues/` for files that are open, unblocked, and unclaimed; first by number wins.
- **Claim**: set `Status: claimed` and save before any work.
- **Resolve**: append the answer under an `## Answer` heading, set `Status: resolved`, then append a context pointer (gist + link) to the map's Decisions-so-far in `map.md`.

**Surface A:** the map is a single issue labelled `wayfinder:map`; children are GitHub sub-issues;
blocking uses GitHub's native issue dependencies
(`gh api --method POST repos/<owner>/<repo>/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`,
where `<blocker-db-id>` is the numeric database id from
`gh api repos/<owner>/<repo>/issues/<n> --jq .id`, not the `#number`).

## Pull requests as a triage surface

**PRs as a request surface: no.** This repo does not treat external PRs as feature requests.
