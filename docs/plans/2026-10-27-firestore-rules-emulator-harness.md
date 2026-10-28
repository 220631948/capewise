<!--
FILE: docs/plans/2026-10-27-firestore-rules-emulator-harness.md
PURPOSE: Establish how GATE-05 ("Firestore emulator security rule tests") is executed offline, record the first executed result, and report that tenant confinement is NOT enforced by firestore.rules.
LAST-VERIFIED: 2026-10-27 (harness executed twice: once in an isolated worktree and once in this checkout; both runs returned 49 pass / 3 fail / 4 skip)
AUTHORITY: Execution record + escalation. Proves nothing about deployed Firestore. Grants no implementation authority over firestore.rules.
CHANGE NOTES:
  - 2026-10-27: created. First rules test in this repository that evaluates rules instead of pattern-matching their text.
-->

# Firestore Rules Emulator Harness — GATE-05 Executed

## 1. Why this document exists

`docs/planning/12-QUALITY-GATES.md:28` names GATE-05 as **"Firestore emulator security
rule tests"** — mandatory. `docs/audits/IMPLEMENTATION_VERIFICATION_MATRIX.md:25` recorded
`Emulator allow/deny NOT RUN. SEC-003`. `docs/audits/ARCHITECTURE_RISKS.md` R-SEC-04 marked
rule behavior `UNKNOWN`. The only artifact resembling a rules test,
`scripts/firestore_rules.static.test.ts`, is regex over rule text: it asserts the file
contains certain strings and cannot observe evaluation. `AGENTS.md` §6 declares an
enforcement triangle (rules + `server.ts` + search index) with three roles —
`super_admin`, `tenant_admin`, `standard_user` — and states that `standard_user` is
*"Locked to `tenantId`"*. That claim had never been executed.

## 2. What was built

`scripts/qa/rules-emulator-harness.mjs`, exposed as `npm run test:rules`.

- Boots `firebase emulators:exec --only firestore` on a dynamically chosen free port, using
  the **real** `firestore.rules`.
- Seeds fixtures through the existing `firebase-admin` dependency (Admin SDK bypasses rules,
  which is exactly what seeding needs).
- Drives rules through the emulator's **Firestore REST API** (`documents:commit`, get, delete)
  with unsigned fake JWTs that set `request.auth` claims. The emulator honours fake claims —
  proven by canary: anonymous read of a `/system` path returns `403 false for 'get' @ L197`,
  while a `super_admin` principal returns `200/404`.
- Asserts **both directions** of every invariant: an allow that must allow, and a deny that
  must deny. Prints one line per assertion plus `SUMMARY passed= failed= skipped=`.
- Exits non-zero on any FAIL and prints `BLOCKED: <reason>` if the emulator cannot boot or a
  principal cannot be minted. It cannot report a silent pass.

**No dependency added.** `@firebase/rules-unit-testing` is absent from `package.json` and the
lockfile and was deliberately not introduced (`AGENTS.md` §9), avoiding a version-alignment
risk against the pinned `firebase` v13. Cost of that choice is stated in §5.

Prerequisites present on this machine: java openjdk 25.0.4.1, `firebase` 15.29.0, and the
cached `~/.cache/firebase/emulators/cloud-firestore-emulator-v1.22.0.jar`. A machine without
them gets `BLOCKED`, not a pass.

## 3. Result — one documented invariant is NOT enforced

**49 pass / 3 fail / 4 skip. Exit code 1.** Reproduced in two separate working trees.

The role-escalation guard works. `DENY users/u-su-a set role=super_admin as standard_user →
deny [403] (firestore.rules:233-238) PASS`, and the `isSelfEscalatingCreate()` deny paths hold.

**Tenant confinement does not.** All three failures are tenant isolation:

| Executed failure | Rule cited |
|---|---|
| A tenant-A `standard_user` may **create** a deal whose `tenantId` is tenant-B | `:355` |
| A tenant-A `standard_user` may **read** a document tagged tenant-B that they own | `:143-144`, `:354` |
| A tenant-A `standard_user` may **update** that tenant-B-tagged document | `:152-158`, `:356` |

