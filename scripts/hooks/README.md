---
FILE: scripts/hooks/README.md
SCOPE: Claude Code automation for this repository only
UPDATED: 2026-11-28
---

# Claude Code hooks for CapeWise

Four hooks that close gaps git and CI cannot. Everything else (lint, types, build,
tests, secrets) is already covered by `.githooks/` and `.github/workflows/ci.yml` —
re-running those in a hook would be pure duplication.

## Install

`.claude/settings.json` is gitignored and untracked (see `.gitignore:146-149`), and
`.claude/settings.local.json` carries no `hooks` key, so there is nothing to collide
with. Copy the merged file, then reload:

```bash
cp .claude/settings.json .claude/settings.json.bak   # keeps the 2 sapper hooks
cp scripts/hooks/settings.merged.json .claude/settings.json
```

Then open `/hooks` once (Claude Code only watches directories that had a settings
file at session start; `/hooks` reloads config and ends the turn).

Uninstall: restore the `.bak`, or delete the event keys you do not want.

## What each hook does

| Hook | Event | Matcher | Effect |
|---|---|---|---|
| `destructive-guard.sh` | PreToolUse | `Bash` | **Denies** `rm -rf /`, `git reset --hard`, `git clean -fdxq`, force pushes, `git checkout --`, `git branch -D`, history rewrites, `dropdb`, `drop table`, `mkfs`, `dd if=` |
| `file-header-guard.sh` | PostToolUse | `Write\|Edit` | **Blocks** a *new* `src/`, `server.ts`, `scripts/`, `e2e-verification/` source file that has no `FILE:` header in its first 15 lines |
| `ui-token-guard.sh` | PostToolUse | `Write\|Edit` | **Blocks** an edit under `src/` when `npm run ui:tokens` exits non-zero (`slate-*`/`zinc-*`/raw hex/`indigo-*`) |
| `completion-note-guard.sh` | Stop | — | **Warns** (never blocks) when the turn edited source but no `.ai-memory/<today>T*` note exists |

## Deliberate limits

- **`file-header-guard` skips git-tracked files.** Existing debt is retired by
  `backfill-file-headers.mjs`, not by hard-stopping every edit of an unbackfilled file.
- **`ui-token-guard` does NOT pass `--strict`.** LEDGER classes (34 `surface-950`
  files, 13 `white`/`black` files — counts verified 2026-11-29) stay warn-only until
  the backfill reaches zero. The audit currently **exits 0**, so the hook is silent
  on today's tree; it only blocks when `npm run ui:tokens` actually FAILS.
  Flipping `--strict` is a governed decision under
  `docs/engineering/INTERACTIVE_DECISION_PROTOCOL.md`, not a hook's to make.
- **`completion-note-guard` never blocks.** A Stop hook that blocks traps the session
  in a loop; a warning is the most this contract needs.
- **`destructive-guard` is an allow-by-default denylist**, a speed bump against careless
  unrecoverable commands, not a security boundary.

## Backfill (one-shot, dry-run by default)

```bash
node scripts/hooks/backfill-file-headers.mjs            # report only
node scripts/hooks/backfill-file-headers.mjs --list     # target list
node scripts/hooks/backfill-file-headers.mjs --write    # apply
```

Globs `src/**`, `server.(ts|js)`, `scripts/**`, `e2e-verification/**` for
`(ts|tsx|js|jsx|mjs)`. Excludes `public/`, `functions/lib/`, `node_modules/`,
`dist/`, `build/`. Inserts the 9-section `FILE:` header **below** any shebang,
pragmas, and existing leading comment banner — the header must be the first *code*
comment, not the first line of the file. Idempotent: `hasHeader` checks the first
15 lines, and `hasHeader` still holds after splicing for insert@0/3/4.

## Verification performed (2026-11-28)

- `bash -n` — OK on all four
- `shellcheck -S warning` — clean
- Pipe tests: `file-header-guard` 5/5, `ui-token-guard` both branches, `destructive-guard` 20/20 matrix, `completion-note-guard` 4 cases
- Every emitted hook JSON validated with `jq -e`
- `scripts/hooks/settings.merged.json` validated with `jq -e '.hooks | keys'`
- All four `bash scripts/hooks/*.sh` paths resolve to existing files

### Bugs found by pipe-testing, not by reading

1. A multi-line `PATTERNS='...'` string made GNU grep treat the blank line as an
   **empty pattern**, which matches everything → the guard denied every command.
2. Joining the array with `"${PATTERNS[*]}"` broke `[[:space:]]+` matching, so the
   guard silently **allowed everything**. Now one grep per element.
3. A literal newline inside a `printf`'d JSON string is a parse error for `jq` —
   the ui-token reason now flattens newlines and escapes `\` and `"` first.
4. A trailing `\n` in a hook's JSON output broke the consumer's parse of the next
   line.

## Known gap

`.claude/rules/git-and-ci.md` claims "`.claude/rules/*.md` (13 mirrors) and
`settings.json` ARE tracked via the `.gitignore` negation ladder". Live state
disagrees: `.claude/settings.json` is ignored (`.gitignore:134`) and is **not**
re-included (`.gitignore:146-149` explicitly explains why). That is why these hooks
are documented here in a tracked file rather than relying on the settings file
travelling with the repo.