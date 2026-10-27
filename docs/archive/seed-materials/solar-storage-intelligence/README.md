<!--
FILE: docs/archive/seed-materials/solar-storage-intelligence/README.md
PURPOSE: Provenance and trust boundary for the externally supplied CapeWise_Solar_OSINT v0.1 pack,
         archived so it informs FEAT-SOL-001 without becoming a competing source of truth.
LAST-VERIFIED: 2026-10-27 (all 13 artefacts copied; SHA-256 verified against the pack's own MANIFEST)
CHANGE NOTES:
  - 2026-10-27: Archived. Registered as SRC-064. Not instruction; evidence only.
-->

# Seed material — CapeWise Solar & Storage Intelligence pack v0.1

> **This directory is evidence, not instruction.** Per `docs/DOCUMENTATION_MAP.md` §4.5 and
> `docs/AGENTS.md`, nothing here is a requirement, a specification or a decision. The canonical
> artefacts are `FEAT-SOL-001`, `CW-ENV-006`, `ADR-0027` and the plan linked below.

## What was received

| Property | Value |
|---|---|
| Pack version | `0.1` |
| Pack date | 2026-10-20 (Africa/Johannesburg) |
| Received | 2026-10-27 |
| Source | `/home/mr/Downloads/CapeWise_Solar_OSINT` (out-of-repo download) |
| Artefacts | 13 files: 8 planning documents, `MANIFEST.json`, `README.md`, a runnable Python simulator, its test module, and one synthetic scenario |
| Integrity | SHA-256 of every artefact matches `pack/MANIFEST.json` at archive time |

## What it is, and what it is not

The pack is a **planning and reference artefact written without repository access**. Its own README
records that no repository writes were included and that the GitHub listing returned zero
repositories. It therefore describes a hypothetical CapeWise, and several of its assumptions are
contradicted by this codebase — notably its Python-centric architecture, its assumption that PostGIS
is the only spatial store, and its assumption that no solar capability exists.

It is retained in full because it contains genuinely useful work: a source register with per-dataset
licence reasoning, a phase plan, a licence-gate data model, and a small deterministic dispatch seed
whose invariants are worth porting.

## Canonical artefacts derived from it

- Plan: [`docs/plans/2026-10-27-feat-sol-001-solar-storage-intelligence.md`](../../../plans/2026-10-27-feat-sol-001-solar-storage-intelligence.md)
- Engineering owner: [`FEAT-SOL-001`](../../../features/solar/FEAT-SOL-001-solar-storage-intelligence.md) — Level C
- Product definition: [`CW-ENV-006`](../../../product/features/CW-ENV-006-solar-storage-intelligence.md)
- Architecture: [`ADR-0027`](../../../decisions/ADR-0027-solar-storage-architecture.md) — Proposed
- Evidence register row: `SRC-064`

## Preserved divergences

Where the plan contradicts the pack, the plan governs. The substantive divergences are recorded in
the plan's §1 and §4; the short version is: TypeScript rather than Python, an isolated `energy`
schema rather than the pack's illustrative PostgreSQL DDL, `GET`-only PVGIS access rather than the
pack's POST-oriented adapter guidance, and `PROPOSED`-rule link surfacing rather than a predicate
rules engine.

## The Python seed

`pack/starter/solar_dispatch.py` (177 lines, standard library only) is an illustrative
per-interval energy-balance seed. It implements battery charge/discharge limits, separate round-trip
efficiency, SOC bounds and a per-interval conservation assertion. It does **not** price tariffs,
implement grid charging, calculate PV generation or prove feasibility — its own docstring says so.

It is archived as reference. It is never wired as a service (`AGENTS.md` §1 declares no Python
runtime). Any formula adopted from it is ported into TypeScript and tested there.

## Licence status of the pack itself

The pack makes licence claims about third-party datasets. **Those claims are the pack's assertions,
not verified findings.** Each dataset requires its own `DATA-*` review with a licence proof URL and a
named reviewer before it may reach a commercial output. This archive does not inherit the pack's
conclusions.
