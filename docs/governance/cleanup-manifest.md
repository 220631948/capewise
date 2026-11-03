<!--
FILE: docs/governance/cleanup-manifest.md
PURPOSE: Records every documentation move, merge, archive, and deletion for auditability and recovery.
LAST-VERIFIED: 2026-11-03
CHANGE NOTES: Created to satisfy docs/DOCUMENTATION_GOVERNANCE.md §11 archive policy requirement.
-->

# Documentation Cleanup Manifest

All documentation moves, merges, archives, and deletions must be recorded here before or at the time of the action. This manifest enables recovery via Git and provides an audit trail for cleanup decisions.

## Policy reference

- `docs/DOCUMENTATION_GOVERNANCE.md` §11 — Archive-not-delete; record every move/merge/archive/deletion.
- `docs/AGENT_DOCUMENTATION_RULES.md` — Archive rather than delete; move superseded docs to `docs/archive/<date>-<reason>/` with a provenance README.
- Root `AGENTS.md` §17 — Archive-not-delete; durable governance content moves to `docs/archive/<date>-<reason>/` with a provenance README.

## Entries

| Date | Action | Path(s) | Reason | Owner approval | Provenance |
|------|--------|---------|--------|----------------|------------|
| 2026-11-03 | Archive | `docs/archive/2026-11-03-consolidation-duplicates/` (15 files) | Previous consolidation run created competing claimants on already-owned concerns; moved to archive after owner authorization | Owner-authorized (per archive README) | `docs/archive/2026-11-03-consolidation-duplicates/README.md` |
| 2026-11-03 | Delete | `docs/archive/2026-11-03-consolidation-duplicates/` (16 files) | Owner explicitly authorized deletion of historical duplicate files no longer needed | User-explicit | Files moved to system Trash (recoverable) |
| 2026-11-03 | Create | `docs/DOCUMENTATION_GOVERNANCE.md` | New governance layer for documentation ownership, triggers, evidence, review | Task authorization | commit `4b2945d5` |
| 2026-11-03 | Create | `docs/INDEX.md` | Master navigation index; rewritten links to existing canonical docs only | Task authorization | commit `4b2945d5` |
| 2026-11-03 | Create | `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/RULES.md`, `docs/DESIGN.md`, `docs/TASKS.md`, `docs/MEMORY.md`, `docs/CHANGELOG.md` | Canonical entry-point documents; concise summaries with verified content | Task authorization | commit `4b2945d5` |

## Pending (owner approval required)

None.
