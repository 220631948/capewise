#!/usr/bin/env python3
"""
============================================================
FILE: scripts/automation/git_reconcile_automaton.py
PURPOSE:
  Deterministic, stdlib-only Python 3 Git & GitHub repository reconciliation
  automaton for CapeWise. Audits open pull requests, local/remote branches,
  worktrees, stashes, dirty working trees, dangling Git operations, and trunk
  synchronisation invariants; creates lossless non-destructive backup refs;
  and generates dependency-ordered reconciliation plans.

RESPONSIBILITIES:
  - Resolve the canonical trunk branch dynamically via `origin/HEAD` (never
    hardcoding `main` vs `master`) while explicitly auditing legacy `main`
    divergence.
  - Detect ongoing and dangling Git operations in the primary repository and
    across every linked worktree (including `.git/rebase-merge` mismatched
    against `HEAD` and orphaned `REBASE_HEAD` files).
  - Create lossless, non-destructive Git backup refs (including full tracked,
    untracked, deleted, and broken-symlink dirty working-tree snapshots via a
    temporary `GIT_INDEX_FILE` without touching `.git/index`, working tree,
    `HEAD`, or `refs/stash`).
  - Run read-only `git merge-tree --write-tree --name-only -z` 3-way conflict
    prediction covering both committed branch edits and dirty working-tree
    changes against `origin/<trunk>`.
  - Fetch and classify open GitHub PRs via chunked GraphQL (ordered merged PRs
    by `UPDATED_AT DESC`, deduplicated re-run check contexts, GraphQL error
    and truncation detection) into the canonical 8-state reconciliation
    taxonomy: READY_TO_MERGE, NEEDS_REBASE, HAS_CONFLICTS, DUPLICATE, BLOCKED,
    DRAFT, ALREADY_INTEGRATED, REQUIRES_HUMAN_REVIEW.
  - Audit stashes including untracked files (`--include-untracked` / `^3`) and
    read-only trunk integration status (`ALREADY_INTEGRATED`,
    `CLEAN_UNINTEGRATED`, `CONFLICTS_WITH_TRUNK`).
  - Audit local and remote branches for merged/unmerged counts, unpushed
    commits, `[gone]` upstreams, and duplicate-SHA branch tips.
  - Enforce fail-closed safety guardrails blocking destructive Git commands
    even when preceded by global flags (`-C`, `-c`, `--git-dir`) or expressed
    via short-flag / refspec aliases.
  - Mechanically verify the pre-deployment synchronisation invariant including
    attached working-branch validation.

ARCHITECTURE ROLE:
  Zero-dependency Python automation CLI under `scripts/automation/` for safe,
  reversible multi-branch and multi-PR repository reconciliation.

KEY ELEMENTS:
  - SafetyViolationError, assert_safe_git_args, run_git
  - resolve_trunk_ref, inspect_ongoing_ops, parse_porcelain_z
  - snapshot_working_tree_to_tree, protect_repository, dry_run_merge_tree
  - audit_branches, audit_worktrees, audit_stashes
  - fetch_github_prs_graphql, fetch_recent_merged_prs, classify_open_prs
  - verify_invariant, build_reconciliation_plan, render_markdown_report, main

DEPENDENCIES:
  - Python 3 standard library only (`argparse`, `collections`, `datetime`,
    `json`, `os`, `re`, `subprocess`, `sys`, `tempfile`, `pathlib`, `typing`).
  - External CLIs invoked via subprocess: `git` (>=2.38 for `merge-tree
    --write-tree`), `gh` (authenticated GitHub CLI for live PR audit).

DATA FLOW:
  Input:
    Local Git repository metadata + GitHub GraphQL API via `gh` CLI (or JSON
    fixtures for offline/deterministic replay).
  Output:
    Structured JSON and Markdown reconciliation inventories, additive
    `refs/backup/*` manifests, wave-ordered reconciliation plans, and
    exit-code-enforced invariant verification reports (`0` pass / `2` fail).

CHANGE NOTES:
  - Guardrail parser strips Git global options (`-C`, `-c`, `--git-dir`, etc.)
    before subcommand matching and blocks short-flag and refspec destructive
    aliases (`worktree remove -f`, `branch -df`/`--delete --force`,
    `push +ref`/`:ref`/`--delete`, `update-ref -d`).
  - `verify_invariant` requires an attached working branch (`head_attached`)
    in addition to exact SHA parity across HEAD, local trunk, and remote trunk.
  - `snapshot_working_tree_to_tree` uses `os.path.lexists` and directory
    checks so broken symlinks and file-to-directory replacements are never
    silently dropped.
  - `fetch_recent_merged_prs` queries GraphQL ordered by `UPDATED_AT DESC`
    with explicit owner/repo so `--repo` works from any cwd and older-numbered
    PRs merged recently are never missed.

AI AGENT NOTES:
  - Default mode is strictly read-only. Only `protect` writes new additive
    `refs/backup/*` references; no command ever force-pushes, hard-resets,
    drops stashes, deletes branches, or deploys to production.
  - Keep pure Python 3 standard library only (zero third-party pip deps).
============================================================
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import subprocess
import sys
import tempfile
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any, Iterable, Sequence


# ---------------------------------------------------------------------------
# Safety guardrails
# ---------------------------------------------------------------------------

class SafetyViolationError(RuntimeError):
    """Raised when an invocation attempts a prohibited destructive Git command."""


_GLOBAL_GIT_VALUE_FLAGS: frozenset[str] = frozenset(
    {
        "-C",
        "-c",
        "--git-dir",
        "--work-tree",
        "--namespace",
        "--super-prefix",
        "--config-env",
        "--attr-source",
    }
)

_GLOBAL_GIT_BOOL_FLAGS: frozenset[str] = frozenset(
    {
        "-p",
        "--paginate",
        "-P",
        "--no-pager",
        "--bare",
        "--no-replace-objects",
        "--literal-pathspecs",
        "--glob-pathspecs",
        "--noglob-pathspecs",
        "--icase-pathspecs",
        "--no-optional-locks",
        "--no-lazy-fetch",
        "--no-advice",
    }
)


def _extract_git_subcommand(args: Sequence[str]) -> tuple[str | None, list[str]]:
    """Skip Git global options before the subcommand so guardrails cannot be bypassed."""
    i = 0
    n = len(args)
    while i < n:
        tok = args[i]
        if tok == "--":
            return None, []
        if tok in _GLOBAL_GIT_VALUE_FLAGS:
            i += 2
            continue
        if tok.startswith(
            (
                "--git-dir=",
                "--work-tree=",
                "--namespace=",
                "--super-prefix=",
                "--config-env=",
                "--exec-path=",
                "--attr-source=",
            )
        ):
            i += 1
            continue
        if tok in _GLOBAL_GIT_BOOL_FLAGS or tok == "--exec-path":
            i += 1
            continue
        if tok.startswith("-"):
            # Unknown global flag before subcommand: skip token conservatively
            i += 1
            continue
        return tok, list(args[i + 1 :])
    return None, []


def _split_before_double_dash(tokens: Sequence[str]) -> tuple[list[str], list[str]]:
    if "--" in tokens:
        idx = tokens.index("--")
        return list(tokens[:idx]), list(tokens[idx + 1 :])
    return list(tokens), []


def _short_flag_chars(tokens: Sequence[str]) -> set[str]:
    chars: set[str] = set()
    for tok in tokens:
        if tok.startswith("-") and not tok.startswith("--") and len(tok) > 1:
            chars.update(tok[1:])
    return chars


def assert_safe_git_args(args: Sequence[str]) -> None:
    """Fail closed if a git invocation matches any prohibited destructive operation."""
    if not args:
        return
    sub, rest = _extract_git_subcommand(args)
    if not sub:
        return

    opts, _ = _split_before_double_dash(rest)
    opt_set = set(opts)
    short_chars = _short_flag_chars(opts)
    cmd_str = f"git {' '.join(args)}"

    if sub == "reset" and "--hard" in opt_set:
        raise SafetyViolationError(
            f"Prohibited destructive git reset --hard blocked by automaton guardrail: {cmd_str}"
        )

    if sub == "clean":
        if "--force" in opt_set or "f" in short_chars:
            raise SafetyViolationError(
                f"Prohibited destructive git clean blocked by automaton guardrail: {cmd_str}"
            )

    if sub == "push":
        if (
            "--force" in opt_set
            or "--force-with-lease" in opt_set
            or "--force-if-includes" in opt_set
            or "--delete" in opt_set
            or "--mirror" in opt_set
            or "--prune" in opt_set
            or "f" in short_chars
            or "d" in short_chars
            or any(tok.startswith("--force-with-lease=") for tok in opts)
        ):
            raise SafetyViolationError(
                f"Prohibited force/destructive git push blocked by automaton guardrail: {cmd_str}"
            )
        # Block force (+ref) and remote-delete (:ref) refspecs
        for tok in opts:
            if not tok.startswith("-") and (tok.startswith("+") or tok.startswith(":")):
                raise SafetyViolationError(
                    f"Prohibited destructive push refspec blocked by automaton guardrail: {cmd_str}"
                )

    if sub == "stash":
        sub_action = next((tok for tok in opts if not tok.startswith("-")), None)
        if sub_action in ("drop", "clear"):
            raise SafetyViolationError(
                f"Prohibited destructive git stash {sub_action} blocked by automaton guardrail: {cmd_str}"
            )

    if sub == "branch":
        has_delete = "--delete" in opt_set or "d" in short_chars
        has_force = "--force" in opt_set or "f" in short_chars
        if "D" in short_chars or (has_delete and has_force):
            raise SafetyViolationError(
                f"Prohibited destructive git branch deletion blocked by automaton guardrail: {cmd_str}"
            )

    if sub == "worktree":
        sub_action = next((tok for tok in opts if not tok.startswith("-")), None)
        if sub_action == "remove" and ("--force" in opt_set or "f" in short_chars):
            raise SafetyViolationError(
                f"Prohibited forced git worktree remove blocked by automaton guardrail: {cmd_str}"
            )

    if sub == "update-ref":
        if "-d" in opt_set or "d" in short_chars:
            raise SafetyViolationError(
                f"Prohibited git update-ref deletion blocked by automaton guardrail: {cmd_str}"
            )

    if sub in ("checkout", "switch"):
        if "--force" in opt_set or "f" in short_chars:
            raise SafetyViolationError(
                f"Prohibited forced git {sub} blocked by automaton guardrail: {cmd_str}"
            )


def run_git(
    args: Sequence[str],
    *,
    cwd: str | Path | None = None,
    env: dict[str, str] | None = None,
    check: bool = True,
) -> subprocess.CompletedProcess[str]:
    """Execute a git command after validating it against safety guardrails."""
    assert_safe_git_args(args)
    return subprocess.run(
        ["git", *args],
        cwd=str(cwd) if cwd is not None else None,
        env=env,
        text=True,
        capture_output=True,
        check=check,
    )


def git_out(args: Sequence[str], *, cwd: str | Path | None = None, default: str = "") -> str:
    """Run a git command and return stripped stdout, or default on non-zero exit."""
    proc = run_git(args, cwd=cwd, check=False)
    if proc.returncode != 0:
        return default
    return proc.stdout.strip()


def _git_z_paths(args: Sequence[str], *, cwd: str | Path | None = None) -> list[str]:
    """Run a git command that emits NUL-delimited paths without stripping whitespace."""
    proc = run_git(args, cwd=cwd, check=False)
    if proc.returncode != 0:
        return []
    return [tok for tok in proc.stdout.split("\0") if tok]


# ---------------------------------------------------------------------------
# Repository inspection & dynamic trunk resolution
# ---------------------------------------------------------------------------

def resolve_repo_root(cwd: str | Path | None = None) -> Path:
    root = git_out(["rev-parse", "--show-toplevel"], cwd=cwd)
    if not root:
        raise RuntimeError("Not inside a Git repository.")
    return Path(root)


def resolve_git_dir(repo_root: Path) -> Path:
    gd = git_out(["rev-parse", "--git-dir"], cwd=repo_root)
    p = Path(gd)
    return p if p.is_absolute() else (repo_root / p).resolve()


def resolve_trunk_ref(repo_root: Path) -> dict[str, str | None]:
    """Resolve default trunk dynamically from origin/HEAD without hardcoding main/master."""
    origin_head = git_out(["rev-parse", "--abbrev-ref", "origin/HEAD"], cwd=repo_root)
    trunk_branch = None
    remote_ref = None
    if origin_head and origin_head != "origin/HEAD" and "/" in origin_head:
        remote_ref = origin_head
        trunk_branch = origin_head.split("/", 1)[1]
    else:
        for candidate in ("master", "main"):
            if git_out(["rev-parse", "--verify", f"refs/remotes/origin/{candidate}"], cwd=repo_root):
                trunk_branch = candidate
                remote_ref = f"origin/{candidate}"
                break
        if trunk_branch is None:
            for candidate in ("master", "main"):
                if git_out(["rev-parse", "--verify", f"refs/heads/{candidate}"], cwd=repo_root):
                    trunk_branch = candidate
                    break

    local_sha = git_out(["rev-parse", f"refs/heads/{trunk_branch}"], cwd=repo_root) if trunk_branch else None
    remote_sha = git_out(["rev-parse", f"refs/remotes/{remote_ref}"], cwd=repo_root) if remote_ref else None

    # Check whether a secondary legacy branch (`main` when trunk is `master`, or vice versa) exists
    secondary = "main" if trunk_branch == "master" else "master"
    secondary_local_sha = git_out(["rev-parse", f"refs/heads/{secondary}"], cwd=repo_root) or None
    secondary_remote_sha = git_out(["rev-parse", f"refs/remotes/origin/{secondary}"], cwd=repo_root) or None

    return {
        "origin_head": origin_head or None,
        "trunk_branch": trunk_branch,
        "remote_trunk_ref": remote_ref,
        "local_trunk_sha": local_sha or None,
        "remote_trunk_sha": remote_sha or None,
        "secondary_branch": secondary,
        "secondary_local_sha": secondary_local_sha,
        "secondary_remote_sha": secondary_remote_sha,
    }


def ahead_behind(repo_root: Path, base_ref: str, target_ref: str) -> tuple[int, int] | None:
    """Return (ahead_of_base, behind_base) for target_ref relative to base_ref."""
    out = git_out(["rev-list", "--left-right", "--count", f"{base_ref}...{target_ref}"], cwd=repo_root)
    if not out:
        return None
    parts = out.split()
    if len(parts) != 2:
        return None
    behind, ahead = int(parts[0]), int(parts[1])
    return ahead, behind


def inspect_ongoing_ops(repo_root: Path) -> dict[str, Any]:
    """Detect active or dangling merge, rebase, cherry-pick, revert, or bisect states."""
    git_dir = resolve_git_dir(repo_root)
    head_sym = git_out(["symbolic-ref", "-q", "HEAD"], cwd=repo_root) or "DETACHED"

    ops: dict[str, Any] = {
        "head_symbolic_ref": head_sym,
        "has_ongoing_or_dangling_op": False,
        "rebase_merge": None,
        "rebase_apply": (git_dir / "rebase-apply").exists(),
        "merge_head": (git_dir / "MERGE_HEAD").read_text(errors="replace").strip() if (git_dir / "MERGE_HEAD").is_file() else None,
        "cherry_pick_head": (
            (git_dir / "CHERRY_PICK_HEAD").read_text(errors="replace").strip()
            if (git_dir / "CHERRY_PICK_HEAD").is_file()
            else None
        ),
        "revert_head": (
            (git_dir / "REVERT_HEAD").read_text(errors="replace").strip()
            if (git_dir / "REVERT_HEAD").is_file()
            else None
        ),
        "bisect_log": (git_dir / "BISECT_LOG").is_file(),
        "rebase_head": (
            (git_dir / "REBASE_HEAD").read_text(errors="replace").strip()
            if (git_dir / "REBASE_HEAD").is_file()
            else None
        ),
    }

    rm_dir = git_dir / "rebase-merge"
    if rm_dir.is_dir():
        def _read(name: str) -> str | None:
            p = rm_dir / name
            return p.read_text(errors="replace").strip() if p.is_file() else None

        todo_file = rm_dir / "git-rebase-todo"
        todo_picks = 0
        if todo_file.is_file():
            todo_picks = sum(
                1 for line in todo_file.read_text(errors="replace").splitlines()
                if line.strip() and not line.lstrip().startswith("#")
            )
        head_name = _read("head-name")
        dangling_mismatch = bool(head_name and head_sym != "DETACHED" and head_name != head_sym)
        ops["rebase_merge"] = {
            "head_name": head_name,
            "orig_head": _read("orig-head"),
            "onto": _read("onto"),
            "stopped_sha": _read("stopped-sha"),
            "msgnum": _read("msgnum"),
            "end": _read("end"),
            "remaining_todo_commands": todo_picks,
            "dangling_head_mismatch": dangling_mismatch,
        }

    ops["has_ongoing_or_dangling_op"] = bool(
        ops["rebase_merge"]
        or ops["rebase_apply"]
        or ops["merge_head"]
        or ops["cherry_pick_head"]
        or ops["revert_head"]
        or ops["bisect_log"]
        or ops["rebase_head"]
    )
    return ops


def parse_porcelain_z(repo_root: Path) -> list[dict[str, str]]:
    """Parse `git status --porcelain=v1 -z -uall` reliably including spaces and renames."""
    proc = run_git(["status", "--porcelain=v1", "-z", "-uall"], cwd=repo_root)
    raw = proc.stdout
    entries: list[dict[str, str]] = []
    tokens = raw.split("\0")
    i = 0
    while i < len(tokens):
        tok = tokens[i]
        if not tok:
            i += 1
            continue
        code = tok[:2]
        path = tok[3:]
        entry = {"code": code, "path": path}
        if code[0] in ("R", "C") or code[1] in ("R", "C"):
            if i + 1 < len(tokens):
                entry["orig_path"] = tokens[i + 1]
                i += 1
        entries.append(entry)
        i += 1
    return entries


# ---------------------------------------------------------------------------
# Lossless snapshot & dry-run merge-tree conflict check
# ---------------------------------------------------------------------------

def _batched(items: Sequence[str], batch_size: int = 200) -> Iterable[Sequence[str]]:
    for idx in range(0, len(items), batch_size):
        yield items[idx : idx + batch_size]


def snapshot_working_tree_to_tree(repo_root: Path) -> tuple[str, list[dict[str, str]]]:
    """
    Create a Git tree object capturing 100% of current working-tree state
    (staged, unstaged, deleted, broken symlinks, file/dir replacements, and
    untracked non-ignored files) using a temporary GIT_INDEX_FILE. Leaves the
    real index, working tree, HEAD, and stash stack completely untouched.
    """
    entries = parse_porcelain_z(repo_root)
    head_sha = git_out(["rev-parse", "HEAD"], cwd=repo_root)
    if not head_sha:
        raise RuntimeError("Repository has no HEAD commit yet.")

    with tempfile.NamedTemporaryFile(prefix="capewise-reconcile-idx-", delete=False) as tf:
        tmp_idx = tf.name
    # git read-tree requires the index file either not to exist or be a valid index
    os.unlink(tmp_idx)
    try:
        env = os.environ.copy()
        env["GIT_INDEX_FILE"] = tmp_idx
        run_git(["read-tree", head_sha], cwd=repo_root, env=env)

        to_add: list[str] = []
        to_remove: list[str] = []
        for entry in entries:
            code = entry["code"]
            path = entry["path"]
            full_path = repo_root / path
            # Use lexists so broken symlinks are preserved rather than silently dropped
            path_exists = os.path.lexists(full_path)
            is_real_dir = path_exists and full_path.is_dir() and not full_path.is_symlink()

            if not path_exists:
                to_remove.append(path)
            elif is_real_dir:
                # If a tracked file was replaced by a real directory, remove the old blob
                # from the temp index; its child files are already listed individually by -uall.
                if "D" in code or "T" in code:
                    to_remove.append(path)
                # Skip untracked nested git repositories (dirs ending in '/' containing .git)
                # that git add cannot stage as ordinary blobs without mutating submodules.
            else:
                to_add.append(path)

            if "orig_path" in entry:
                orig = entry["orig_path"]
                orig_full = repo_root / orig
                orig_exists = os.path.lexists(orig_full)
                orig_is_dir = orig_exists and orig_full.is_dir() and not orig_full.is_symlink()
                if not orig_exists or orig_is_dir:
                    to_remove.append(orig)

        if to_remove:
            for chunk in _batched(sorted(set(to_remove))):
                run_git(["--literal-pathspecs", "update-index", "--force-remove", "--", *chunk], cwd=repo_root, env=env)
        if to_add:
            for chunk in _batched(sorted(set(to_add))):
                run_git(["--literal-pathspecs", "add", "--", *chunk], cwd=repo_root, env=env)

        tree_sha = run_git(["write-tree"], cwd=repo_root, env=env).stdout.strip()
        return tree_sha, entries
    finally:
        if os.path.exists(tmp_idx):
            os.unlink(tmp_idx)


def protect_repository(repo_root: Path, *, tag_prefix: str | None = None) -> dict[str, Any]:
    """
    Create additive, non-destructive `refs/backup/<prefix>/*` pointers protecting
    HEAD, trunk, secondary main/master, dangling rebase tips, and any dirty
    working-tree files (tracked, untracked, and broken symlinks).
    """
    ts = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%d-%H%M%S-%f")
    prefix = tag_prefix or f"reconcile-{ts}"
    ref_base = f"refs/backup/{prefix}"

    trunk = resolve_trunk_ref(repo_root)
    ops = inspect_ongoing_ops(repo_root)
    head_sha = git_out(["rev-parse", "HEAD"], cwd=repo_root)
    head_branch = git_out(["rev-parse", "--abbrev-ref", "HEAD"], cwd=repo_root)

    created_refs: dict[str, str] = {}
    null_oid = "0" * 40

    def _save_ref(name: str, oid: str | None) -> None:
        if not oid:
            return
        full_ref = f"{ref_base}/{name}"
        existing = git_out(["rev-parse", "--verify", "--quiet", full_ref], cwd=repo_root)
        if existing:
            raise RuntimeError(
                f"Backup ref already exists and will not be overwritten: {full_ref} ({existing[:12]}). "
                f"Supply a new --prefix to preserve existing snapshots."
            )
        run_git(["update-ref", full_ref, oid, null_oid], cwd=repo_root)
        created_refs[full_ref] = oid

    _save_ref("head", head_sha)
    if trunk["local_trunk_sha"]:
        _save_ref(f"local-{trunk['trunk_branch']}", trunk["local_trunk_sha"])
    if trunk["remote_trunk_sha"]:
        _save_ref(f"remote-{trunk['trunk_branch']}", trunk["remote_trunk_sha"])
    if trunk["secondary_local_sha"]:
        _save_ref(f"local-{trunk['secondary_branch']}", trunk["secondary_local_sha"])
    if trunk["secondary_remote_sha"]:
        _save_ref(f"remote-{trunk['secondary_branch']}", trunk["secondary_remote_sha"])

    if ops["rebase_merge"]:
        _save_ref("dangling-rebase-orig-head", ops["rebase_merge"].get("orig_head"))
        _save_ref("dangling-rebase-onto", ops["rebase_merge"].get("onto"))
        _save_ref("dangling-rebase-stopped-sha", ops["rebase_merge"].get("stopped_sha"))
    elif ops.get("rebase_head"):
        _save_ref("dangling-rebase-head", ops.get("rebase_head"))

    dirty_entries = parse_porcelain_z(repo_root)
    staged_snapshot_commit = None
    dirty_snapshot_commit = None

    # Preserve distinct staged index content separately if the real index differs from HEAD
    has_staged_changes = run_git(["diff", "--cached", "--quiet"], cwd=repo_root, check=False).returncode == 1
    if has_staged_changes:
        staged_tree = run_git(["write-tree"], cwd=repo_root).stdout.strip()
        staged_msg = (
            f"backup(reconcile): lossless staged-index snapshot on {head_branch}\n\n"
            f"Captured staged index content separately from working-tree state.\n"
        )
        staged_snapshot_commit = run_git(
            ["commit-tree", staged_tree, "-p", head_sha, "-m", staged_msg],
            cwd=repo_root,
        ).stdout.strip()
        _save_ref("staged-index", staged_snapshot_commit)

    if dirty_entries:
        tree_sha, _ = snapshot_working_tree_to_tree(repo_root)
        msg = (
            f"backup(reconcile): lossless dirty-tree snapshot on {head_branch}\n\n"
            f"Captured {len(dirty_entries)} modified/untracked path(s) without mutating "
            f"index, working tree, HEAD, or refs/stash.\n"
        )
        dirty_snapshot_commit = run_git(
            ["commit-tree", tree_sha, "-p", head_sha, "-m", msg],
            cwd=repo_root,
        ).stdout.strip()
        _save_ref("dirty-worktree", dirty_snapshot_commit)

    return {
        "timestamp_utc": dt.datetime.now(dt.timezone.utc).isoformat(),
        "backup_prefix": ref_base,
        "head_branch": head_branch,
        "head_sha": head_sha,
        "dirty_path_count": len(dirty_entries),
        "staged_snapshot_commit": staged_snapshot_commit,
        "dirty_snapshot_commit": dirty_snapshot_commit,
        "created_refs": created_refs,
    }


def _parse_merge_tree_z_messages(raw_messages: str) -> list[str]:
    """Parse NUL-delimited informational message records from `git merge-tree --write-tree -z`."""
    tokens = raw_messages.split("\0")
    messages: list[str] = []
    i = 0
    n = len(tokens)
    while i < n:
        tok = tokens[i]
        if not tok:
            i += 1
            continue
        if tok.isdigit():
            path_count = int(tok)
            msg_idx = i + 1 + path_count + 1  # count, <paths...>, conflict-type, human-message
            if msg_idx < n:
                msg = tokens[msg_idx].strip()
                if msg:
                    messages.append(msg)
                i = msg_idx + 1
                continue
        if tok.strip():
            messages.append(tok.strip())
        i += 1
    return messages


def dry_run_merge_tree(repo_root: Path, target_ref: str) -> dict[str, Any]:
    """
    Simulate a 3-way merge of the current working tree (committed branch
    changes + uncommitted changes) onto `target_ref` using
    `git merge-tree --write-tree --name-only -z` with zero repository mutation.
    """
    head_sha = git_out(["rev-parse", "HEAD"], cwd=repo_root)
    target_sha = git_out(["rev-parse", target_ref], cwd=repo_root)
    if not head_sha or not target_sha:
        return {
            "error": f"Cannot resolve HEAD ({head_sha}) or target ({target_ref})",
            "clean_auto_merge": False,
            "conflicting_files": [],
            "overlapping_files": [],
            "disjoint_files": [],
        }

    tree_sha, entries = snapshot_working_tree_to_tree(repo_root)
    dirty_paths = sorted({e["path"] for e in entries})

    merge_base = git_out(["merge-base", head_sha, target_sha], cwd=repo_root)
    if not merge_base:
        return {
            "error": f"No common merge-base between HEAD ({head_sha[:12]}) and {target_ref} ({target_sha[:12]}) (unrelated histories).",
            "head_sha": head_sha,
            "target_ref": target_ref,
            "target_sha": target_sha,
            "merge_base": None,
            "dirty_tree_sha": tree_sha,
            "dirty_file_count": len(dirty_paths),
            "committed_branch_file_count": 0,
            "local_changed_file_count": len(dirty_paths),
            "target_changed_file_count": 0,
            "overlapping_files": [],
            "disjoint_files": dirty_paths,
            "merge_tree_exit_code": None,
            "clean_auto_merge": False,
            "result_tree_sha": None,
            "conflicting_files": [],
            "auto_merged_overlapping_files": [],
            "messages": [],
        }

    proc = run_git(
        [
            "merge-tree",
            "--write-tree",
            "--name-only",
            "-z",
            f"--merge-base={merge_base}",
            target_sha,
            tree_sha,
        ],
        cwd=repo_root,
        check=False,
    )

    committed_branch_paths = _git_z_paths(["diff", "--name-only", "-z", f"{merge_base}..{head_sha}"], cwd=repo_root)
    local_changed_paths = sorted(set(dirty_paths) | set(committed_branch_paths))
    target_changed = set(_git_z_paths(["diff", "--name-only", "-z", f"{merge_base}..{target_sha}"], cwd=repo_root))
    overlapping = sorted(set(local_changed_paths) & target_changed)
    disjoint = sorted(set(local_changed_paths) - target_changed)

    if proc.returncode not in (0, 1):
        err_msg = proc.stderr.strip() or f"git merge-tree failed with exit code {proc.returncode}"
        return {
            "error": err_msg,
            "head_sha": head_sha,
            "target_ref": target_ref,
            "target_sha": target_sha,
            "merge_base": merge_base,
            "dirty_tree_sha": tree_sha,
            "dirty_file_count": len(dirty_paths),
            "committed_branch_file_count": len(committed_branch_paths),
            "local_changed_file_count": len(local_changed_paths),
            "target_changed_file_count": len(target_changed),
            "overlapping_files": overlapping,
            "disjoint_files": disjoint,
            "merge_tree_exit_code": proc.returncode,
            "clean_auto_merge": False,
            "result_tree_sha": None,
            "conflicting_files": [],
            "auto_merged_overlapping_files": [],
            "messages": [],
        }

    # Format under `-z`:
    #   <result_tree>\0[<conflict_file_1>\0...]\0<informational_records...>
    parts = proc.stdout.split("\0\0", 1)
    header_tokens = [t for t in parts[0].split("\0") if t]
    result_tree = header_tokens[0] if header_tokens else None
    conflicting_files = sorted(set(header_tokens[1:])) if proc.returncode == 1 else []
    messages = _parse_merge_tree_z_messages(parts[1]) if len(parts) > 1 else []

    return {
        "error": None,
        "head_sha": head_sha,
        "target_ref": target_ref,
        "target_sha": target_sha,
        "merge_base": merge_base,
        "dirty_tree_sha": tree_sha,
        "dirty_file_count": len(dirty_paths),
        "committed_branch_file_count": len(committed_branch_paths),
        "local_changed_file_count": len(local_changed_paths),
        "target_changed_file_count": len(target_changed),
        "overlapping_files": overlapping,
        "disjoint_files": disjoint,
        "merge_tree_exit_code": proc.returncode,
        "clean_auto_merge": proc.returncode == 0,
        "result_tree_sha": result_tree,
        "conflicting_files": conflicting_files,
        "auto_merged_overlapping_files": sorted(set(overlapping) - set(conflicting_files)),
        "messages": messages[:100],
    }


# ---------------------------------------------------------------------------
# Branch, Worktree, and Stash auditors
# ---------------------------------------------------------------------------

_BOT_BRANCH_PREFIXES = ("stitch/", "jules-", "dependabot/", "tmp-", "pr-", "recon")
_BACKUP_BRANCH_PREFIXES = ("backup/", "wip/", "worktree-")


def audit_branches(repo_root: Path, trunk_ref: str) -> dict[str, Any]:
    """Audit local and remote branches for merged, unmerged, unpushed, gone, and duplicate work."""
    raw = git_out(
        [
            "for-each-ref",
            "--format=%(refname:short)|%(objectname)|%(committerdate:short)|%(upstream:short)|%(upstream:track)|%(subject)",
            "refs/heads",
        ],
        cwd=repo_root,
    )
    rows = [line for line in raw.splitlines() if line.strip()]
    merged: list[dict[str, Any]] = []
    unmerged_human: list[dict[str, Any]] = []
    unmerged_bot: list[dict[str, Any]] = []
    unmerged_backup: list[dict[str, Any]] = []
    unpushed_local: list[dict[str, Any]] = []
    gone_upstream: list[dict[str, Any]] = []
    by_sha: dict[str, list[str]] = defaultdict(list)

    for line in rows:
        parts = line.split("|", 5)
        if len(parts) < 6:
            continue
        name, full_sha, cdate, upstream, track, subj = parts
        sha = full_sha[:10]
        by_sha[full_sha].append(name)

        ab = ahead_behind(repo_root, trunk_ref, f"refs/heads/{name}")
        ahead, behind = ab if ab is not None else (-1, -1)
        rec = {
            "branch": name,
            "sha": sha,
            "date": cdate,
            "upstream": upstream or None,
            "upstream_track": track or None,
            "ahead": ahead,
            "behind": behind,
            "subject": subj[:100],
        }
        if "ahead" in track:
            unpushed_local.append(rec)
        if "gone" in track:
            gone_upstream.append(rec)

        if ahead == 0:
            merged.append(rec)
        elif name.startswith(_BACKUP_BRANCH_PREFIXES):
            unmerged_backup.append(rec)
        elif name.startswith(_BOT_BRANCH_PREFIXES):
            unmerged_bot.append(rec)
        else:
            unmerged_human.append(rec)

    unmerged_human.sort(key=lambda r: (r["date"], r["ahead"]), reverse=True)
    unmerged_bot.sort(key=lambda r: (r["date"], r["ahead"]), reverse=True)
    unmerged_backup.sort(key=lambda r: (r["date"], r["ahead"]), reverse=True)
    unpushed_local.sort(key=lambda r: (r["date"], r["ahead"]), reverse=True)
    gone_upstream.sort(key=lambda r: (r["date"], r["ahead"]), reverse=True)

    duplicate_sha_groups = [
        {"sha": full_sha[:12], "branches": sorted(names)}
        for full_sha, names in sorted(by_sha.items(), key=lambda kv: (-len(kv[1]), kv[0]))
        if len(names) > 1
    ]

    # Remote tracking refs (excluding symbolic */HEAD pointers via %(symref) and full %(refname))
    def _non_symref_remotes(extra_args: Sequence[str] = ()) -> list[str]:
        raw_rem = git_out(
            [
                "for-each-ref",
                *extra_args,
                "--format=%(refname)|%(refname:short)|%(symref)",
                "refs/remotes",
            ],
            cwd=repo_root,
        )
        out_refs: list[str] = []
        for row in raw_rem.splitlines():
            if not row.strip():
                continue
            rparts = row.split("|", 2)
            if len(rparts) < 3:
                continue
            full_ref, short_ref, symref = rparts
            if symref or full_ref.endswith("/HEAD"):
                continue
            out_refs.append(short_ref)
        return out_refs

    remote_all = _non_symref_remotes()
    remote_merged = _non_symref_remotes([f"--merged={trunk_ref}"])
    remote_unmerged_raw = git_out(
        [
            "for-each-ref",
            f"--no-merged={trunk_ref}",
            "--sort=-committerdate",
            "--format=%(refname)|%(refname:short)|%(symref)|%(objectname:short)|%(committerdate:short)|%(subject)",
            "refs/remotes",
        ],
        cwd=repo_root,
    ).splitlines()
    remote_unmerged: list[dict[str, str]] = []
    for line in remote_unmerged_raw:
        if not line.strip():
            continue
        rparts = line.split("|", 5)
        if len(rparts) < 6:
            continue
        full_ref, short_ref, symref, rsha, rdate, rsubj = rparts
        if symref or full_ref.endswith("/HEAD"):
            continue
        remote_unmerged.append(
            {"ref": short_ref, "sha": rsha, "date": rdate, "subject": rsubj[:100]}
        )

    return {
        "total_local_branches": len(rows),
        "total_remote_tracking_refs": len(remote_all),
        "remote_merged_into_trunk_count": len(remote_merged),
        "remote_unmerged_count": len(remote_unmerged),
        "remote_unmerged_recent": remote_unmerged[:25],
        "fully_merged_into_trunk_count": len(merged),
        "unmerged_human_count": len(unmerged_human),
        "unmerged_bot_or_tmp_count": len(unmerged_bot),
        "unmerged_backup_or_wip_count": len(unmerged_backup),
        "unpushed_local_count": len(unpushed_local),
        "unpushed_local_recent": unpushed_local[:25],
        "gone_upstream_count": len(gone_upstream),
        "gone_upstream_recent": gone_upstream[:25],
        "duplicate_sha_group_count": len(duplicate_sha_groups),
        "duplicate_sha_groups": duplicate_sha_groups[:25],
        "unmerged_human_recent": unmerged_human[:40],
        "unmerged_bot_recent": unmerged_bot[:20],
        "unmerged_backup_recent": unmerged_backup[:20],
    }


def audit_worktrees(repo_root: Path, trunk_ref: str) -> list[dict[str, Any]]:
    """Audit all worktrees (including primary detection, -uall dirty paths, and ongoing git ops)."""
    raw = git_out(["worktree", "list", "--porcelain"], cwd=repo_root)
    blocks = [b for b in raw.split("\n\n") if b.strip()]
    results: list[dict[str, Any]] = []

    for idx, b in enumerate(blocks):
        info: dict[str, Any] = {}
        for line in b.splitlines():
            parts = line.split(" ", 1)
            info[parts[0]] = parts[1] if len(parts) > 1 else True
        wt_path = info.get("worktree", "")
        head = info.get("HEAD", "")
        branch = info.get("branch", "DETACHED")
        is_bare = bool(info.get("bare"))
        is_locked = "locked" in info
        is_prunable = "prunable" in info
        exists = os.path.isdir(wt_path)
        # In `git worktree list --porcelain`, the first entry is always the main worktree.
        is_primary = idx == 0

        dirty_paths: list[str] = []
        wt_ops: dict[str, Any] | None = None
        has_ongoing_op = False
        if exists and not is_bare:
            dirty_entries = parse_porcelain_z(Path(wt_path))
            dirty_paths = [f"{e['code']} {e['path']}" for e in dirty_entries]
            wt_ops = inspect_ongoing_ops(Path(wt_path))
            has_ongoing_op = bool(wt_ops["has_ongoing_or_dangling_op"])

        ab = ahead_behind(repo_root, trunk_ref, head) if head else None
        ahead, behind = ab if ab is not None else (-1, -1)

        if is_primary:
            disposition = "PRIMARY_WORKTREE"
        elif is_bare:
            disposition = "BARE_WORKTREE"
        elif not exists or is_prunable:
            disposition = "MISSING_PRUNABLE"
        elif has_ongoing_op:
            disposition = "KEEP_ONGOING_GIT_OP"
        elif dirty_paths:
            disposition = "KEEP_DIRTY"
        elif ahead > 0:
            disposition = "KEEP_UNMERGED"
        elif is_locked:
            disposition = "KEEP_LOCKED"
        else:
            disposition = "SAFE_TO_PRUNE_AFTER_CONFIRM"

        ongoing_summary: list[str] = []
        if wt_ops and has_ongoing_op:
            if wt_ops.get("rebase_merge"):
                ongoing_summary.append(f"rebase-merge({wt_ops['rebase_merge'].get('head_name')})")
            if wt_ops.get("rebase_apply"):
                ongoing_summary.append("rebase-apply")
            if wt_ops.get("rebase_head"):
                ongoing_summary.append(f"REBASE_HEAD({wt_ops['rebase_head'][:10]})")
            if wt_ops.get("merge_head"):
                ongoing_summary.append(f"MERGE_HEAD({wt_ops['merge_head'][:10]})")
            if wt_ops.get("cherry_pick_head"):
                ongoing_summary.append(f"CHERRY_PICK_HEAD({wt_ops['cherry_pick_head'][:10]})")
            if wt_ops.get("revert_head"):
                ongoing_summary.append(f"REVERT_HEAD({wt_ops['revert_head'][:10]})")
            if wt_ops.get("bisect_log"):
                ongoing_summary.append("BISECT_LOG")

        results.append(
            {
                "path": wt_path,
                "branch": branch,
                "head": head[:12],
                "exists": exists,
                "is_primary": is_primary,
                "is_bare": is_bare,
                "is_locked": is_locked,
                "is_prunable": is_prunable,
                "has_ongoing_or_dangling_op": has_ongoing_op,
                "ongoing_ops_summary": ongoing_summary,
                "dirty_count": len(dirty_paths),
                "dirty_sample": dirty_paths[:10],
                "ahead_of_trunk": ahead,
                "behind_trunk": behind,
                "disposition": disposition,
            }
        )
    return results


def audit_stashes(repo_root: Path, trunk_ref: str | None = None) -> list[dict[str, Any]]:
    """
    Audit every stash including untracked files (`--include-untracked` / `^3`)
    and determine read-only integration status against `trunk_ref` via
    `git merge-tree --write-tree`.
    """
    if trunk_ref is None:
        trunk = resolve_trunk_ref(repo_root)
        trunk_ref = trunk["remote_trunk_ref"] or trunk["trunk_branch"] or "HEAD"

    trunk_sha = git_out(["rev-parse", trunk_ref], cwd=repo_root)
    trunk_tree = git_out(["rev-parse", f"{trunk_ref}^{{tree}}"], cwd=repo_root) if trunk_sha else ""

    raw = git_out(["stash", "list", "--format=%gd|%ci|%gs"], cwd=repo_root)
    results: list[dict[str, Any]] = []
    for idx, line in enumerate(raw.splitlines()):
        if not line.strip():
            continue
        parts = line.split("|", 2)
        if len(parts) < 3:
            continue
        ref, date_str, msg = parts

        # Include untracked files captured via `git stash push -u`
        stat_out = git_out(["stash", "show", "--include-untracked", "--name-only", ref], cwd=repo_root)
        files = [f for f in stat_out.splitlines() if f.strip()]

        # Inspect optional 3rd parent (untracked files tree)
        untracked_commit = git_out(["rev-parse", "--verify", "--quiet", f"{ref}^3"], cwd=repo_root)
        untracked_files: list[str] = []
        untracked_unintegrated = False
        if untracked_commit:
            u_lines = git_out(
                ["ls-tree", "-r", "--format=%(objectname) %(path)", untracked_commit],
                cwd=repo_root,
            ).splitlines()
            for ul in u_lines:
                if " " not in ul:
                    continue
                oid, upath = ul.split(" ", 1)
                untracked_files.append(upath)
                if trunk_sha and not untracked_unintegrated:
                    chk = git_out(["rev-parse", "--verify", "--quiet", f"{trunk_sha}:{upath}"], cwd=repo_root)
                    if chk != oid:
                        untracked_unintegrated = True

        # Read-only 3-way integration check against trunk
        integration_status = "UNKNOWN"
        base_sha = git_out(["rev-parse", "--verify", "--quiet", f"{ref}^1"], cwd=repo_root)
        stash_sha = git_out(["rev-parse", "--verify", "--quiet", ref], cwd=repo_root)
        if trunk_sha and trunk_tree and base_sha and stash_sha:
            mt_proc = run_git(
                ["merge-tree", "--write-tree", f"--merge-base={base_sha}", trunk_sha, stash_sha],
                cwd=repo_root,
                check=False,
            )
            if mt_proc.returncode == 0:
                res_tree = mt_proc.stdout.splitlines()[0].strip() if mt_proc.stdout.splitlines() else ""
                if res_tree == trunk_tree and not untracked_unintegrated:
                    integration_status = "ALREADY_INTEGRATED"
                else:
                    integration_status = "CLEAN_UNINTEGRATED"
            elif mt_proc.returncode == 1:
                integration_status = "CONFLICTS_WITH_TRUNK"

        branch_match = re.match(r"^(?:WIP on|On)\s+([^:]+):", msg)
        origin_branch = branch_match.group(1).strip() if branch_match else "unknown"

        if integration_status == "ALREADY_INTEGRATED":
            disposition = "ALREADY_INTEGRATED_CONFIRM_BEFORE_DROP"
        elif idx < 3 or any(
            f in ("package.json", "package-lock.json", "scripts/qa/citation-drift-baseline.json") for f in files
        ):
            disposition = (
                "RETAIN_AND_REVIEW_CLEAN_APPLICABLE"
                if integration_status == "CLEAN_UNINTEGRATED"
                else "RETAIN_AND_REVIEW_CONFLICTS"
            )
        else:
            disposition = "RETAIN_HISTORICAL_DO_NOT_DROP_WITHOUT_APPROVAL"

        results.append(
            {
                "ref": ref,
                "date": date_str[:10],
                "origin_branch": origin_branch,
                "file_count": len(files),
                "untracked_file_count": len(untracked_files),
                "files_sample": files[:10],
                "integration_status": integration_status,
                "message": msg[:140],
                "disposition": disposition,
            }
        )
    return results


# ---------------------------------------------------------------------------
# GitHub PR fetching & 8-state reconciliation classifier
# ---------------------------------------------------------------------------

_HIGH_RISK_PATH_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"^firestore\.rules$"),
    re.compile(r"^\.github/workflows/"),
    re.compile(r"^firebase\.json$"),
    re.compile(r"^scripts/deploy-"),
    re.compile(r"^src/server/firebaseAdmin\.ts$"),
    re.compile(r"^src/server/contentSecurityPolicy\.ts$"),
    re.compile(r"^src/server/routes/(billing|auth|workspace|admin)", re.IGNORECASE),
    re.compile(r"^src/server/middleware/"),
)

_STOP_WORDS = {
    "a", "an", "and", "the", "to", "for", "of", "in", "on", "with", "by", "from",
    "add", "fix", "feat", "chore", "refactor", "perf", "ci", "docs", "style",
    "test", "build", "update", "wire", "use", "into", "over", "via",
}


def normalize_topic_tokens(title: str) -> set[str]:
    """Extract normalized domain tokens from a PR title for duplicate detection."""
    cleaned = re.sub(r"^[a-z]+(?:\([^)]+\))?!?:\s*", "", title.strip().lower())
    tokens = re.findall(r"[a-z0-9]{3,}", cleaned)
    return {t for t in tokens if t not in _STOP_WORDS}


def extract_title_scope(title: str) -> str:
    m = re.match(r"^[a-z]+\(([^)]+)\)", title.strip().lower())
    return m.group(1) if m else ""


_HUB_FILES: frozenset[str] = frozenset(
    {
        "server.ts",
        "package.json",
        "package-lock.json",
        "firebase.json",
        "firestore.rules",
        "README.md",
        "AGENTS.md",
        "src/App.tsx",
        "src/pages/app/MapPage.tsx",
        "src/components/map/drawer/RightDetailDrawer.tsx",
        "src/components/landing/HeroCopy.tsx",
        "src/config/routeManifest.ts",
        "src/config/appRouteTable.ts",
        "src/registry/mapLayerRegistry.ts",
        "src/registry/gisEndpoints.ts",
        "docs/planning/15-NEXT-WORK-QUEUE.md",
        "docs/planning/08-licence-registry.json",
        "scripts/qa/citation-drift-baseline.json",
    }
)


def overlap_coefficient(a: set[str], b: set[str]) -> float:
    """Szymkiewicz-Simpson overlap coefficient |A ∩ B| / min(|A|, |B|)."""
    if not a or not b:
        return 0.0
    return len(a & b) / min(len(a), len(b))


def jaccard(a: set[str], b: set[str]) -> float:
    if not a or not b:
        return 0.0
    union = a | b
    return len(a & b) / len(union)


def _extract_pr_checks(pr: dict[str, Any], required_check_name: str = "CI & Security Checks") -> dict[str, Any]:
    """
    Extract PR check status, deduplicating re-run CheckRuns/StatusContexts by
    name so the latest run governs instead of stale earlier failures.
    """
    commits = ((pr.get("commits") or {}).get("nodes") or [])
    rollup = (commits[0].get("commit", {}).get("statusCheckRollup") if commits else None) or {}
    ctxs_obj = rollup.get("contexts") or {}
    ctxs = ctxs_obj.get("nodes") or []
    truncated_contexts = bool((ctxs_obj.get("pageInfo") or {}).get("hasNextPage"))

    # Keep only the latest entry per check name using (timestamp, sequence_index)
    latest_by_name: dict[str, tuple[tuple[str, int], dict[str, Any]]] = {}
    for idx, c in enumerate(ctxs):
        tname = c.get("__typename")
        if tname == "CheckRun":
            name = c.get("name") or ""
            ts = c.get("completedAt") or c.get("startedAt") or ""
            entry = {
                "kind": "CheckRun",
                "name": name,
                "status": (c.get("status") or "").upper(),
                "conclusion": (c.get("conclusion") or "").upper() or None,
            }
        elif tname == "StatusContext":
            name = c.get("context") or ""
            ts = c.get("createdAt") or ""
            entry = {
                "kind": "StatusContext",
                "name": name,
                "state": (c.get("state") or "").upper(),
            }
        else:
            continue

        if not name:
            continue
        rank = (ts, idx)
        prev = latest_by_name.get(name)
        if prev is None or rank >= prev[0]:
            latest_by_name[name] = (rank, entry)

    required_state = "MISSING"
    failed_checks: list[str] = []
    pending_checks: list[str] = []
    gitguardian_failed = False

    for name, (_, entry) in latest_by_name.items():
        if entry["kind"] == "CheckRun":
            status = entry["status"]
            concl = entry["conclusion"]
            if name == required_check_name:
                required_state = concl or status or "MISSING"
            if name == "GitGuardian Security Checks" and concl == "FAILURE":
                gitguardian_failed = True
            if concl in ("FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"):
                failed_checks.append(name)
            elif status in ("QUEUED", "IN_PROGRESS", "WAITING", "PENDING") and concl is None:
                pending_checks.append(name)
        else:
            state = entry["state"]
            if name == required_check_name:
                required_state = state or "MISSING"
            if name == "GitGuardian Security Checks" and state in ("FAILURE", "ERROR"):
                gitguardian_failed = True
            if state in ("FAILURE", "ERROR"):
                failed_checks.append(name)
            elif state == "PENDING":
                pending_checks.append(name)

    non_gg_failures = [f for f in failed_checks if f != "GitGuardian Security Checks"]
    return {
        "rollup_state": rollup.get("state") or "NONE",
        "required_check_state": required_state,
        "failed_checks": sorted(set(failed_checks)),
        "non_gitguardian_failures": sorted(set(non_gg_failures)),
        "pending_checks": sorted(set(pending_checks)),
        "gitguardian_failed": gitguardian_failed,
        "truncated_contexts": truncated_contexts,
    }


def _has_high_risk_files(files: Iterable[str]) -> list[str]:
    hits = []
    for path in files:
        if any(pat.search(path) for pat in _HIGH_RISK_PATH_PATTERNS):
            hits.append(path)
    return sorted(set(hits))


def classify_open_prs(
    open_prs: list[dict[str, Any]],
    merged_prs: list[dict[str, Any]] | None = None,
    *,
    required_check_name: str = "CI & Security Checks",
    require_human_approval: bool = False,
    expected_base_branch: str | None = None,
) -> dict[str, Any]:
    """
    Classify every open PR into the canonical 8-state reconciliation taxonomy:
      READY_TO_MERGE, NEEDS_REBASE, HAS_CONFLICTS, DUPLICATE, BLOCKED, DRAFT,
      ALREADY_INTEGRATED, REQUIRES_HUMAN_REVIEW.

    Detects:
      - Open PRs whose work is already merged on trunk (ALREADY_INTEGRATED).
      - Open non-draft PR clusters implementing overlapping/competing versions
        of the same feature (canonical winner kept, siblings marked DUPLICATE;
        draft PRs never sideline non-draft PRs).
      - Explicit CHANGES_REQUESTED reviews (always BLOCKED).
      - Non-trunk baseRefName targets (flagged REQUIRES_HUMAN_REVIEW).
      - Systemic CI failures (e.g. GitGuardian failing on >=50% of open PRs).
      - High-risk security/infra/workflow paths requiring explicit human review.
    """
    merged_prs = merged_prs or []
    merged_index = [
        {
            "number": m.get("number"),
            "title": m.get("title", ""),
            "headRefOid": m.get("headRefOid") or "",
            "tokens": normalize_topic_tokens(m.get("title", "")),
            "scope": extract_title_scope(m.get("title", "")),
        }
        for m in merged_prs
    ]

    enriched: list[dict[str, Any]] = []
    for pr in open_prs:
        num = pr["number"]
        title = pr.get("title", "")
        files_obj = pr.get("files") or {}
        files = [f["path"] for f in (files_obj.get("nodes") or []) if isinstance(f, dict) and f.get("path")]
        truncated_files = bool((files_obj.get("pageInfo") or {}).get("hasNextPage"))
        threads_obj = pr.get("reviewThreads") or {}
        threads = threads_obj.get("nodes") or []
        truncated_threads = bool((threads_obj.get("pageInfo") or {}).get("hasNextPage"))
        unresolved_threads = sum(1 for t in threads if not t.get("isResolved"))
        checks = _extract_pr_checks(pr, required_check_name=required_check_name)
        high_risk = _has_high_risk_files(files)
        tokens = normalize_topic_tokens(title)
        scope = extract_title_scope(title)
        head_oid = pr.get("headRefOid") or ""
        norm_title = re.sub(r"^[a-z]+(?:\([^)]+\))?!?:\s*", "", title.strip().lower())

        # Check already-integrated against recently merged PRs (OID or semantic title match)
        matched_merged = None
        for m in merged_index:
            if head_oid and m["headRefOid"] and head_oid == m["headRefOid"]:
                matched_merged = {"number": m["number"], "title": m["title"], "similarity": 1.0}
                break
            sim = jaccard(tokens, m["tokens"])
            m_norm = re.sub(r"^[a-z]+(?:\([^)]+\))?!?:\s*", "", m["title"].strip().lower())
            exact_norm = bool(
                norm_title
                and norm_title == m_norm
                and (len(tokens) >= 3 or (scope and scope == m["scope"]))
            )
            if exact_norm or (sim >= 0.72 and len(tokens & m["tokens"]) >= 4):
                matched_merged = {"number": m["number"], "title": m["title"], "similarity": round(sim, 2)}
                break

        enriched.append(
            {
                "number": num,
                "title": title,
                "author": (pr.get("author") or {}).get("login") or "unknown",
                "headRefName": pr.get("headRefName", ""),
                "baseRefName": pr.get("baseRefName", ""),
                "isDraft": bool(pr.get("isDraft")),
                "mergeable": pr.get("mergeable") or "UNKNOWN",
                "mergeStateStatus": pr.get("mergeStateStatus") or "UNKNOWN",
                "reviewDecision": pr.get("reviewDecision"),
                "updatedAt": pr.get("updatedAt", ""),
                "changedFiles": pr.get("changedFiles", len(files)),
                "files": files,
                "truncatedFiles": truncated_files,
                "truncatedThreads": truncated_threads,
                "unresolvedThreads": unresolved_threads,
                "checks": checks,
                "highRiskFiles": high_risk,
                "tokens": tokens,
                "scope": scope,
                "matchedMerged": matched_merged,
            }
        )

    # Detect duplicate clusters among active (non-draft, non-already-integrated) open PRs
    parent: dict[int, int] = {p["number"]: p["number"] for p in enriched}

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a: int, b: int) -> None:
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    for i in range(len(enriched)):
        a = enriched[i]
        if a["matchedMerged"] or a["isDraft"]:
            continue
        domain_files_a = set(a["files"]) - _HUB_FILES
        for j in range(i + 1, len(enriched)):
            b = enriched[j]
            if b["matchedMerged"] or b["isDraft"]:
                continue
            domain_files_b = set(b["files"]) - _HUB_FILES
            title_sim = jaccard(a["tokens"], b["tokens"])
            title_ov = overlap_coefficient(a["tokens"], b["tokens"])
            shared_tokens = len(a["tokens"] & b["tokens"])
            shared_domain = len(domain_files_a & domain_files_b)
            file_ov = overlap_coefficient(domain_files_a, domain_files_b) if (domain_files_a and domain_files_b) else 0.0
            same_scope = bool(a["scope"] and a["scope"] == b["scope"])

            title_dup = (title_sim >= 0.58 and shared_tokens >= 3) or (
                same_scope and title_ov >= 0.65 and shared_tokens >= 4
            )
            file_dup = (
                (file_ov >= 0.60 and shared_domain >= 2 and (title_ov >= 0.25 or (same_scope and shared_tokens >= 2)))
                or (
                    shared_domain >= 1
                    and len(domain_files_a) == 1
                    and len(domain_files_b) == 1
                    and title_ov >= 0.45
                )
            )
            if title_dup or file_dup:
                union(a["number"], b["number"])

    clusters_map: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for p in enriched:
        if not p["matchedMerged"] and not p["isDraft"]:
            clusters_map[find(p["number"])].append(p)

    duplicate_of: dict[int, int] = {}
    duplicate_clusters: list[dict[str, Any]] = []
    for members in clusters_map.values():
        if len(members) <= 1:
            continue

        def _rank_key(p: dict[str, Any]) -> tuple[Any, ...]:
            c = p["checks"]
            return (
                0 if p["isDraft"] else 1,
                1 if c["required_check_state"] == "SUCCESS" else 0,
                1 if p["mergeable"] == "MERGEABLE" else 0,
                1 if p["unresolvedThreads"] == 0 and p["reviewDecision"] != "CHANGES_REQUESTED" else 0,
                -len(c["non_gitguardian_failures"]),
                p["updatedAt"],
                p["number"],
            )

        ranked = sorted(members, key=_rank_key, reverse=True)
        winner = ranked[0]
        losers = ranked[1:]
        for loser in losers:
            duplicate_of[loser["number"]] = winner["number"]
        duplicate_clusters.append(
            {
                "canonical_pr": winner["number"],
                "canonical_title": winner["title"],
                "duplicate_prs": [{"number": l["number"], "title": l["title"]} for l in losers],
            }
        )

    # Detect systemic CI failures (e.g., GitGuardian firing on >=50% of PRs)
    gg_fail_count = sum(1 for p in enriched if p["checks"]["gitguardian_failed"])
    systemic_alerts: list[str] = []
    if len(enriched) >= 5 and gg_fail_count / len(enriched) >= 0.5:
        systemic_alerts.append(
            f"Systemic GitGuardian failure: {gg_fail_count}/{len(enriched)} open PRs fail "
            "'GitGuardian Security Checks' (likely an inherited trunk commit, separate from "
            f"the required '{required_check_name}' check)."
        )

    lint_fail_count = sum(1 for p in enriched if "Lint, Typecheck & Build" in p["checks"]["failed_checks"])
    if len(enriched) >= 5 and lint_fail_count / len(enriched) >= 0.3:
        systemic_alerts.append(
            f"Widespread Lint/Typecheck/Build failure: {lint_fail_count}/{len(enriched)} open PRs fail "
            "'Lint, Typecheck & Build' (e.g. token ratchet / AST guard drift after recent trunk merges)."
        )

    # Final 8-state classification
    classified: list[dict[str, Any]] = []
    status_counts: Counter[str] = Counter()

    for p in enriched:
        num = p["number"]
        c = p["checks"]
        reasons: list[str] = []

        if p["isDraft"]:
            status = "DRAFT"
            reasons.append("PR is marked as draft.")
        elif p["matchedMerged"]:
            status = "ALREADY_INTEGRATED"
            m = p["matchedMerged"]
            reasons.append(f"Matches already-merged PR #{m['number']} (similarity={m['similarity']}): {m['title'][:70]}")
        elif num in duplicate_of:
            status = "DUPLICATE"
            reasons.append(f"Overlapping/duplicate of open PR #{duplicate_of[num]}.")
        elif p["mergeable"] == "CONFLICTING" or p["mergeStateStatus"] == "DIRTY":
            status = "HAS_CONFLICTS"
            reasons.append(f"mergeable={p['mergeable']}, mergeStateStatus={p['mergeStateStatus']}.")
        elif p["reviewDecision"] == "CHANGES_REQUESTED":
            status = "BLOCKED"
            reasons.append("Reviewer requested changes (reviewDecision=CHANGES_REQUESTED).")
        elif p["unresolvedThreads"] > 0:
            status = "BLOCKED"
            reasons.append(f"{p['unresolvedThreads']} unresolved review thread(s) (Ruleset requires resolution).")
        elif c["non_gitguardian_failures"]:
            status = "BLOCKED"
            reasons.append(f"Failing CI checks: {', '.join(c['non_gitguardian_failures'][:5])}.")
        elif c["required_check_state"] != "SUCCESS":
            status = "BLOCKED"
            reasons.append(
                f"Required check '{required_check_name}' is {c['required_check_state']} (pending: {len(c['pending_checks'])})."
            )
        elif expected_base_branch and p["baseRefName"] and p["baseRefName"] != expected_base_branch:
            status = "REQUIRES_HUMAN_REVIEW"
            reasons.append(
                f"Targets non-trunk base branch '{p['baseRefName']}' instead of '{expected_base_branch}'."
            )
        elif p["highRiskFiles"]:
            status = "REQUIRES_HUMAN_REVIEW"
            reasons.append(f"Touches high-risk path(s): {', '.join(p['highRiskFiles'][:5])}.")
        elif require_human_approval and p["reviewDecision"] != "APPROVED":
            status = "REQUIRES_HUMAN_REVIEW"
            reasons.append(f"reviewDecision={p['reviewDecision']} (human approval required).")
        elif p["mergeable"] == "UNKNOWN":
            status = "BLOCKED"
            reasons.append(f"GitHub mergeability is UNKNOWN (mergeStateStatus={p['mergeStateStatus']}); retry after recompute.")
        elif p["mergeStateStatus"] == "BEHIND":
            status = "NEEDS_REBASE"
            reasons.append("Required check passed, mergeable, 0 unresolved threads; branch is BEHIND trunk.")
        elif p["mergeStateStatus"] in ("CLEAN", "HAS_HOOKS"):
            status = "READY_TO_MERGE"
            reasons.append("Required check passed, up-to-date, mergeable, 0 unresolved threads, non-high-risk.")
        else:
            status = "BLOCKED"
            reasons.append(f"mergeStateStatus={p['mergeStateStatus']}, required_check={c['required_check_state']}.")

        if c["gitguardian_failed"]:
            reasons.append("Note: non-required GitGuardian check reports FAILURE.")
        if c["truncated_contexts"] or p["truncatedFiles"] or p["truncatedThreads"]:
            reasons.append(
                "Warning: GraphQL pagination truncated "
                + ", ".join(
                    k
                    for k, flag in (
                        ("contexts", c["truncated_contexts"]),
                        ("files", p["truncatedFiles"]),
                        ("reviewThreads", p["truncatedThreads"]),
                    )
                    if flag
                )
                + "."
            )

        status_counts[status] += 1
        classified.append(
            {
                "number": num,
                "title": p["title"],
                "author": p["author"],
                "headRefName": p["headRefName"],
                "baseRefName": p["baseRefName"],
                "classification": status,
                "reasons": reasons,
                "mergeable": p["mergeable"],
                "mergeStateStatus": p["mergeStateStatus"],
                "reviewDecision": p["reviewDecision"],
                "unresolvedThreads": p["unresolvedThreads"],
                "changedFiles": p["changedFiles"],
                "requiredCheckState": c["required_check_state"],
                "nonGitGuardianFailures": c["non_gitguardian_failures"],
                "gitGuardianFailed": c["gitguardian_failed"],
                "highRiskFiles": p["highRiskFiles"],
                "duplicateOf": duplicate_of.get(num),
                "matchedMerged": p["matchedMerged"],
                "updatedAt": p["updatedAt"],
            }
        )

    return {
        "total_open_prs": len(classified),
        "classification_counts": dict(status_counts),
        "duplicate_cluster_count": len(duplicate_clusters),
        "duplicate_clusters": duplicate_clusters,
        "systemic_ci_alerts": systemic_alerts,
        "prs": classified,
    }


def _run_gh_graphql(query: str, variables: dict[str, str | int]) -> dict[str, Any]:
    cmd = ["gh", "api", "graphql", "-f", f"query={query}"]
    for k, v in variables.items():
        if isinstance(v, int):
            cmd += ["-F", f"{k}={v}"]
        else:
            cmd += ["-f", f"{k}={v}"]
    raw = subprocess.check_output(cmd, text=True)
    data = json.loads(raw)
    if data.get("errors"):
        raise RuntimeError(f"GitHub GraphQL error: {json.dumps(data['errors'])[:400]}")
    if "data" not in data or not data["data"]:
        raise RuntimeError("GitHub GraphQL returned empty data payload.")
    return data["data"]


def fetch_github_prs_graphql(owner: str, repo: str, *, page_size: int = 20) -> list[dict[str, Any]]:
    """Fetch all open PRs in small GraphQL chunks to avoid HTTP 504 timeouts."""
    query = """
    query($owner: String!, $repo: String!, $pageSize: Int!, $cursor: String) {
      repository(owner: $owner, name: $repo) {
        pullRequests(states: OPEN, first: $pageSize, after: $cursor, orderBy: {field: UPDATED_AT, direction: DESC}) {
          pageInfo { hasNextPage endCursor }
          nodes {
            number
            title
            isDraft
            headRefName
            baseRefName
            headRefOid
            mergeable
            mergeStateStatus
            reviewDecision
            updatedAt
            author { login }
            labels(first: 15) { nodes { name } }
            reviewThreads(first: 100) {
              pageInfo { hasNextPage }
              nodes { isResolved }
            }
            changedFiles
            additions
            deletions
            files(first: 100) {
              pageInfo { hasNextPage }
              nodes { path }
            }
            commits(last: 1) {
              nodes {
                commit {
                  oid
                  statusCheckRollup {
                    state
                    contexts(first: 100) {
                      pageInfo { hasNextPage }
                      nodes {
                        __typename
                        ... on CheckRun { name status conclusion startedAt completedAt }
                        ... on StatusContext { context state createdAt }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
    """
    all_prs: list[dict[str, Any]] = []
    cursor: str | None = None
    while True:
        variables: dict[str, str | int] = {"owner": owner, "repo": repo, "pageSize": page_size}
        if cursor:
            variables["cursor"] = cursor
        data = _run_gh_graphql(query, variables)
        conn = data["repository"]["pullRequests"]
        all_prs.extend(conn["nodes"])
        if not conn["pageInfo"]["hasNextPage"]:
            break
        cursor = conn["pageInfo"]["endCursor"]
    return all_prs


def fetch_recent_merged_prs(
    owner: str,
    repo: str,
    *,
    limit: int = 120,
) -> list[dict[str, Any]]:
    """
    Fetch recently merged PRs via GraphQL ordered by UPDATED_AT DESC using
    explicit owner/repo (works from any cwd and captures older-numbered PRs
    merged recently).
    """
    query = """
    query($owner: String!, $repo: String!, $pageSize: Int!, $cursor: String) {
      repository(owner: $owner, name: $repo) {
        pullRequests(states: MERGED, first: $pageSize, after: $cursor, orderBy: {field: UPDATED_AT, direction: DESC}) {
          pageInfo { hasNextPage endCursor }
          nodes {
            number
            title
            headRefName
            headRefOid
            mergedAt
            mergeCommit { oid }
          }
        }
      }
    }
    """
    merged: list[dict[str, Any]] = []
    cursor: str | None = None
    remaining = max(0, limit)
    while remaining > 0:
        batch = min(50, remaining)
        variables: dict[str, str | int] = {"owner": owner, "repo": repo, "pageSize": batch}
        if cursor:
            variables["cursor"] = cursor
        data = _run_gh_graphql(query, variables)
        conn = data["repository"]["pullRequests"]
        nodes = conn["nodes"] or []
        merged.extend(nodes)
        remaining -= len(nodes)
        if not conn["pageInfo"]["hasNextPage"] or not nodes:
            break
        cursor = conn["pageInfo"]["endCursor"]
    return merged[:limit]


def parse_origin_owner_repo(repo_root: Path) -> tuple[str, str]:
    url = git_out(["remote", "get-url", "origin"], cwd=repo_root)
    m = re.search(r"github\.com[:/]([^/]+)/([^/]+?)(?:\.git)?/?$", url)
    if not m:
        raise RuntimeError(f"Could not parse GitHub owner/repo from origin URL: {url}")
    return m.group(1), m.group(2)


# ---------------------------------------------------------------------------
# Invariant verifier
# ---------------------------------------------------------------------------

def verify_invariant(repo_root: Path) -> dict[str, Any]:
    """
    Verify the pre-deployment Git synchronisation invariant:
      - HEAD is attached to a working branch (not detached)
      - Current working branch HEAD == local <trunk> == origin/<trunk>
      - Working tree is clean
      - Index is clean
      - No ongoing or dangling merge/rebase/cherry-pick/revert/bisect operations
    """
    trunk = resolve_trunk_ref(repo_root)
    ops = inspect_ongoing_ops(repo_root)
    head_sha = git_out(["rev-parse", "HEAD"], cwd=repo_root)
    head_branch = git_out(["rev-parse", "--abbrev-ref", "HEAD"], cwd=repo_root)
    dirty_entries = parse_porcelain_z(repo_root)

    staged_rc = run_git(["diff", "--cached", "--exit-code"], cwd=repo_root, check=False).returncode
    trunk_diff_rc = (
        run_git(
            [
                "diff",
                "--exit-code",
                f"refs/heads/{trunk['trunk_branch']}",
                f"refs/remotes/{trunk['remote_trunk_ref']}",
                "--",
            ],
            cwd=repo_root,
            check=False,
        ).returncode
        if trunk["trunk_branch"] and trunk["remote_trunk_ref"]
        else 1
    )

    checks = {
        "head_attached": ops["head_symbolic_ref"] != "DETACHED",
        "head_matches_local_trunk": bool(head_sha and head_sha == trunk["local_trunk_sha"]),
        "local_trunk_matches_remote_trunk": bool(
            trunk["local_trunk_sha"] and trunk["local_trunk_sha"] == trunk["remote_trunk_sha"]
        ),
        "head_matches_remote_trunk": bool(head_sha and head_sha == trunk["remote_trunk_sha"]),
        "working_tree_clean": len(dirty_entries) == 0,
        "index_clean": staged_rc == 0,
        "trunk_diff_empty": trunk_diff_rc == 0,
        "no_ongoing_or_dangling_git_ops": not ops["has_ongoing_or_dangling_op"],
    }

    warnings: list[str] = []
    sec = trunk["secondary_branch"]
    if trunk["secondary_local_sha"] and trunk["secondary_local_sha"] != trunk["remote_trunk_sha"]:
        warnings.append(
            f"Legacy branch '{sec}' ({trunk['secondary_local_sha'][:10]}) diverges from "
            f"canonical trunk '{trunk['remote_trunk_ref']}' ({(trunk['remote_trunk_sha'] or '')[:10]})."
        )
    if trunk["secondary_remote_sha"] and trunk["secondary_remote_sha"] != trunk["remote_trunk_sha"]:
        warnings.append(
            f"Remote legacy branch 'origin/{sec}' ({trunk['secondary_remote_sha'][:10]}) diverges from "
            f"canonical trunk '{trunk['remote_trunk_ref']}' ({(trunk['remote_trunk_sha'] or '')[:10]})."
        )

    passed = all(checks.values())
    return {
        "invariant_passed": passed,
        "head_branch": head_branch,
        "head_sha": head_sha,
        "trunk": trunk,
        "checks": checks,
        "dirty_path_count": len(dirty_entries),
        "ongoing_ops": ops,
        "warnings": warnings,
    }


# ---------------------------------------------------------------------------
# Markdown inventory renderer
# ---------------------------------------------------------------------------

def render_markdown_report(audit: dict[str, Any]) -> str:
    lines: list[str] = []
    inv = audit["invariant"]
    trunk = inv["trunk"]
    mt = audit["dirty_merge_tree"]
    pr_sec = audit.get("pull_requests")
    br = audit["branches"]
    wts = audit["worktrees"]
    stashes = audit["stashes"]
    sec_num = 1

    lines.append("# CapeWise Git Repository Reconciliation Inventory")
    lines.append("")
    lines.append(f"- **Generated (UTC):** `{audit['generated_at_utc']}`")
    lines.append(f"- **Repository root:** `{audit['repo_root']}`")
    lines.append(f"- **Current working branch:** `{inv['head_branch']}` @ `{(inv['head_sha'] or '')[:12]}`")
    lines.append(
        f"- **Canonical trunk (`origin/HEAD`):** `{trunk['remote_trunk_ref']}` "
        f"(local `{trunk['trunk_branch']}` @ `{(trunk['local_trunk_sha'] or '')[:12]}` vs "
        f"`{trunk['remote_trunk_ref']}` @ `{(trunk['remote_trunk_sha'] or '')[:12]}`)"
    )
    lines.append(f"- **Pre-deploy invariant passed:** `{'PASS' if inv['invariant_passed'] else 'FAIL (BLOCKED)'}`")
    lines.append("")

    lines.append(f"## {sec_num}. Ongoing / Dangling Git Operations")
    sec_num += 1
    ops = inv["ongoing_ops"]
    wt_op_hits = [w for w in wts if not w.get("is_primary") and w.get("has_ongoing_or_dangling_op")]
    if not ops["has_ongoing_or_dangling_op"] and not wt_op_hits:
        lines.append("None detected.")
    else:
        if ops.get("rebase_merge"):
            rm = ops["rebase_merge"]
            lines.append(
                f"- **CRITICAL — Primary `.git/rebase-merge` detected** (`head-name={rm['head_name']}`, "
                f"`orig-head={rm['orig_head']}`, `onto={rm['onto']}`, `stopped-sha={rm['stopped_sha']}`, "
                f"progress `{rm['msgnum']}/{rm['end']}`, remaining todo commands=`{rm['remaining_todo_commands']}`, "
                f"`dangling_head_mismatch={rm['dangling_head_mismatch']}`)."
            )
        if ops.get("rebase_apply"):
            lines.append("- Primary `.git/rebase-apply` detected.")
        if ops.get("rebase_head"):
            lines.append(f"- Primary `REBASE_HEAD`: `{ops['rebase_head']}`")
        if ops.get("merge_head"):
            lines.append(f"- Primary `MERGE_HEAD`: `{ops['merge_head']}`")
        if ops.get("cherry_pick_head"):
            lines.append(f"- Primary `CHERRY_PICK_HEAD`: `{ops['cherry_pick_head']}`")
        if ops.get("revert_head"):
            lines.append(f"- Primary `REVERT_HEAD`: `{ops['revert_head']}`")
        if ops.get("bisect_log"):
            lines.append("- Primary `BISECT_LOG` detected.")
        for w in wt_op_hits:
            lines.append(
                f"- **Secondary worktree ongoing/dangling op:** `{w['path']}` (`{w['branch']}`): "
                f"{', '.join(w.get('ongoing_ops_summary') or ['detected'])}"
            )
    lines.append("")

    lines.append(f"## {sec_num}. Working Tree & Branch vs Canonical Trunk (`git merge-tree` dry-run)")
    sec_num += 1
    if mt.get("error"):
        lines.append(f"- **ERROR:** `{mt['error']}`")
    lines.append(f"- **Dirty paths:** `{mt.get('dirty_file_count', 0)}`")
    lines.append(f"- **Committed branch paths ahead of merge-base:** `{mt.get('committed_branch_file_count', 0)}`")
    lines.append(f"- **Files changed on `{mt.get('target_ref')}` since merge-base:** `{mt.get('target_changed_file_count', 0)}`")
    lines.append(f"- **Overlapping files:** `{len(mt.get('overlapping_files', []))}`")
    lines.append(f"- **Conflicting files (`merge-tree`):** `{len(mt.get('conflicting_files', []))}`")
    lines.append(f"- **Cleanly auto-merging overlapping files:** `{len(mt.get('auto_merged_overlapping_files', []))}`")
    lines.append(f"- **Disjoint local files:** `{len(mt.get('disjoint_files', []))}`")
    if mt.get("conflicting_files"):
        lines.append("")
        lines.append("### Conflicting paths requiring semantic resolution")
        for f in mt["conflicting_files"]:
            lines.append(f"- `{f}`")
    lines.append("")

    if pr_sec:
        lines.append(f"## {sec_num}. Open GitHub Pull Requests Classification")
        sec_num += 1
        lines.append(f"- **Total open PRs:** `{pr_sec['total_open_prs']}`")
        lines.append(f"- **Duplicate clusters detected:** `{pr_sec['duplicate_cluster_count']}`")
        lines.append("")
        lines.append("| Classification | Count |")
        lines.append("| --- | ---: |")
        for k in (
            "READY_TO_MERGE",
            "NEEDS_REBASE",
            "HAS_CONFLICTS",
            "DUPLICATE",
            "ALREADY_INTEGRATED",
            "BLOCKED",
            "DRAFT",
            "REQUIRES_HUMAN_REVIEW",
        ):
            lines.append(f"| `{k}` | {pr_sec['classification_counts'].get(k, 0)} |")
        lines.append("")
        if pr_sec["systemic_ci_alerts"]:
            lines.append("### Systemic CI Alerts")
            for alert in pr_sec["systemic_ci_alerts"]:
                lines.append(f"- {alert}")
            lines.append("")
        if pr_sec["duplicate_clusters"]:
            lines.append("### Duplicate / Competing PR Clusters")
            for cl in pr_sec["duplicate_clusters"][:30]:
                dups = ", ".join(f"#{d['number']}" for d in cl["duplicate_prs"])
                lines.append(f"- Canonical `#{cl['canonical_pr']}` ({cl['canonical_title'][:75]}) ← duplicates: {dups}")
            if len(pr_sec["duplicate_clusters"]) > 30:
                lines.append(f"- ...and `{len(pr_sec['duplicate_clusters']) - 30}` more cluster(s) in JSON artifact.")
            lines.append("")

        already = [p for p in pr_sec["prs"] if p["classification"] == "ALREADY_INTEGRATED"]
        if already:
            lines.append("### Already Integrated Open PRs")
            for p in already[:25]:
                m = p["matchedMerged"]
                lines.append(f"- `#{p['number']}` ({p['title'][:70]}) → already merged as `#{m['number']}`")
            if len(already) > 25:
                lines.append(f"- ...and `{len(already) - 25}` more in JSON artifact.")
            lines.append("")

        rebase_ready = [p for p in pr_sec["prs"] if p["classification"] in ("READY_TO_MERGE", "NEEDS_REBASE")]
        if rebase_ready:
            lines.append("### Eligible PRs (Green Required Check, Non-Duplicate, Non-High-Risk)")
            for p in rebase_ready[:35]:
                lines.append(
                    f"- `#{p['number']}` [{p['classification']}] files={p['changedFiles']} — {p['title'][:85]}"
                )
            if len(rebase_ready) > 35:
                lines.append(f"- ...and `{len(rebase_ready) - 35}` more eligible PR(s) in JSON artifact.")
            lines.append("")

    lines.append(f"## {sec_num}. Local & Remote Branches")
    sec_num += 1
    lines.append(f"- **Total local branches:** `{br['total_local_branches']}` (fully merged into trunk: `{br['fully_merged_into_trunk_count']}`)")
    lines.append(
        f"- **Total remote-tracking branches (excluding symbolic HEAD):** `{br['total_remote_tracking_refs']}` "
        f"(merged into trunk: `{br.get('remote_merged_into_trunk_count', 0)}`, unmerged: `{br.get('remote_unmerged_count', 0)}`)"
    )
    lines.append(f"- **Unmerged human/feature branches:** `{br['unmerged_human_count']}`")
    lines.append(f"- **Unmerged bot/tmp/pr branches:** `{br['unmerged_bot_or_tmp_count']}`")
    lines.append(f"- **Unmerged backup/wip branches:** `{br['unmerged_backup_or_wip_count']}`")
    lines.append(f"- **Local branches with unpushed commits vs upstream:** `{br.get('unpushed_local_count', 0)}`")
    lines.append(f"- **Local branches with `[gone]` upstream:** `{br.get('gone_upstream_count', 0)}`")
    lines.append(f"- **Duplicate-SHA local branch groups:** `{br.get('duplicate_sha_group_count', 0)}`")
    lines.append("")

    lines.append(f"## {sec_num}. Worktrees")
    sec_num += 1
    lines.append("| Path | Branch | HEAD | Dirty | Ongoing Op | +Ahead/-Behind | Disposition |")
    lines.append("| --- | --- | --- | ---: | --- | --- | --- |")
    for wt in wts:
        op_txt = ", ".join(wt.get("ongoing_ops_summary") or []) or "none"
        lines.append(
            f"| `{wt['path']}` | `{wt['branch']}` | `{wt['head']}` | {wt['dirty_count']} | {op_txt} | "
            f"+{wt['ahead_of_trunk']}/-{wt['behind_trunk']} | `{wt['disposition']}` |"
        )
    lines.append("")

    lines.append(f"## {sec_num}. Stashes")
    stash_states = Counter(s.get("integration_status", "UNKNOWN") for s in stashes)
    stashes_with_untracked = sum(1 for s in stashes if s.get("untracked_file_count", 0) > 0)
    lines.append(
        f"- **Total stashes preserved:** `{len(stashes)}` "
        f"(already integrated: `{stash_states.get('ALREADY_INTEGRATED', 0)}`, "
        f"clean unintegrated: `{stash_states.get('CLEAN_UNINTEGRATED', 0)}`, "
        f"conflicts with trunk: `{stash_states.get('CONFLICTS_WITH_TRUNK', 0)}`, "
        f"containing untracked files: `{stashes_with_untracked}`)"
    )
    for s in stashes[:15]:
        u_note = f" +{s['untracked_file_count']} untracked" if s.get("untracked_file_count") else ""
        lines.append(
            f"- `{s['ref']}` ({s['date']}, `{s['origin_branch']}`, {s['file_count']} files{u_note}, "
            f"`{s.get('integration_status', 'UNKNOWN')}`): {s['message']}"
        )
    if len(stashes) > 15:
        lines.append(f"- ...and `{len(stashes) - 15}` older historical stashes (all preserved).")
    lines.append("")

    return "\n".join(lines)


# ---------------------------------------------------------------------------
# CLI entrypoint
# ---------------------------------------------------------------------------

def cmd_protect(args: argparse.Namespace) -> int:
    repo_root = resolve_repo_root(args.repo)
    res = protect_repository(repo_root, tag_prefix=args.prefix)
    print(json.dumps(res, indent=2))
    return 0


def cmd_merge_tree_check(args: argparse.Namespace) -> int:
    repo_root = resolve_repo_root(args.repo)
    trunk = resolve_trunk_ref(repo_root)
    target = args.target or trunk["remote_trunk_ref"] or trunk["trunk_branch"]
    if not target:
        print("ERROR: Could not resolve target trunk ref.", file=sys.stderr)
        return 1
    res = dry_run_merge_tree(repo_root, target)
    print(json.dumps(res, indent=2))
    return 0 if res.get("clean_auto_merge") else 2


def cmd_verify_invariant(args: argparse.Namespace) -> int:
    repo_root = resolve_repo_root(args.repo)
    res = verify_invariant(repo_root)
    print(json.dumps(res, indent=2))
    return 0 if res["invariant_passed"] else 2


def cmd_audit(args: argparse.Namespace) -> int:
    repo_root = resolve_repo_root(args.repo)
    inv = verify_invariant(repo_root)
    trunk = inv["trunk"]
    trunk_ref = trunk["remote_trunk_ref"] or trunk["trunk_branch"] or "HEAD"

    mt = dry_run_merge_tree(repo_root, trunk_ref)
    branches = audit_branches(repo_root, trunk_ref)
    worktrees = audit_worktrees(repo_root, trunk_ref)
    stashes = audit_stashes(repo_root, trunk_ref)

    pr_report = None
    if not args.skip_github:
        owner_repo: tuple[str, str] | None = None
        if args.prs_json:
            open_prs = json.loads(Path(args.prs_json).read_text())
        else:
            owner_repo = parse_origin_owner_repo(repo_root)
            open_prs = fetch_github_prs_graphql(owner_repo[0], owner_repo[1], page_size=args.page_size)
        if args.merged_prs_json:
            merged_prs = json.loads(Path(args.merged_prs_json).read_text())
        else:
            if owner_repo is None:
                owner_repo = parse_origin_owner_repo(repo_root)
            merged_prs = fetch_recent_merged_prs(owner_repo[0], owner_repo[1], limit=args.merged_limit)
        pr_report = classify_open_prs(
            open_prs,
            merged_prs,
            required_check_name=args.required_check,
            require_human_approval=args.require_human_approval,
            expected_base_branch=trunk["trunk_branch"],
        )

    audit = {
        "generated_at_utc": dt.datetime.now(dt.timezone.utc).isoformat(),
        "repo_root": str(repo_root),
        "invariant": inv,
        "dirty_merge_tree": mt,
        "pull_requests": pr_report,
        "branches": branches,
        "worktrees": worktrees,
        "stashes": stashes,
    }

    md = render_markdown_report(audit)
    if args.out_dir:
        out_dir = Path(args.out_dir)
        out_dir.mkdir(parents=True, exist_ok=True)
        (out_dir / "reconciliation-inventory.json").write_text(json.dumps(audit, indent=2) + "\n")
        (out_dir / "reconciliation-inventory.md").write_text(md + "\n")

    if args.format == "json":
        print(json.dumps(audit, indent=2))
    else:
        print(md)
    return 0


def build_reconciliation_plan(audit: dict[str, Any]) -> dict[str, Any]:
    """Generate a dependency-ordered, wave-sequenced reconciliation plan from an audit snapshot."""
    inv = audit["invariant"]
    trunk = inv["trunk"]
    ops = inv["ongoing_ops"]
    mt = audit["dirty_merge_tree"]
    pr_sec = audit.get("pull_requests") or {}
    prs = pr_sec.get("prs") or []
    wts = audit.get("worktrees") or []
    stashes = audit.get("stashes") or []

    waves: list[dict[str, Any]] = []

    # Wave 0: Protect & resolve corrupted local git state
    w0_actions = [
        "Run `protect` to create lossless `refs/backup/reconcile-*` snapshots (HEAD, trunk, dirty working tree, dangling rebase tips)."
    ]
    secondary_ops = [w for w in wts if not w.get("is_primary") and w.get("has_ongoing_or_dangling_op")]
    if ops.get("rebase_merge"):
        rm = ops["rebase_merge"]
        w0_actions.append(
            f"Clear dangling primary `.git/rebase-merge` & `.git/REBASE_HEAD` (stuck on `{rm['head_name']}` 1/{rm['end']}) "
            "ONLY after verifying `refs/backup/.../dangling-rebase-orig-head` exists; NEVER run `git rebase --abort` "
            "while HEAD is on a different branch."
        )
    if secondary_ops:
        paths = ", ".join(w["path"] for w in secondary_ops)
        w0_actions.append(
            f"Inspect and resolve dangling/ongoing Git ops in {len(secondary_ops)} secondary worktree(s): {paths}."
        )
    waves.append(
        {
            "wave": 0,
            "name": "Protect & Recover Local Git State",
            "requires_human_approval": bool(ops.get("rebase_merge") or secondary_ops),
            "actions": w0_actions,
        }
    )

    # Wave 1: Eliminate duplicate & already-integrated PR churn
    already_nums = [p["number"] for p in prs if p["classification"] == "ALREADY_INTEGRATED"]
    dup_nums = [p["number"] for p in prs if p["classification"] == "DUPLICATE"]
    waves.append(
        {
            "wave": 1,
            "name": "Close Superseded & Duplicate Bot PRs",
            "requires_human_approval": True,
            "already_integrated_prs": already_nums,
            "duplicate_prs": dup_nums,
            "actions": [
                f"Review and close {len(already_nums)} ALREADY_INTEGRATED PR(s) with link to merged PR.",
                f"Review {len(dup_nums)} DUPLICATE PR(s) across {pr_sec.get('duplicate_cluster_count', 0)} cluster(s); keep canonical winner only.",
            ],
        }
    )

    # Wave 2: Fix systemic trunk blockers + reconcile dirty working branch
    w2_actions = []
    for alert in pr_sec.get("systemic_ci_alerts") or []:
        w2_actions.append(f"Remediate systemic CI alert: {alert}")
    if mt.get("dirty_file_count", 0) > 0 or mt.get("committed_branch_file_count", 0) > 0:
        w2_actions.append(
            f"Reconcile `{inv['head_branch']}` ({mt.get('dirty_file_count', 0)} dirty paths, "
            f"{mt.get('committed_branch_file_count', 0)} committed paths, "
            f"{len(mt.get('conflicting_files', []))} merge-tree conflicts against `{trunk['remote_trunk_ref']}`) "
            "via a clean PR branch after resolving architectural conflicts."
        )
    waves.append(
        {
            "wave": 2,
            "name": "Resolve Systemic CI Blockers & Dirty Working Tree Conflicts",
            "requires_human_approval": len(mt.get("conflicting_files", [])) > 0,
            "conflicting_files": mt.get("conflicting_files", []),
            "actions": w2_actions or ["No dirty working tree or systemic CI blockers detected."],
        }
    )

    # Wave 3: Eligible green PRs (NEEDS_REBASE / READY_TO_MERGE)
    ready_nums = [p["number"] for p in prs if p["classification"] == "READY_TO_MERGE"]
    rebase_nums = [p["number"] for p in prs if p["classification"] == "NEEDS_REBASE"]
    human_nums = [p["number"] for p in prs if p["classification"] == "REQUIRES_HUMAN_REVIEW"]
    waves.append(
        {
            "wave": 3,
            "name": "Rebase & Merge Eligible PRs (Single Authoritative Owner)",
            "requires_human_approval": False,
            "ready_to_merge_prs": ready_nums,
            "needs_rebase_prs": rebase_nums,
            "requires_human_review_prs": human_nums,
            "actions": [
                f"Coordinate with GitHub Actions auto-merge (do NOT run concurrent branch updates); {len(ready_nums)} READY_TO_MERGE, {len(rebase_nums)} NEEDS_REBASE.",
                f"Escalate {len(human_nums)} REQUIRES_HUMAN_REVIEW PR(s) touching security/rules/workflow/non-trunk paths.",
            ],
        }
    )

    # Wave 4: Post-reconciliation trunk sync & worktree/stash/branch hygiene
    prunable_wts = [w["path"] for w in wts if w["disposition"] == "SAFE_TO_PRUNE_AFTER_CONFIRM"]
    integrated_stashes = [s["ref"] for s in stashes if s.get("integration_status") == "ALREADY_INTEGRATED"]
    waves.append(
        {
            "wave": 4,
            "name": "Synchronise Trunk & Confirm Hygiene",
            "requires_human_approval": True,
            "safe_to_prune_worktrees": prunable_wts,
            "already_integrated_stashes": integrated_stashes,
            "actions": [
                f"Fast-forward local `{trunk['trunk_branch']}` to `{trunk['remote_trunk_ref']}` and reconcile legacy `{trunk['secondary_branch']}` policy.",
                f"Optionally prune {len(prunable_wts)} clean merged worktree(s) and confirm dropping {len(integrated_stashes)} already-integrated stash(es) only after explicit approval.",
                "Verify `verify-invariant` exits 0.",
            ],
        }
    )

    # Wave 5: Production Deployment Gate
    waves.append(
        {
            "wave": 5,
            "name": "Production Deployment Gate (STOP FOR EXPLICIT APPROVAL)",
            "requires_human_approval": True,
            "deployment_blocked": not inv["invariant_passed"],
            "actions": [
                "STOP: Production deployment (`npm run deploy:all` -> Azure API + Firebase Hosting + `npm run smoke`) requires `verify-invariant == PASS` and explicit human release authorization."
            ],
        }
    )

    return {
        "generated_at_utc": dt.datetime.now(dt.timezone.utc).isoformat(),
        "invariant_passed": inv["invariant_passed"],
        "waves": waves,
    }


def cmd_reconcile_plan(args: argparse.Namespace) -> int:
    if args.audit_json:
        audit = json.loads(Path(args.audit_json).read_text())
    else:
        repo_root = resolve_repo_root(args.repo)
        inv = verify_invariant(repo_root)
        trunk_ref = inv["trunk"]["remote_trunk_ref"] or inv["trunk"]["trunk_branch"] or "HEAD"
        audit = {
            "invariant": inv,
            "dirty_merge_tree": dry_run_merge_tree(repo_root, trunk_ref),
            "pull_requests": None,
            "branches": audit_branches(repo_root, trunk_ref),
            "worktrees": audit_worktrees(repo_root, trunk_ref),
            "stashes": audit_stashes(repo_root, trunk_ref),
        }
    plan = build_reconciliation_plan(audit)
    print(json.dumps(plan, indent=2))
    return 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="git_reconcile_automaton.py",
        description="CapeWise Python Git & GitHub Repository Reconciliation Automaton (read-only by default).",
    )
    p.add_argument("--repo", default=None, help="Path to repository root (defaults to cwd).")
    sub = p.add_subparsers(dest="command", required=True)

    sp_prot = sub.add_parser("protect", help="Create lossless non-destructive refs/backup/* snapshots.")
    sp_prot.add_argument("--prefix", default=None, help="Custom backup ref namespace under refs/backup/.")
    sp_prot.set_defaults(func=cmd_protect)

    sp_mt = sub.add_parser("merge-tree-check", help="Dry-run 3-way conflict check of working tree against trunk.")
    sp_mt.add_argument("--target", default=None, help="Target ref (defaults to origin/<trunk>).")
    sp_mt.set_defaults(func=cmd_merge_tree_check)

    sp_inv = sub.add_parser("verify-invariant", help="Verify pre-deployment Git synchronisation invariant.")
    sp_inv.set_defaults(func=cmd_verify_invariant)

    sp_aud = sub.add_parser("audit", help="Run full PR, branch, worktree, stash, and dirty-tree audit.")
    sp_aud.add_argument("--skip-github", action="store_true", help="Audit local git state only.")
    sp_aud.add_argument("--prs-json", default=None, help="Path to cached open PRs GraphQL JSON.")
    sp_aud.add_argument("--merged-prs-json", default=None, help="Path to cached merged PRs JSON.")
    sp_aud.add_argument("--page-size", type=int, default=20, help="GraphQL page size (default 20).")
    sp_aud.add_argument("--merged-limit", type=int, default=120, help="Recent merged PRs count for dedup.")
    sp_aud.add_argument("--required-check", default="CI & Security Checks", help="Required GitHub check context.")
    sp_aud.add_argument("--require-human-approval", action="store_true", help="Require APPROVED reviewDecision.")
    sp_aud.add_argument("--out-dir", default=None, help="Write JSON and Markdown artifacts to this directory.")
    sp_aud.add_argument("--format", choices=("markdown", "json"), default="markdown", help="Stdout format.")
    sp_aud.set_defaults(func=cmd_audit)

    sp_plan = sub.add_parser("reconcile-plan", help="Generate a wave-sequenced reconciliation plan from audit data.")
    sp_plan.add_argument("--audit-json", default=None, help="Path to existing reconciliation-inventory.json.")
    sp_plan.set_defaults(func=cmd_reconcile_plan)

    return p


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
