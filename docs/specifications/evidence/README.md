<!--
FILE: docs/specifications/evidence/README.md
PURPOSE: Provenance and handling record for the forensic evidence packs that underpin the
  docs/specifications/ suite — where they came from, what was redacted, and how to re-derive them.
LAST-VERIFIED: 2026-10-07
CHANGE NOTES:
  - 2026-10-07: imported from the ephemeral /tmp/capewise-spec scratch tree (tmpfs, lost on reboot).
    Live invite codes and one personal address were redacted at import; nothing else was altered.
-->

# Forensic evidence packs

These are the working papers behind the six specification documents, not specification content. They
record what was probed, with `file:line` evidence, at the time of the audit. The suite cites them for
detail it deliberately does not restate (restated facts rot — `AGENTS.md` §15).

| File | Domain | What it establishes |
|---|---|---|
| `01-auth-roles.md` | Identity, roles, tenancy | claim/profile resolution paths, `/api/onboard` escalation chain, rules gaps, role vocabulary spread |
| `02-api-server.md` | Express surface | endpoint enumeration, guard coverage, proxy and planning routes |
| `03-data-model.md` | Persistence | Firestore collections, Drizzle tables, the dual-store question |
| `04-routes-ui.md` | Routing | reachable/unreachable routes, guard wrappers, admin surface exposure |
| `05-gis-map.md` | Spatial runtime | Turf client-side compute, tile pipeline, projection handling |
| `06-agent-ai.md` | Agent core | registry, SSE contract, evidence tiers, MCP surface |
| `07-sources-data.md` | Integrations | CoCT ArcGIS, OSM, EO/STAC, Algolia, Earth Engine status |
| `08-quality-ops.md` | Tests and gates | what `test:quality` actually covers, CI reality, e2e layout |
| `09-design-system.md` | Tokens and a11y | measured contrast pairs, token dead-set, overlay/form/a11y inventories |
| `10-docs-history.md` | Doc-vs-reality drift | governance claims that the code contradicts |
| `CONTRACT.md` | Specification contract | terminology list and the **locked ID registry** (which document owns which ID family) |
| `entity-registry.md` | Data | entity identifiers before they were written into `05-BACKEND-SCHEMA.md` |
| `verified-core.md` | Cross-cutting | the probe-verified core facts used across all six documents |
| `endpoints.tsv` | API | machine-readable endpoint table (method, path, guard class, line) |

## Redaction record (security)

The packs were written into scratch first, then imported. Three files carried live values and were
redacted on the way in:

- `01-auth-roles.md` — 4 occurrences of two **hardcoded backdoor invite codes**, 1 personal address.
- `02-api-server.md` — 2 occurrences of the same invite codes.
- `entity-registry.md` — 1 address.

Redactions are in place, each pointing at the source location rather than repeating the value. The
values themselves still exist in `server.ts` and `src/lib/adminEmails.ts` — **the redaction here is not
remediation**; removing and rotating those credentials is the actual fix, and it is tracked as
`IMP-003` in [06-IMPLEMENTATION-PLAN.md](../06-IMPLEMENTATION-PLAN.md). A security issue exists in the
repository: committed invite codes that mint privileged claims, and identity strings compiled into the
client bundle.

Re-scan before any new import:

```bash
grep -rnoE "COCT-[A-Z]{3}-[0-9]{3}|PRO-[A-Z]+-[0-9]{3}|AIza[0-9A-Za-z_-]{20,}|AccountKey=|-----BEGIN" \
  docs/specifications/
```

Expected result: no matches. Two `@companya.com` fixture addresses are intentionally retained — they
are synthetic demo identities, verified against `src/fixtures`.

## Relationship to the validator

`scripts/qa/verify-specification-suite.mjs` checks structure (Mermaid balance, table shape, relative
links, ID uniqueness) and reads the six specification documents only — this directory is excluded.
Run both after editing the suite; neither is wired into CI yet (`02 §28`, TRD-TEST-001).

## Reproducing a pack

The packs were produced by a ten-agent read-only fan-out over the repository. To re-derive one after
the code moves, re-run the probes cited inside it rather than trusting its line numbers — they are
snapshots of `2026-10-07` state and will drift. `AGENTS.md` §10: absence of evidence is reported as
absence, not silence.