The mechanism is visible in the rule text, confirmed by reading `firestore.rules` directly
rather than inferring it from the harness:

1. `isDocTenantMember()` (`:141-150`) disjoins `isDocOwner()`. Ownership alone therefore
   satisfies *membership*, so the tenant comparison is never reached for a document the
   caller owns.
2. `isRequestTenantMatch()` (`:152-158`) likewise disjoins `isRequestOwnerMatch()`.
3. `/deals` create (`:355`) requires `isRequestOwnerMatch() && isRequestTenantMatch()`.
   Because the left conjunct already satisfies the right one, **the tenant check on create is
   a tautology** — any `tenantId` is writable by whoever sets `ownerUid` to themselves.

This contradicts `AGENTS.md` §6's tenancy table and the §6 "Enforcement triangle" claim.
It is registered as R-SEC-04, now marked **CONFIRMED BY EXECUTION**, and the matrix row moved
from `NOT RUN` to an executed result.

## 4. What was NOT done, and why

- **`firestore.rules` is unmodified.** This is a tenant-isolation boundary change. `AGENTS.md`
  §11 lists security-boundary and tenant-isolation changes as approval gates; no authorization
  for a rules change was given in this pass. The proposed remediation — remove the ownership
  shortcut from the tenant helpers, or pin
  `resource.data.tenantId == request.auth.token.tenantId` independently of ownership — is
  recorded for the owner, not applied.
- **`test:rules` is deliberately NOT wired into `gates`.** It fails today, by design: the
  failing control is the signal. Folding it into the aggregate would either block unrelated
  work or invite someone to trim the assertions. See
  `docs/planning/15-NEXT-WORK-QUEUE.md`, which already carries an operational row for
  deploying rules.
- **Storage rules: NOT RUN.** The storage emulator jar is not cached and emulator storage
  support on 15.29.0 is unverified, so `storage.rules` remains unexercised.
- **4 skipped assertions**: `__platform__/superadmin/auditLogs` get/create/update. Firestore
  rejects the reserved `__platform__` document id from *any* write (Admin SDK or REST) with
  `INVALID_ARGUMENT` before rules are evaluated, so the assertion cannot be expressed against
  the emulator. The equivalent immutability shape is proven on `audit_logs`,
  `impersonation_logs` and tenant `auditLogs`.
- **Deployed Firestore is not probed.** Emulator evaluation is not certification of production
  rules, index config or IAM.

## 5. Limitation of the REST approach, stated plainly

REST request shapes are lower-level than the client SDK. Every collection exercised here is
reached by plain get/commit/delete, which is the same surface the SDK uses, so divergence is
unlikely. What this harness cannot reproduce is a rule that only fires on an SDK-specific
path — a query-gated rule using `where`/`orderBy` semantics, or a `hasOnly` field guard
against a partial update. No query-gated rule exists in the current file, so none is
specifically flagged as unproven; the class is unproven by construction.

## 6. Verification actually run

```
node scripts/qa/rules-emulator-harness.mjs
  ✔ firestore: Firestore Emulator was started in standard edition
  SUMMARY passed=49 failed=3 skipped=4          (exit 1)
```

Both `✖` lines and the `SUMMARY` came from executed output; the emulator was shut down by
`emulators:exec` and no temp file was left behind. `npx eslint --quiet` on the harness is a
**vacuous pass** — `eslint.config.js` has no `files:` block covering `scripts/qa`, so
`--print-config` returns an empty rule set. The file parses; it is not linted. Recorded here
rather than presented as a gate.

## 7. Rollback

`git revert` of the harness commit removes one script and one `package.json` line. No product
code, no rule, and no data changed. Re-running `npm run test:rules` is the whole verification.

## 8. Next step for the owner

1. Decide the tenant-membership contract: is ownership ever sufficient for tenant membership?
2. Amend the helpers, then require `npm run test:rules` to reach 52 pass / 0 fail before any
   rules deploy.
3. Only then is the §6 enforcement triangle defensible at the rules leg.
