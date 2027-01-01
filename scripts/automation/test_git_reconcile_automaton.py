#!/usr/bin/env python3
"""
============================================================
FILE: scripts/automation/test_git_reconcile_automaton.py
PURPOSE:
  Comprehensive unit and integration test suite for
  `scripts/automation/git_reconcile_automaton.py`, covering safety guardrails
  (including global-option, short-flag, and refspec bypass resistance), real
  temporary Git repositories (bare remote, trunk resolution, lossless dirty
  snapshots including broken symlinks and file-to-dir replacements, dangling
  rebase-merge and linked-worktree ongoing-op detection, 3-way merge-tree
  conflicts for both dirty and committed changes plus unrelated histories,
  stash untracked/integration auditing, branch duplicate-SHA/unpushed audit,
  and attached-HEAD invariant enforcement), and all 8 open-PR classification
  states including draft-cluster, CHANGES_REQUESTED, wrong-base, re-run
  deduplication, and mergeable=UNKNOWN edge cases.

RESPONSIBILITIES:
  - Verify fail-closed blocking of destructive Git subcommands and bypass
    variants (`-C`, `-c`, `--git-dir`, `-df`, `--delete --force`,
    `worktree remove -f`, `push +ref`/`:ref`/`--delete`, `update-ref -d`).
  - Verify lossless `protect_repository` snapshots without mutating working
    tree, real index, HEAD, or stash stack (including broken symlinks,
    file-replaced-by-directory, deletions, and spaced paths).
  - Verify `inspect_ongoing_ops` and `audit_worktrees` detect dangling
    `.git/rebase-merge` head mismatches and linked-worktree ongoing ops, and
    identify the true primary worktree even when invoked from a linked worktree.
  - Verify `dry_run_merge_tree` handles dirty conflicts, committed-branch
    conflicts, spaced filenames under `-z`, and unrelated histories cleanly.
  - Verify `audit_stashes` captures untracked stash files (`-u`) and classifies
    `ALREADY_INTEGRATED`, `CLEAN_UNINTEGRATED`, and `CONFLICTS_WITH_TRUNK`.
  - Verify `audit_branches` detects duplicate-SHA branches, unpushed commits,
    and excludes symbolic `*/HEAD` from remote branch totals.
  - Verify `classify_open_prs` across all 8 canonical states plus regression
    cases (`CHANGES_REQUESTED`, draft vs open cluster ranking, non-trunk base
    branch, re-run CheckRun deduplication, `mergeable=UNKNOWN`).
  - Verify `verify_invariant` fails on clean detached HEAD and passes only
    when every synchronisation invariant holds.

ARCHITECTURE ROLE:
  Automated Python stdlib `unittest` suite runnable via
  `python3 -B -m unittest -v scripts/automation/test_git_reconcile_automaton.py`.

KEY ELEMENTS:
  - TestSafetyGuardrails
  - TestGitRepoIntegration
  - TestPRClassification
  - TestCLISubcommands

DEPENDENCIES:
  - Python 3 standard library (`json`, `os`, `shutil`, `subprocess`, `sys`,
    `tempfile`, `unittest`, `pathlib`).
  - Local module under test: `scripts/automation/git_reconcile_automaton.py`.
  - System `git` binary (>=2.38).

DATA FLOW:
  Input:
    Ephemeral temporary Git repositories under `/tmp` and synthetic GitHub
    GraphQL PR fixtures.
  Output:
    Standard `unittest` pass/fail assertions; temporary repos cleaned up in
    `tearDown`.

CHANGE NOTES:
  - Added regression coverage for 12 destructive guardrail bypass variants,
    detached-HEAD invariant false positives, broken-symlink snapshot loss,
    committed-branch and unrelated-history merge-tree handling, secondary
    worktree ongoing-op detection, stash untracked+integration checks,
    re-run CheckRun deduplication, `CHANGES_REQUESTED`, draft-vs-open cluster
    ranking, non-trunk baseRefName, and `parse_origin_owner_repo` dot support.

AI AGENT NOTES:
  - Always invoke with `python3 -B` to avoid creating untracked `__pycache__`
    artifacts inside `scripts/automation/`.
  - Never mutate the parent CapeWise repository during tests; all Git repo
    tests must operate strictly inside `tempfile.mkdtemp`.
============================================================
"""

from __future__ import annotations

import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import git_reconcile_automaton as auto


def _git(cwd: Path, *args: str) -> str:
    return subprocess.check_output(
        ["git", *args],
        cwd=str(cwd),
        text=True,
        stderr=subprocess.STDOUT,
    ).strip()


