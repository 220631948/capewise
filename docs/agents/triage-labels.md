<!--
FILE: docs/agents/triage-labels.md
PURPOSE: Maps the five canonical triage roles used by the mattpocock skills onto this repo's issue-tracker label strings, and records the one-time label-creation commands.
LAST-VERIFIED: 2026-11-29
CHANGE NOTES:
  - 2026-11-29: created by /mattpocock-skills:setup-matt-pocock-skills. Default vocabulary kept (setup interview, 2026-11-29). Labels NOT yet created on GitHub — gh token was invalid at setup time; run the commands below after `gh auth login -h github.com`.
-->

# Triage Labels

The skills speak in terms of five canonical triage roles. This file maps those roles to the actual label strings used in this repo's issue tracker.

| Label in mattpocock/skills | Label in our tracker | Meaning                                  |
| -------------------------- | -------------------- | ---------------------------------------- |
| `needs-triage`             | `needs-triage`       | Maintainer needs to evaluate this issue  |
| `needs-info`               | `needs-info`         | Waiting on reporter for more information |
| `ready-for-agent`          | `ready-for-agent`    | Fully specified, ready for an AFK agent  |
| `ready-for-human`          | `ready-for-human`    | Requires human implementation            |
| `wontfix`                  | `wontfix`            | Will not be actioned                     |

When a skill mentions a role (e.g. "apply the AFK-ready triage label"), use the corresponding label string from this table.

On **Surface B** (`.scratch/` markdown, per `issue-tracker.md`), the label string goes on the
`Status:` line near the top of the ticket file — no GitHub label exists to apply.

## One-time label creation (GitHub, Surface A)

Not yet run — the stored `gh` token was invalid on 2026-11-29. After `gh auth login -h github.com`:

```bash
gh label create needs-triage      --description "Maintainer needs to evaluate this issue"  --color e99695
gh label create needs-info        --description "Waiting on reporter for more information" --color fbca04
gh label create ready-for-agent   --description "Fully specified, ready for an AFK agent"  --color 0e8a16
gh label create ready-for-human   --description "Requires human implementation"            --color 1d76db
gh label create wontfix           --description "Will not be actioned"                     --color fef2c0
```

`gh label create` is idempotent per name — a label that already exists makes the command fail
with a message, not a mutation. Verify with `gh label list` afterwards.
