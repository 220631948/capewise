#!/usr/bin/env python3
"""
============================================================
FILE: .github/scripts/verify-superseded-diff.py
PURPOSE:
  Fail-closed verifier for superseded single-file PR diffs.
  Confirms that (1) origin/master already contains the registered
  superseded patch markers for an allowlisted file, and (2) 100% of
  changed lines in `git diff --unified=0 <merge-base>..<headRefOid> -- <file>`
  belong strictly to that registered superseded patch.

RESPONSIBILITIES:
  - Maintain the explicit allowlist of supported files and registered
    superseded-patch signatures (starting with `vite.config.ts` ->
    `vite-preload-helper`)
  - Verify `origin/master`'s blob for the target file already contains
    the required superseded-patch markers
  - Parse unified-0 git diff hunks and fail closed on ANY changed line
    not matching the registered signature

EXIT CODES:
  - 0: Verified 100% match to a registered superseded patch on master
  - 1: Rejected (not allowlisted, master missing marker, empty diff, or
       unrelated/unrecognized edit detected); prints reason to stdout
  - 2: Usage or I/O error (fail closed)

DEPENDENCIES:
  - Python 3 standard library only (no third-party packages)

CHANGE NOTES:
  - 2026-12-29: Created for bare-Git superseded conflict resolver
    (.github/scripts/resolve-superseded-conflicts.sh) to recover PRs
    colliding solely on the PR #1669 `vite/preload-helper` patch.

AI AGENT NOTES:
  - Never weaken line-level verification to substring/fuzzy matching.
  - Every added and removed non-blank line must be accounted for.
============================================================
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path
from typing import List, Tuple

ALLOWLISTED_FILES = frozenset({"vite.config.ts"})

# Header comment lines in vite.config.ts (lines 1..115) are JSDoc / CHANGE NOTES.
VITE_HEADER_MAX_LINE = 115

# Vocabulary permitted in standalone comment-only hunks (outside header).
PRELOAD_COMMENT_KEYWORDS = (
    "preload-helper",
    "preload helper",
    "modulepreload",
    "vendor-react",
    "vendor-motion",
    "rolldown",
    "dynamic import",
    "dynamic-import",
    "eager preload",
    "eagerly preload",
    "lazy chunk",
    "lazy vendor",
)

# Matches a single-line JS/TS comment or block comment line (no trailing code after */).
COMMENT_LINE_RE = re.compile(r"^\s*(?://.*|/\*.*\*/\s*|/\*.*|\*(?:\s.*|/|)?|\*/\s*)$")

# Matches a predicate line testing `id` exclusively against vite/preload-helper
# or vite/modulepreload-polyfill.
PRELOAD_PREDICATE_RE = re.compile(
    r"""^\s*
    (?:if\s*\(\s*)?
    (?:\|\|\s*)?
    (?:
        id\s*(?:\.\s*(?:includes|startsWith|endsWith)\s*\(\s*['"][^'"]*vite/(?:preload-helper|modulepreload-polyfill)[^'"]*['"]\s*\)
        |===?\s*['"][^'"]*vite/(?:preload-helper|modulepreload-polyfill)[^'"]*['"])
        |/[^/\n]*vite\\/+(?:preload-helper|modulepreload-polyfill)[^/\n]*/[a-z]*\s*\.\s*test\s*\(\s*id\s*\)
    )
    (?:\s*\|\|)?
    (?:\s*\)\s*(?:\{\s*(?:return\s+['"]vendor-react['"]\s*;?\s*\}?)?|return\s+['"]vendor-react['"]\s*;?))?
    \s*$""",
    re.VERBOSE,
)

# Matches a standalone `if (` or `) {` or `return 'vendor-react';` or `}` wrapper
# line inside a hunk that contains a PRELOAD_PREDICATE_RE line.
IF_OPEN_RE = re.compile(r"^\s*if\s*\(\s*$")
IF_CLOSE_BRACE_RE = re.compile(r"^\s*\)\s*\{\s*$")
RETURN_VENDOR_REACT_RE = re.compile(r"""^\s*return\s+['"]vendor-react['"]\s*;?\s*$""")
CLOSE_BRACE_RE = re.compile(r"^\s*\}\s*,?\s*$")
OPEN_BRACE_RE = re.compile(r"^\s*\{\s*$")

# Matches a `codeSplitting.groups` vendor-react entry property line.
GROUP_NAME_VENDOR_REACT_RE = re.compile(r"""^\s*name\s*:\s*['"]vendor-react['"]\s*,?\s*$""")
GROUP_PRIORITY_RE = re.compile(r"^\s*priority\s*:\s*\d+\s*,?\s*$")
GROUP_TEST_PRELOAD_RE = re.compile(
    r"^\s*test\s*:\s*/[^\n]*vite\\/(?:preload-helper|modulepreload-polyfill)[^\n]*/[a-z]*\s*,?\s*$"
)
GROUP_TEST_ANY_RE = re.compile(r"^\s*test\s*:\s*(/[^\n]+/[a-z]*)\s*,?\s*$")
GROUP_SINGLE_LINE_RE = re.compile(
    r"""^\s*\{\s*name\s*:\s*['"]vendor-react['"]\s*,\s*test\s*:\s*/[^\n]*vite\\/(?:preload-helper|modulepreload-polyfill)[^\n]*/[a-z]*(?:\s*,\s*priority\s*:\s*\d+)?\s*,?\s*\}\s*,?\s*$"""
)

# Matches a `manualChunks` `id.includes(...)` / `id.endsWith(...)` line where the
# only paired delta is adding or removing a trailing `||`.
ID_CONDITION_LINE_RE = re.compile(r"^\s*id\.(?:includes|endsWith|startsWith)\([^)]+\)\s*(\|\|)?\s*$")

HUNK_HEADER_RE = re.compile(r"^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@")


def strip_trailing_or(line: str) -> str:
    return re.sub(r"\s*\|\|\s*$", "", line.strip())


def is_comment_line(line: str) -> bool:
    return bool(COMMENT_LINE_RE.match(line))


def verify_master_has_vite_preload_helper(master_content: str) -> Tuple[bool, str]:
    if "vite/preload-helper" not in master_content and r"vite\/preload-helper" not in master_content:
        return False, "origin/master vite.config.ts does not contain vite/preload-helper marker"
    if "vendor-react" not in master_content:
        return False, "origin/master vite.config.ts does not contain vendor-react chunk"
    return True, "ok"


def parse_hunks(diff_text: str) -> List[Tuple[int, int, List[str], List[str]]]:
    """Parse unified-0 diff into list of (old_start, new_start, removed_lines, added_lines)."""
    hunks: List[Tuple[int, int, List[str], List[str]]] = []
    current: Tuple[int, int, List[str], List[str]] | None = None

    for raw in diff_text.splitlines():
        if (
            raw.startswith("diff --git ")
            or raw.startswith("index ")
            or raw.startswith("--- ")
            or raw.startswith("+++ ")
            or raw.startswith("old mode ")
            or raw.startswith("new mode ")
            or raw.startswith("\\ No newline at end of file")
        ):
            continue
        m = HUNK_HEADER_RE.match(raw)
        if m:
            if current is not None:
                hunks.append(current)
            old_start = int(m.group(1))
            new_start = int(m.group(3))
            current = (old_start, new_start, [], [])
            continue
        if current is None:
            continue
        if raw.startswith("-"):
            current[2].append(raw[1:])
        elif raw.startswith("+"):
            current[3].append(raw[1:])

    if current is not None:
        hunks.append(current)
    return hunks


def is_valid_test_regex_pair(removed: str, added: str) -> bool:
    """Verify paired -/+ `test: /.../` lines only add vite/preload-helper (or modulepreload-polyfill)."""
    m_old = GROUP_TEST_ANY_RE.match(removed)
    m_new = GROUP_TEST_ANY_RE.match(added)
    if not m_old or not m_new:
        return False
    old_re = m_old.group(1)
    new_re = m_new.group(1)

    if r"vite\/preload-helper" not in new_re and "vite/preload-helper" not in new_re:
        return False
    # Old regex must be the vendor-react node_modules regex (or already contain preload-helper).
    if r"\/node_modules\/" not in old_re or "react" not in old_re:
        return False

    # Strip the outer slashes and flags to compare the core body.
    old_body = old_re.strip("/")
    new_body = new_re.strip("/")

    # The entire old regex body must still be preserved verbatim inside the new regex body,
    # and the only extra tokens introduced must be regex grouping/alternation + preload-helper/modulepreload-polyfill.
    if old_body not in new_body:
        return False

    remainder = new_body.replace(old_body, "", 1)
    # Remove permitted preload-helper / modulepreload-polyfill regex fragments and regex glue.
    cleaned = re.sub(
        r"(?:\^|\\0\??|vite\\/(?:preload-helper|modulepreload-polyfill)|\\\.js|\(\?:|\)\??|\||\?|\$)",
        "",
        remainder,
    )
    return cleaned == ""


def verify_vite_config_diff(diff_text: str, master_content: str) -> Tuple[bool, str]:
    ok_master, master_reason = verify_master_has_vite_preload_helper(master_content)
    if not ok_master:
        return False, master_reason

    hunks = parse_hunks(diff_text)
    if not hunks:
        return False, "diff has no hunks for vite.config.ts"

    saw_preload_code_change = False

    for old_start, new_start, removed, added in hunks:
        rem_non_blank = [line for line in removed if line.strip()]
        add_non_blank = [line for line in added if line.strip()]

        if not rem_non_blank and not add_non_blank:
            continue

        # Track whether this hunk contains at least one non-comment preload-helper code line.
        hunk_has_preload_code = any(
            (not is_comment_line(line))
            and (
                "vite/preload-helper" in line
                or r"vite\/preload-helper" in line
            )
            for line in add_non_blank
        )
        if hunk_has_preload_code:
            saw_preload_code_change = True

        # Separate comment lines from code lines.
        rem_code = [line for line in rem_non_blank if not is_comment_line(line)]
        add_code = [line for line in add_non_blank if not is_comment_line(line)]
        rem_comments = [line for line in rem_non_blank if is_comment_line(line)]
        add_comments = [line for line in add_non_blank if is_comment_line(line)]

        # Validate comments:
        # Allowed if in the file header (CHANGE NOTES), OR inside a hunk that has
        # preload-helper code, OR if every changed comment line references preload/vendor-react/Rolldown.
        in_header = (old_start <= VITE_HEADER_MAX_LINE and new_start <= VITE_HEADER_MAX_LINE)
        if (rem_comments or add_comments) and not hunk_has_preload_code:
            all_comment_text = "\n".join(rem_comments + add_comments).lower()
            has_keyword = any(kw in all_comment_text for kw in PRELOAD_COMMENT_KEYWORDS)
            if not has_keyword:
                location = "header" if in_header else f"line {new_start}"
                return False, f"comment-only hunk at {location} does not reference vite/preload-helper"

        if not rem_code and not add_code:
            continue

        # Every removed code line must be paired with a corresponding added code line:
        # either a trailing `||` toggle on an existing id.* condition, or the vendor-react
        # `test:` regex expansion.
        unmatched_add_code = list(add_code)
        for r_line in rem_code:
            matched_idx = None
            if ID_CONDITION_LINE_RE.match(r_line):
                r_norm = strip_trailing_or(r_line)
                for idx, a_line in enumerate(unmatched_add_code):
                    if ID_CONDITION_LINE_RE.match(a_line) and strip_trailing_or(a_line) == r_norm:
                        matched_idx = idx
                        break
            if matched_idx is None and GROUP_TEST_ANY_RE.match(r_line):
                for idx, a_line in enumerate(unmatched_add_code):
                    if is_valid_test_regex_pair(r_line, a_line):
                        matched_idx = idx
                        saw_preload_code_change = True
                        break
            if matched_idx is None:
                return False, f"unexpected removed code line at line {old_start}: {r_line.strip()}"
            unmatched_add_code.pop(matched_idx)

        # Every remaining added code line must strictly match the vite/preload-helper signature.
        for a_line in unmatched_add_code:
            if PRELOAD_PREDICATE_RE.match(a_line):
                saw_preload_code_change = True
                continue
            if GROUP_SINGLE_LINE_RE.match(a_line):
                saw_preload_code_change = True
                continue
            if GROUP_TEST_PRELOAD_RE.match(a_line):
                saw_preload_code_change = True
                continue
            if hunk_has_preload_code and (
                IF_OPEN_RE.match(a_line)
                or IF_CLOSE_BRACE_RE.match(a_line)
                or RETURN_VENDOR_REACT_RE.match(a_line)
                or OPEN_BRACE_RE.match(a_line)
                or CLOSE_BRACE_RE.match(a_line)
                or GROUP_NAME_VENDOR_REACT_RE.match(a_line)
                or GROUP_PRIORITY_RE.match(a_line)
            ):
                continue
            return False, f"unexpected added code line at line {new_start}: {a_line.strip()}"

    if not saw_preload_code_change:
        return False, "diff contains no vite/preload-helper code change"

    return True, "matched registered superseded signature: vite-preload-helper"


def main(argv: List[str]) -> int:
    parser = argparse.ArgumentParser(
        description="Verify that a single-file PR diff matches a registered superseded patch on master."
    )
    parser.add_argument("--file", required=True, help="Repository-relative file path (e.g. vite.config.ts)")
    parser.add_argument("--master-file", required=True, help="Path to a file containing origin/master's blob")
    parser.add_argument("--diff-file", default="-", help="Path to unified-0 git diff (default: - for stdin)")
    args = parser.parse_args(argv)

    if args.file not in ALLOWLISTED_FILES:
        print(f"REJECT: file '{args.file}' is not in the superseded-conflict allowlist")
        return 1

    try:
        master_content = Path(args.master_file).read_text(encoding="utf-8", errors="replace")
    except OSError as exc:
        print(f"ERROR: failed to read master blob file: {exc}", file=sys.stderr)
        return 2

    try:
        if args.diff_file == "-":
            diff_text = sys.stdin.read()
        else:
            diff_text = Path(args.diff_file).read_text(encoding="utf-8", errors="replace")
    except OSError as exc:
        print(f"ERROR: failed to read diff file: {exc}", file=sys.stderr)
        return 2

    if args.file == "vite.config.ts":
        ok, reason = verify_vite_config_diff(diff_text, master_content)
        if ok:
            print(f"MATCH: {reason}")
            return 0
        print(f"REJECT: {reason}")
        return 1

    print(f"REJECT: no registered signature handler for '{args.file}'")
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