def _make_repo_with_origin(base_dir: Path, trunk: str = "master") -> tuple[Path, Path]:
    origin = base_dir / "origin.git"
    origin.mkdir()
    _git(origin, "init", "--bare", "-b", trunk)

    work = base_dir / "work"
    work.mkdir()
    _git(work, "init", "-b", trunk)
    _git(work, "config", "user.email", "test@capewise.local")
    _git(work, "config", "user.name", "Test Bot")
    _git(work, "remote", "add", "origin", str(origin))

    (work / "README.md").write_text("# CapeWise\n")
    (work / "shared.txt").write_text("line1\nline2\nline3\n")
    (work / "keep.txt").write_text("keep\n")
    _git(work, "add", ".")
    _git(work, "commit", "-m", "chore: initial commit")
    _git(work, "push", "-u", "origin", trunk)
    _git(work, "remote", "set-head", "origin", trunk)
    return work, origin


def _make_pr(
    number: int,
    title: str,
    *,
    draft: bool = False,
    mergeable: str = "MERGEABLE",
    merge_state: str = "BEHIND",
    review_decision: str | None = None,
    unresolved: int = 0,
    files: list[str] | None = None,
    base_ref: str = "master",
    required_concl: str | None = "SUCCESS",
    extra_checks: list[dict] | None = None,
    updated_at: str = "2027-01-01T05:00:00Z",
) -> dict:
    contexts: list[dict] = []
    if required_concl is not None:
        contexts.append(
            {
                "__typename": "CheckRun",
                "name": "CI & Security Checks",
                "status": "COMPLETED" if required_concl != "IN_PROGRESS" else "IN_PROGRESS",
                "conclusion": None if required_concl == "IN_PROGRESS" else required_concl,
            }
        )
    if extra_checks:
        contexts.extend(extra_checks)
    return {
        "number": number,
        "title": title,
        "isDraft": draft,
        "headRefName": f"stitch/pr-{number}",
        "baseRefName": base_ref,
        "headRefOid": f"{number:040x}",
        "mergeable": mergeable,
        "mergeStateStatus": merge_state,
        "reviewDecision": review_decision,
        "updatedAt": updated_at,
        "author": {"login": "google-labs-stitch"},
        "reviewThreads": {"nodes": [{"isResolved": False} for _ in range(unresolved)]},
        "changedFiles": len(files or ["src/a.ts"]),
        "files": {"nodes": [{"path": p} for p in (files or ["src/a.ts"])]},
        "commits": {
            "nodes": [
                {
                    "commit": {
                        "oid": f"{number:040x}",
                        "statusCheckRollup": {
                            "state": "FAILURE" if any(c.get("conclusion") == "FAILURE" for c in contexts) else "SUCCESS",
                            "contexts": {"nodes": contexts},
                        },
                    }
                }
            ]
        },
    }


class TestSafetyGuardrails(unittest.TestCase):
    def test_blocks_all_prohibited_destructive_commands_and_bypass_variants(self) -> None:
        blocked = [
            ["reset", "--hard", "HEAD~1"],
            ["-C", "/tmp", "reset", "--hard"],
            ["-c", "user.name=x", "push", "--force", "origin", "master"],
            ["--git-dir=/tmp/.git", "clean", "-fd"],
            ["--no-pager", "-C", "/tmp", "clean", "-fdx"],
            ["clean", "-fd"],
            ["clean", "-fdx"],
            ["clean", "-df"],
            ["clean", "--force"],
            ["push", "--force", "origin", "master"],
            ["push", "-f", "origin", "feat/x"],
            ["push", "--force-with-lease", "origin", "feat/x"],
            ["push", "--force-with-lease=master:abc", "origin", "master"],
            ["push", "origin", "+HEAD:master"],
            ["push", "origin", ":master"],
            ["push", "--delete", "origin", "master"],
            ["push", "-d", "origin", "feat/x"],
            ["stash", "drop", "stash@{0}"],
            ["stash", "clear"],
            ["branch", "-D", "feat/old"],
            ["branch", "-fD", "feat/old"],
            ["branch", "--delete", "--force", "feat/old"],
            ["branch", "-d", "-f", "feat/old"],
            ["branch", "-df", "feat/old"],
            ["worktree", "remove", "--force", "/tmp/wt"],
            ["worktree", "remove", "-f", "/tmp/wt"],
            ["worktree", "remove", "-ff", "/tmp/wt"],
            ["update-ref", "-d", "refs/heads/master"],
            ["checkout", "-f", "master"],
            ["switch", "--force", "master"],
        ]
        for args in blocked:
            with self.subTest(args=args):
                with self.assertRaises(auto.SafetyViolationError):
                    auto.assert_safe_git_args(args)

    def test_allows_safe_read_and_backup_commands(self) -> None:
        allowed = [
            ["status", "--porcelain"],
            ["-C", "/tmp", "status", "--porcelain"],
            ["update-ref", "refs/backup/test/head", "HEAD"],
            ["merge-tree", "--write-tree", "HEAD", "HEAD"],
            ["branch", "-avv"],
            ["stash", "list"],
            ["stash", "show", "--include-untracked", "--name-only", "stash@{0}"],
            ["update-index", "--force-remove", "--", "deleted.txt"],
        ]
        for args in allowed:
            auto.assert_safe_git_args(args)


