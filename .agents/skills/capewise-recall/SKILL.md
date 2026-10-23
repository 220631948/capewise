---
name: capewise-recall
description: Run a path-aware active-recall check for CapeWise's known failure patterns before editing high-risk code or claiming completion.
---

# CapeWise Recall

Use this skill before editing auth/tenancy, spatial/valuation, or git/CI/script paths; before
claiming a task is complete; at session start when `learn:status` shows overdue cards; and after a
user correction or when switching domains.

This is a nine-card active-recall loop over known CapeWise failure patterns. It is advisory. The
existing quality, security, documentation and governance gates remain authoritative.

## Protocol

1. Collect the changed or planned paths:

   ```bash
   git diff --name-only
   ```

   Or pass an explicit list.

2. Run the path-aware check from the repository root:

   ```bash
   npm run learn:check -- --paths "server.ts,src/services/,firestore.rules"
   ```

   Use `--all` for a full nine-card review, `--domain security|spatial|workflow` to narrow it, or
   no flags to review whatever is due.

3. Answer every served card **without opening the cited source first**. Then submit the run:

   ```bash
   npm run learn:submit -- --run <run-id> --answers "card-id=a,card-id=b"
   ```

4. If any answer is incorrect, read the cited source, run `learn:check` again, and re-answer until
   the cards are correct. Incorrect cards are due immediately; correct cards follow the
   1/3/7/14/30/60-day schedule.

5. Proceed with the task. Check the schedule at any time:

   ```bash
   npm run learn:status
   ```

## Boundaries

- Do not edit `.learning/state.json` by hand.
- Do not treat a passed check as proof of correctness or as a replacement for a gate.
- Do not add secrets or personal data to cards.
- Do not expand this skill into a general documentation reader; it is a recall loop, not a second
  documentation map.
- The deck's primary citations are repo-relative; use them to verify, not to bypass, the source.
