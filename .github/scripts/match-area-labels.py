#!/usr/bin/env python3
# ============================================================
# FILE: .github/scripts/match-area-labels.py
# PURPOSE:
#   Evaluate newline-separated changed file paths on stdin against
#   `.github/labeler.yml` glob rules (`any-glob-to-any-file`) and
#   print matching area labels (one per line, sorted).
#
# RESPONSIBILITIES:
#   - Parse `.github/labeler.yml` without third-party dependencies
#     (uses PyYAML when installed, with a stdlib fallback parser)
#   - Match paths using actions/labeler minimatch-compatible glob
#     semantics (`**`, `*`, `?`, root-anchored patterns like `*.md`)
#   - Fail closed (non-zero exit) if the config file is unreadable
#     or yields zero label rules
#
# ARCHITECTURE ROLE:
#   Shared helper invoked by `.github/workflows/pr-guardrails.yml`
#   during `workflow_dispatch` backfill (when `actions/labeler` is
#   not triggered by a `pull_request` event). Checked out from the
#   default branch so PR branches cannot tamper with label rules.
#
# DEPENDENCIES:
#   - Python 3 standard library (`re`, `sys`, `ast`, `pathlib`)
#   - `.github/labeler.yml`
#
# CHANGE NOTES:
#   - 2026-12-29: created to support paginated `workflow_dispatch`
#     area-label backfill in `.github/workflows/pr-guardrails.yml`.
# ============================================================

import ast
import pathlib
import re
import sys


def _glob_to_regex(pattern: str) -> re.Pattern[str]:
    """Convert a POSIX/minimatch-style glob pattern to a compiled regex."""
    pat = pattern.strip()
    if pat.startswith("./"):
        pat = pat[2:]

    regex_parts: list[str] = ["^"]
    i = 0
    n = len(pat)
    while i < n:
        ch = pat[i]
        if ch == "*":
            if i + 1 < n and pat[i + 1] == "*":
                # Handle `**/` (zero or more directory segments) or trailing `**`
                if i + 2 < n and pat[i + 2] == "/":
                    regex_parts.append("(?:.*/)?")
                    i += 3
                else:
                    regex_parts.append(".*")
                    i += 2
            else:
                regex_parts.append("[^/]*")
                i += 1
        elif ch == "?":
            regex_parts.append("[^/]")
            i += 1
        else:
            regex_parts.append(re.escape(ch))
            i += 1

    regex_parts.append("$")
    return re.compile("".join(regex_parts))


def _parse_labeler_yaml_fallback(text: str) -> dict[str, list[str]]:
    """Minimal stdlib parser for actions/labeler v5+ YAML config."""
    rules: dict[str, list[str]] = {}
    current_label: str | None = None
    in_glob_block = False

    for raw_line in text.splitlines():
        line = raw_line.rstrip()
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue

        # Top-level label key (no leading indentation)
        if not line[0].isspace() and stripped.endswith(":"):
            current_label = stripped[:-1].strip().strip("'\"")
            rules.setdefault(current_label, [])
            in_glob_block = False
            continue

        if current_label is None:
            continue

        if "any-glob-to-any-file:" in stripped:
            _, rhs = stripped.split("any-glob-to-any-file:", 1)
            rhs = rhs.strip()
            if rhs.startswith("["):
                parsed = ast.literal_eval(rhs)
                if isinstance(parsed, list):
                    rules[current_label].extend(str(item) for item in parsed)
                in_glob_block = False
            elif rhs:
                rules[current_label].append(rhs.strip("'\""))
                in_glob_block = False
            else:
                in_glob_block = True
            continue

        if in_glob_block and stripped.startswith("- "):
            item = stripped[2:].strip().strip("'\"")
            if item:
                rules[current_label].append(item)
        elif not stripped.startswith("- "):
            in_glob_block = False

    return rules


def load_label_rules(config_path: pathlib.Path) -> dict[str, list[str]]:
    """Load label -> glob patterns mapping from `.github/labeler.yml`."""
    text = config_path.read_text(encoding="utf-8")
    try:
        import yaml  # type: ignore[import-untyped]

        data = yaml.safe_load(text)
        if not isinstance(data, dict):
            return {}
        rules: dict[str, list[str]] = {}
        for label, entries in data.items():
            globs: list[str] = []
            if isinstance(entries, list):
                for entry in entries:
                    if not isinstance(entry, dict):
                        continue
                    changed = entry.get("changed-files")
                    if isinstance(changed, list):
                        for matcher in changed:
                            if not isinstance(matcher, dict):
                                continue
                            patterns = matcher.get("any-glob-to-any-file")
                            if isinstance(patterns, list):
                                globs.extend(str(p) for p in patterns)
                            elif isinstance(patterns, str):
                                globs.append(patterns)
            if globs:
                rules[str(label)] = globs
        return rules
    except ModuleNotFoundError:
        return _parse_labeler_yaml_fallback(text)


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print("Usage: match-area-labels.py <path-to-labeler.yml>", file=sys.stderr)
        return 2

    config_path = pathlib.Path(argv[1])
    if not config_path.is_file():
        print(f"ERROR: Labeler config not found: {config_path}", file=sys.stderr)
        return 2

    rules = load_label_rules(config_path)
    if not rules:
        print(f"ERROR: No label rules loaded from: {config_path}", file=sys.stderr)
        return 2

    files = []
    for raw_line in sys.stdin:
        stripped = raw_line.strip()
        if not stripped:
            continue
        if stripped.startswith("./"):
            stripped = stripped[2:]
        files.append(stripped)
    if not files:
        return 0

    matched: list[str] = []
    for label, patterns in rules.items():
        compiled = [_glob_to_regex(pat) for pat in patterns]
        if any(rx.match(f) for f in files for rx in compiled):
            matched.append(label)

    for label in sorted(set(matched)):
        print(label)

    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