class TestGitRepoIntegration(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix="capewise-auto-test-"))
        self.work, self.origin = _make_repo_with_origin(self.tmp, trunk="master")

    def tearDown(self) -> None:
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_verify_invariant_passes_on_clean_synced_repo_and_fails_on_detached_head(self) -> None:
        inv = auto.verify_invariant(self.work)
        self.assertTrue(inv["invariant_passed"], inv)
        self.assertTrue(inv["checks"]["head_attached"])
        self.assertEqual(inv["trunk"]["trunk_branch"], "master")
        self.assertEqual(inv["trunk"]["remote_trunk_ref"], "origin/master")
        self.assertEqual(inv["dirty_path_count"], 0)

        # Clean detached HEAD at exact trunk SHA must FAIL invariant (no working branch)
        head_sha = _git(self.work, "rev-parse", "HEAD")
        _git(self.work, "checkout", "--detach", head_sha)
        inv_detached = auto.verify_invariant(self.work)
        self.assertFalse(inv_detached["invariant_passed"])
        self.assertFalse(inv_detached["checks"]["head_attached"])
        self.assertTrue(inv_detached["checks"]["working_tree_clean"])

    def test_protect_snapshots_tracked_untracked_deleted_spaced_and_broken_symlink_losslessly(self) -> None:
        # Modify tracked file, delete another, add untracked file with space, add broken symlink
        (self.work / "shared.txt").write_text("modified-locally\n")
        (self.work / "keep.txt").unlink()
        (self.work / "new dir").mkdir()
        (self.work / "new dir" / "my fixture.ts").write_text("export const x = 42;\n")
        os.symlink("/nonexistent/capewise/target", self.work / "dangling_link")

        stash_before = _git(self.work, "stash", "list")
        status_before = _git(self.work, "status", "--porcelain=v1", "-uall")
        head_before = _git(self.work, "rev-parse", "HEAD")

        res = auto.protect_repository(self.work, tag_prefix="test-snap")
        self.assertEqual(res["dirty_path_count"], 4)
        snap_sha = res["dirty_snapshot_commit"]
        self.assertIsNotNone(snap_sha)

        # Verify working tree, stash stack, and HEAD were NOT mutated at all
        self.assertEqual(_git(self.work, "stash", "list"), stash_before)
        self.assertEqual(_git(self.work, "status", "--porcelain=v1", "-uall"), status_before)
        self.assertEqual(_git(self.work, "rev-parse", "HEAD"), head_before)

        # Verify backup ref resolves to snapshot containing modified, untracked, and broken symlink, omitting deleted
        self.assertEqual(_git(self.work, "rev-parse", "refs/backup/test-snap/dirty-worktree"), snap_sha)
        snap_files = set(_git(self.work, "ls-tree", "-r", "--name-only", snap_sha).splitlines())
        self.assertIn("shared.txt", snap_files)
        self.assertIn("new dir/my fixture.ts", snap_files)
        self.assertIn("dangling_link", snap_files)
        self.assertNotIn("keep.txt", snap_files)
        self.assertEqual(_git(self.work, "show", f"{snap_sha}:new dir/my fixture.ts"), "export const x = 42;")
        self.assertEqual(_git(self.work, "show", f"{snap_sha}:dangling_link"), "/nonexistent/capewise/target")

        # Repeating protect with the same prefix must fail closed instead of overwriting existing backups
        with self.assertRaises(RuntimeError):
            auto.protect_repository(self.work, tag_prefix="test-snap")

    def test_protect_preserves_distinct_staged_index_separately_from_working_tree(self) -> None:
        (self.work / "keep.txt").write_text("STAGED UNIQUE\n")
        _git(self.work, "add", "keep.txt")
        (self.work / "keep.txt").write_text("WORKTREE CONTENT\n")

        res = auto.protect_repository(self.work, tag_prefix="test-staged")
        self.assertIsNotNone(res["staged_snapshot_commit"])
        self.assertIsNotNone(res["dirty_snapshot_commit"])
        self.assertEqual(
            _git(self.work, "show", "refs/backup/test-staged/staged-index:keep.txt"),
            "STAGED UNIQUE",
        )
        self.assertEqual(
            _git(self.work, "show", "refs/backup/test-staged/dirty-worktree:keep.txt"),
            "WORKTREE CONTENT",
        )

    def test_snapshot_handles_tracked_file_replaced_by_directory(self) -> None:
        (self.work / "keep.txt").unlink()
        (self.work / "keep.txt").mkdir()
        (self.work / "keep.txt" / "nested.txt").write_text("inside\n")

        tree_sha, _ = auto.snapshot_working_tree_to_tree(self.work)
        snap_files = set(_git(self.work, "ls-tree", "-r", "--name-only", tree_sha).splitlines())
        self.assertIn("keep.txt/nested.txt", snap_files)
        self.assertNotIn("keep.txt", snap_files)

    def test_detects_dangling_rebase_merge_head_mismatch_and_blocks_invariant(self) -> None:
        _git(self.work, "checkout", "-b", "fix/active-work")
        git_dir = auto.resolve_git_dir(self.work)
        rm = git_dir / "rebase-merge"
        rm.mkdir()
        head_sha = _git(self.work, "rev-parse", "HEAD")
        (rm / "head-name").write_text("refs/heads/pr-1768\n")
        (rm / "orig-head").write_text(head_sha + "\n")
        (rm / "onto").write_text(head_sha + "\n")
        (rm / "stopped-sha").write_text(head_sha + "\n")
        (rm / "msgnum").write_text("1\n")
        (rm / "end").write_text("68\n")
        (rm / "git-rebase-todo").write_text("pick 1234567 # one\npick 2345678 # two\n")

        ops = auto.inspect_ongoing_ops(self.work)
        self.assertTrue(ops["has_ongoing_or_dangling_op"])
        self.assertTrue(ops["rebase_merge"]["dangling_head_mismatch"])
        self.assertEqual(ops["rebase_merge"]["remaining_todo_commands"], 2)

        inv = auto.verify_invariant(self.work)
        self.assertFalse(inv["invariant_passed"])
        self.assertFalse(inv["checks"]["no_ongoing_or_dangling_git_ops"])

    def test_dry_run_merge_tree_identifies_dirty_committed_spaced_and_unrelated_history_cases(self) -> None:
        # Advance origin/master with edits to shared.txt and spaced file
        (self.work / "with space.txt").write_text("base\n")
        _git(self.work, "add", "with space.txt")
        _git(self.work, "commit", "-m", "chore: add spaced file")
        _git(self.work, "push", "origin", "master")
        base_sha = _git(self.work, "rev-parse", "HEAD")

        (self.work / "shared.txt").write_text("line1\nREMOTE_CHANGE\nline3\n")
        (self.work / "with space.txt").write_text("REMOTE_SPACED\n")
        _git(self.work, "add", "shared.txt", "with space.txt")
        _git(self.work, "commit", "-m", "feat: remote change")
        _git(self.work, "push", "origin", "master")

        # Feature branch with a COMMITTED conflict on shared.txt + DIRTY conflict on with space.txt + disjoint file
        _git(self.work, "checkout", "-b", "fix/local", base_sha)
        (self.work / "shared.txt").write_text("line1\nLOCAL_COMMITTED_CONFLICT\nline3\n")
        _git(self.work, "add", "shared.txt")
        _git(self.work, "commit", "-m", "fix: committed branch edit")
        (self.work / "with space.txt").write_text("LOCAL_DIRTY_SPACED\n")
        (self.work / "local_only.ts").write_text("export const ok = true;\n")

        mt = auto.dry_run_merge_tree(self.work, "origin/master")
        self.assertIsNone(mt["error"])
        self.assertFalse(mt["clean_auto_merge"])
        self.assertEqual(mt["conflicting_files"], ["shared.txt", "with space.txt"])
        self.assertEqual(mt["overlapping_files"], ["shared.txt", "with space.txt"])
        self.assertEqual(mt["disjoint_files"], ["local_only.ts"])
        self.assertEqual(mt["committed_branch_file_count"], 1)
        self.assertEqual(mt["dirty_file_count"], 2)

        # Working tree must remain completely untouched
        self.assertEqual((self.work / "with space.txt").read_text(), "LOCAL_DIRTY_SPACED\n")

        # Unrelated orphan history must return a structured error instead of silent rc=128
        _git(self.work, "checkout", "--orphan", "orphan/test")
        _git(self.work, "rm", "-rf", ".")
        (self.work / "orphan.txt").write_text("orphan\n")
        _git(self.work, "add", "orphan.txt")
        _git(self.work, "commit", "-m", "chore: orphan root")
        mt_orph = auto.dry_run_merge_tree(self.work, "origin/master")
        self.assertIsNotNone(mt_orph["error"])
        self.assertIn("merge-base", mt_orph["error"])
        self.assertFalse(mt_orph["clean_auto_merge"])

    def test_audit_worktrees_detects_linked_ongoing_op_and_true_primary_from_linked_cwd(self) -> None:
        wt_dir = self.tmp / "linked-wt"
        _git(self.work, "worktree", "add", "-b", "feat/wt-test", str(wt_dir), "HEAD")
        # Inject a dangling REBASE_HEAD in the linked worktree (clean status!)
        wt_git_dir = auto.resolve_git_dir(wt_dir)
        head_sha = _git(wt_dir, "rev-parse", "HEAD")
        (wt_git_dir / "REBASE_HEAD").write_text(head_sha + "\n")

        # Invoke audit_worktrees FROM the linked worktree path
        wts = auto.audit_worktrees(wt_dir, "origin/master")
        self.assertEqual(len(wts), 2)
        by_path = {os.path.realpath(w["path"]): w for w in wts}
        main_rec = by_path[os.path.realpath(str(self.work))]
        linked_rec = by_path[os.path.realpath(str(wt_dir))]

        self.assertTrue(main_rec["is_primary"])
        self.assertEqual(main_rec["disposition"], "PRIMARY_WORKTREE")
        self.assertFalse(linked_rec["is_primary"])
        self.assertTrue(linked_rec["has_ongoing_or_dangling_op"])
        self.assertEqual(linked_rec["disposition"], "KEEP_ONGOING_GIT_OP")

    def test_audit_stashes_includes_untracked_files_and_detects_integration_status(self) -> None:
        # Stash 1 (will end up stash@{2}): change already integrated into master
        (self.work / "keep.txt").write_text("integrated-content\n")
        _git(self.work, "stash", "push", "-m", "already-integrated-change")
        # Apply same change to master and push
        (self.work / "keep.txt").write_text("integrated-content\n")
        _git(self.work, "add", "keep.txt")
        _git(self.work, "commit", "-m", "feat: integrate keep change")
        _git(self.work, "push", "origin", "master")

        # Stash 2 (will end up stash@{1}): clean unintegrated with untracked file (-u)
        (self.work / "untracked_note.txt").write_text("secret wip\n")
        _git(self.work, "stash", "push", "-u", "-m", "has-untracked-file")

        # Stash 3 (stash@{0}): conflicts with trunk
        base_prev = _git(self.work, "rev-parse", "HEAD~1")
        _git(self.work, "checkout", "-b", "feat/old-base", base_prev)
        (self.work / "keep.txt").write_text("conflicting-stash-content\n")
        _git(self.work, "stash", "push", "-m", "conflicts-with-trunk")
        _git(self.work, "checkout", "master")

        stashes = auto.audit_stashes(self.work, "origin/master")
        self.assertEqual(len(stashes), 3)
        by_msg = {s["message"].split(": ", 1)[-1]: s for s in stashes}

        self.assertEqual(by_msg["already-integrated-change"]["integration_status"], "ALREADY_INTEGRATED")
        self.assertEqual(by_msg["already-integrated-change"]["disposition"], "ALREADY_INTEGRATED_CONFIRM_BEFORE_DROP")

        self.assertEqual(by_msg["has-untracked-file"]["integration_status"], "CLEAN_UNINTEGRATED")
        self.assertEqual(by_msg["has-untracked-file"]["untracked_file_count"], 1)
        self.assertEqual(by_msg["has-untracked-file"]["file_count"], 1)
        self.assertIn("untracked_note.txt", by_msg["has-untracked-file"]["files_sample"])

        self.assertEqual(by_msg["conflicts-with-trunk"]["integration_status"], "CONFLICTS_WITH_TRUNK")

    def test_audit_branches_detects_duplicates_unpushed_and_excludes_remote_head(self) -> None:
        # Create two local branches at same SHA + one branch with unpushed commit tracking origin/master
        _git(self.work, "branch", "feat/dup-a", "HEAD")
        _git(self.work, "branch", "feat/dup-b", "HEAD")
        _git(self.work, "checkout", "-b", "feat/unpushed", "--track", "origin/master")
        (self.work / "unpushed.txt").write_text("local only\n")
        _git(self.work, "add", "unpushed.txt")
        _git(self.work, "commit", "-m", "feat: unpushed commit")
        _git(self.work, "checkout", "master")

        br = auto.audit_branches(self.work, "origin/master")
        # Remote tracking ref count must exclude symbolic origin/HEAD (only origin/master exists)
        self.assertEqual(br["total_remote_tracking_refs"], 1)
        self.assertEqual(br["unpushed_local_count"], 1)
        self.assertEqual(br["unpushed_local_recent"][0]["branch"], "feat/unpushed")
        self.assertGreaterEqual(br["duplicate_sha_group_count"], 1)
        dup_sets = [set(g["branches"]) for g in br["duplicate_sha_groups"]]
        self.assertTrue(any({"feat/dup-a", "feat/dup-b"}.issubset(s) for s in dup_sets))

    def test_parse_origin_owner_repo_supports_dotted_repo_names(self) -> None:
        _git(self.work, "remote", "set-url", "origin", "https://github.com/acme-org/capewise.web.git")
        self.assertEqual(auto.parse_origin_owner_repo(self.work), ("acme-org", "capewise.web"))
        _git(self.work, "remote", "set-url", "origin", "git@github.com:acme-org/capewise.v2/")
        self.assertEqual(auto.parse_origin_owner_repo(self.work), ("acme-org", "capewise.v2"))


