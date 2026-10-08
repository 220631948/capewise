# Session To-Do List

## Phase 01: Bootstrap & Discovery
- [x] Read project instructions & constraints (`AGENTS.md`, `GEMINI.md`, `HANDOVER.md`).
- [x] Run linting & TypeScript verification (`npm run lint`).
- [x] Inspect full-stack architecture, spatial calculations, security rules, and databases.

## Phase 02: Canonical Registries & Ledgers Scaffolding
- [x] Create `artifacts/project-state.yaml`
- [x] Create `artifacts/capability-matrix.yaml`
- [x] Create `artifacts/risk-register.yaml`
- [x] Create `artifacts/evidence-ledger.yaml`
- [x] Create `artifacts/hypothesis-ledger.yaml`
- [x] Create `artifacts/test-matrix.yaml`
- [x] Create `docs/architecture/technology-registry.yaml`
- [x] Create `docs/architecture/library-registry.yaml`
- [x] Create `docs/agent/tool-registry.yaml`
- [x] Create `docs/agent/skill-registry.yaml`
- [x] Create `docs/agent/subagent-registry.yaml`
- [x] Create `docs/decisions/decision-log.md`
- [x] Create `docs/decisions/ADR/0001-geoverity-platform-capewise-reference-tenant.md`

## Phase 03: Deterministic Invariant Verification
- [x] Create `scripts/test_gis_valuation_invariants.ts`
- [x] Execute automated verification test (12/12 passing).
- [x] Log evidence entries in `artifacts/evidence-ledger.yaml`.

## Phase 04-06: Vertical Slice Implementation (Evidence -> Findings -> Preflight -> Snapshots)
- [x] Create domain models in `src/types/evidence.ts`.
- [x] Implement deterministic finding engine in `src/services/EvidenceFindingService.ts`.
- [x] Implement publication preflight engine and SHA-256 snapshot sealer in `src/services/ReportPreflightService.ts`.
- [x] Create and execute automated test suite in `scripts/test_evidence_finding_preflight.ts` (12/12 passing).
- [x] Record ADR-0004 for Evidence-Finding-Preflight Invariants.
- [x] Run full project linter and typecheck verification (0 errors).