class TestPRClassification(unittest.TestCase):
    def test_all_eight_classifications_and_systemic_gitguardian_separation(self) -> None:
        gg_fail = {"__typename": "CheckRun", "name": "GitGuardian Security Checks", "status": "COMPLETED", "conclusion": "FAILURE"}
        lint_fail = {"__typename": "CheckRun", "name": "Lint, Typecheck & Build", "status": "COMPLETED", "conclusion": "FAILURE"}

        open_prs = [
            _make_pr(101, "feat(map): add clean scale bar toggle", merge_state="CLEAN", files=["src/components/map/ScaleBar.tsx"], extra_checks=[gg_fail]),
            _make_pr(102, "fix(search): debounce erf input queries", merge_state="BEHIND", files=["src/components/search/ErfInput.tsx"], extra_checks=[gg_fail]),
            _make_pr(103, "feat(cad): add elevation contour annotations", mergeable="CONFLICTING", merge_state="DIRTY", files=["src/services/cad/contours.ts"], extra_checks=[gg_fail]),
            _make_pr(104, "feat(solar): experimental shade mesh", draft=True, merge_state="CLEAN", files=["src/services/solar/shade.ts"], extra_checks=[gg_fail]),
            _make_pr(105, "feat(planning): build outdoor advertising and DOOH siting workbench", merge_state="BEHIND", files=["src/pages/planning/DoohPage.tsx"], extra_checks=[gg_fail]),
            _make_pr(106, "feat(planning): build ECD and primary clinic siting workbench", merge_state="BEHIND", required_concl="SKIPPED", files=["src/services/ecd.ts", "src/pages/EcdPage.tsx"], extra_checks=[gg_fail, lint_fail]),
            _make_pr(107, "feat(planning): add ECD and primary clinic siting workbench", merge_state="BEHIND", required_concl="SUCCESS", files=["src/services/ecd.ts", "src/pages/EcdPage.tsx"], extra_checks=[gg_fail]),
            _make_pr(108, "fix(valuation): tighten comparable radius sorting", merge_state="CLEAN", unresolved=2, files=["src/services/comp.ts"], extra_checks=[gg_fail]),
            _make_pr(109, "fix(authz): harden tenant watchlist query rules", merge_state="CLEAN", files=["firestore.rules"], extra_checks=[gg_fail]),
        ]
        merged_prs = [
            {"number": 2133, "title": "feat(planning): build outdoor advertising and DOOH siting workbench"},
        ]

        report = auto.classify_open_prs(open_prs, merged_prs, expected_base_branch="master")
        by_num = {p["number"]: p for p in report["prs"]}

        self.assertEqual(by_num[101]["classification"], "READY_TO_MERGE")
        self.assertEqual(by_num[102]["classification"], "NEEDS_REBASE")
        self.assertEqual(by_num[103]["classification"], "HAS_CONFLICTS")
        self.assertEqual(by_num[104]["classification"], "DRAFT")
        self.assertEqual(by_num[105]["classification"], "ALREADY_INTEGRATED")
        self.assertEqual(by_num[105]["matchedMerged"]["number"], 2133)
        self.assertEqual(by_num[107]["classification"], "NEEDS_REBASE")
        self.assertEqual(by_num[106]["classification"], "DUPLICATE")
        self.assertEqual(by_num[106]["duplicateOf"], 107)
        self.assertEqual(by_num[108]["classification"], "BLOCKED")
        self.assertEqual(by_num[109]["classification"], "REQUIRES_HUMAN_REVIEW")
        self.assertIn("firestore.rules", by_num[109]["highRiskFiles"])
        self.assertTrue(any("GitGuardian" in a for a in report["systemic_ci_alerts"]))

    def test_changes_requested_draft_cluster_wrong_base_rerun_and_unknown_mergeable(self) -> None:
        open_prs = [
            # CHANGES_REQUESTED with 0 unresolved inline threads MUST be BLOCKED even by default
            _make_pr(501, "feat(x): top level changes requested", merge_state="CLEAN", review_decision="CHANGES_REQUESTED", unresolved=0, files=["src/a.ts"]),
            # Newer DRAFT PR must NEVER sideline an open non-draft PR as DUPLICATE
            _make_pr(502, "feat(x): build duplicate widget panel", draft=False, merge_state="CLEAN", updated_at="2027-01-01T01:00:00Z", files=["src/widget.ts"]),
            _make_pr(503, "feat(x): build duplicate widget panel", draft=True, merge_state="CLEAN", updated_at="2027-01-01T06:00:00Z", files=["src/widget.ts"]),
            # Non-trunk baseRefName must be flagged REQUIRES_HUMAN_REVIEW
            _make_pr(504, "fix(x): target non trunk release branch", merge_state="CLEAN", base_ref="legacy-release", files=["src/rel.ts"]),
            # Re-run CheckRuns (earlier FAILURE, later SUCCESS) must use latest run -> READY_TO_MERGE
            _make_pr(
                505,
                "fix(x): rerun passed cleanly",
                merge_state="CLEAN",
                required_concl=None,
                files=["src/rerun.ts"],
                extra_checks=[
                    {"__typename": "CheckRun", "name": "CI & Security Checks", "status": "COMPLETED", "conclusion": "FAILURE", "completedAt": "2027-01-01T01:00:00Z"},
                    {"__typename": "CheckRun", "name": "CI & Security Checks", "status": "COMPLETED", "conclusion": "SUCCESS", "completedAt": "2027-01-01T02:00:00Z"},
                    {"__typename": "CheckRun", "name": "Lint, Typecheck & Build", "status": "COMPLETED", "conclusion": "FAILURE", "completedAt": "2027-01-01T01:00:00Z"},
                    {"__typename": "CheckRun", "name": "Lint, Typecheck & Build", "status": "COMPLETED", "conclusion": "SUCCESS", "completedAt": "2027-01-01T02:00:00Z"},
                ],
            ),
            # mergeable=UNKNOWN + BEHIND must NOT be declared conflict-free NEEDS_REBASE
            _make_pr(506, "fix(x): unknown mergeable pending recompute", mergeable="UNKNOWN", merge_state="BEHIND", files=["src/unk.ts"]),
        ]
        report = auto.classify_open_prs(open_prs, [], expected_base_branch="master")
        by_num = {p["number"]: p for p in report["prs"]}

        self.assertEqual(by_num[501]["classification"], "BLOCKED")
        self.assertEqual(by_num[502]["classification"], "READY_TO_MERGE")
        self.assertIsNone(by_num[502]["duplicateOf"])
        self.assertEqual(by_num[503]["classification"], "DRAFT")
        self.assertEqual(by_num[504]["classification"], "REQUIRES_HUMAN_REVIEW")
        self.assertEqual(by_num[505]["classification"], "READY_TO_MERGE")
        self.assertEqual(by_num[505]["nonGitGuardianFailures"], [])
        self.assertEqual(by_num[506]["classification"], "BLOCKED")

    def test_empty_pr_list_handled_cleanly(self) -> None:
        report = auto.classify_open_prs([], [])
        self.assertEqual(report["total_open_prs"], 0)
        self.assertEqual(report["classification_counts"], {})
        self.assertEqual(report["duplicate_clusters"], [])
        self.assertEqual(report["systemic_ci_alerts"], [])

    def test_hub_files_do_not_cause_false_positive_duplicate_clustering(self) -> None:
        open_prs = [
            _make_pr(201, "feat(solar): add rooftop shade profile endpoint", merge_state="CLEAN", files=["server.ts", "package.json", "src/components/map/drawer/RightDetailDrawer.tsx", "src/services/solar/shade.ts"]),
            _make_pr(202, "fix(heritage): add HPOZ buffer validation route", merge_state="CLEAN", files=["server.ts", "package.json", "src/components/map/drawer/RightDetailDrawer.tsx", "src/services/heritage/hpoz.ts"]),
            _make_pr(203, "fix(pdf): decouple Tier 2 Page 2 rendering", merge_state="CLEAN", files=["src/services/dossier.ts", "src/services/pdf.ts"]),
            _make_pr(204, "fix(cad): unify Lo19 EPSG:2048 projection", merge_state="CLEAN", files=["src/services/dossier.ts", "src/services/pdf.ts"]),
        ]
        report = auto.classify_open_prs(open_prs, [])
        by_num = {p["number"]: p for p in report["prs"]}
        self.assertEqual(report["duplicate_cluster_count"], 0)
        for n in (201, 202, 203, 204):
            self.assertEqual(by_num[n]["classification"], "READY_TO_MERGE")

    def test_domain_file_overlap_detects_competing_duplicate_implementations(self) -> None:
        open_prs = [
            _make_pr(301, "feat(eo): wire in-process Sentinel-2 COG sampler", merge_state="BEHIND", required_concl="SKIPPED", files=["src/services/eo/cogSampler.ts", "src/components/eo/NdviCard.tsx"]),
            _make_pr(302, "feat(eo): wire COG reflectance sampler across EO endpoints", merge_state="BEHIND", required_concl="SUCCESS", files=["src/services/eo/cogSampler.ts", "src/components/eo/NdviCard.tsx", "src/components/eo/LstCard.tsx"]),
        ]
        report = auto.classify_open_prs(open_prs, [])
        by_num = {p["number"]: p for p in report["prs"]}
        self.assertEqual(report["duplicate_cluster_count"], 1)
        self.assertEqual(by_num[302]["classification"], "NEEDS_REBASE")
        self.assertEqual(by_num[301]["classification"], "DUPLICATE")
        self.assertEqual(by_num[301]["duplicateOf"], 302)

    def test_require_human_approval_gate_enforces_review_decision(self) -> None:
        open_prs = [
            _make_pr(401, "fix(map): adjust zoom clamp precision", merge_state="CLEAN", review_decision=None, files=["src/components/map/zoom.ts"]),
            _make_pr(402, "fix(map): tighten legend padding", merge_state="CLEAN", review_decision="APPROVED", files=["src/components/map/legend.ts"]),
        ]
        report = auto.classify_open_prs(open_prs, [], require_human_approval=True)
        by_num = {p["number"]: p for p in report["prs"]}
        self.assertEqual(by_num[401]["classification"], "REQUIRES_HUMAN_REVIEW")
        self.assertEqual(by_num[402]["classification"], "READY_TO_MERGE")

    def test_graphql_error_payload_raises_explicit_runtime_error(self) -> None:
        err_json = json.dumps({"errors": [{"message": "API rate limit exceeded"}]})
        with mock.patch("subprocess.check_output", return_value=err_json):
            with self.assertRaises(RuntimeError) as ctx:
                auto._run_gh_graphql("query { viewer { login } }", {})
        self.assertIn("rate limit", str(ctx.exception))


class TestCLISubcommands(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix="capewise-cli-test-"))
        self.work, self.origin = _make_repo_with_origin(self.tmp, trunk="master")

    def tearDown(self) -> None:
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_cli_verify_invariant_exit_codes_for_clean_detached_and_dirty(self) -> None:
        buf = io.StringIO()
        with redirect_stdout(buf):
            rc_clean = auto.main(["--repo", str(self.work), "verify-invariant"])
        self.assertEqual(rc_clean, 0)

        # Clean detached HEAD at exact same commit MUST exit 2
        head_sha = _git(self.work, "rev-parse", "HEAD")
        _git(self.work, "checkout", "--detach", head_sha)
        buf2 = io.StringIO()
        with redirect_stdout(buf2):
            rc_detached = auto.main(["--repo", str(self.work), "verify-invariant"])
        self.assertEqual(rc_detached, 2)
        self.assertFalse(json.loads(buf2.getvalue())["checks"]["head_attached"])

        # Dirty working tree on master MUST exit 2
        _git(self.work, "checkout", "master")
        (self.work / "dirty.txt").write_text("uncommitted\n")
        buf3 = io.StringIO()
        with redirect_stdout(buf3):
            rc_dirty = auto.main(["--repo", str(self.work), "verify-invariant"])
        self.assertEqual(rc_dirty, 2)

    def test_cli_reconcile_plan_emits_six_ordered_waves_and_sequential_md_headings(self) -> None:
        out_dir = self.tmp / "out"
        buf = io.StringIO()
        with redirect_stdout(buf):
            rc_audit = auto.main(["--repo", str(self.work), "audit", "--skip-github", "--out-dir", str(out_dir)])
        self.assertEqual(rc_audit, 0)
        md_text = (out_dir / "reconciliation-inventory.md").read_text()
        # With --skip-github, section numbers must be sequential 1..5 with no skipped heading
        self.assertIn("## 1. Ongoing / Dangling Git Operations", md_text)
        self.assertIn("## 2. Working Tree & Branch vs Canonical Trunk", md_text)
        self.assertIn("## 3. Local & Remote Branches", md_text)
        self.assertIn("## 4. Worktrees", md_text)
        self.assertIn("## 5. Stashes", md_text)

        audit_json = out_dir / "reconciliation-inventory.json"
        self.assertTrue(audit_json.is_file())
        plan = auto.build_reconciliation_plan(json.loads(audit_json.read_text()))
        self.assertEqual([w["wave"] for w in plan["waves"]], [0, 1, 2, 3, 4, 5])
        self.assertTrue(plan["waves"][5]["requires_human_approval"])


if __name__ == "__main__":
    unittest.main()
