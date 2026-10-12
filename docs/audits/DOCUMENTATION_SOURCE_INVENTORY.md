<!--
FILE: docs/audits/DOCUMENTATION_SOURCE_INVENTORY.md
PURPOSE: Compare and account for every supplied CapeWise v0.2 document.
LAST-VERIFIED: 2026-10-09
CHANGE NOTES: Initial full-content inventory; input bytes and checksums captured before reconciliation.
-->

# Documentation Source Inventory

The supplied source was the directory /home/mr/Downloads/CapeWise_Documentation_v0.2 (not the adjacent ZIP). All 35 Markdown files (159,489 bytes) were read. SHA-256 values were captured in /tmp/capewise-doc-review-01a11f7e/source-inventory.json before edits. No extraction occurred. Source paths were checked to remain within the source directory and no symlinks were found. Existing Markdown destinations were copied to /tmp/capewise-doc-review-01a11f7e/before/ before integration.

At initial comparison, 31 destinations were byte-identical; four already contained useful merges: README.md, CHANGELOG.md, docs/README.md and docs/AGENT_DOCUMENTATION_RULES.md. Those existing merges were preserved. All 35 source bodies remain integrated. PRESERVE denotes a source body retained with provenance metadata and evidence backlink; MERGE denotes content-level reconciliation or restoration of useful existing material. Every source file’s complete SHA-256 is recorded in the table below.

| Source path | Destination | Initial comparison | Decision | Integration result | Full source SHA-256 |
|---|---|---|---|---|---|
| ARCHITECTURE.md | ARCHITECTURE.md | Identical | MERGE | Retained reported baseline; qualified AI path and Null-Island contract; linked fresh audit. | 891ecfda6143db347a258edbd6547f8081ddaa3f5dd129f86eb84213f30a70a7 |
| CHANGELOG.md | CHANGELOG.md | Different | MERGE | Kept repository history and appended suite provenance. | 4bada6b573ca21d51cfb6cbc80c16fb94e6c7ae9bc090aa5475976dd26440f4c |
| CONTRIBUTING.md | CONTRIBUTING.md | Identical | PRESERVE | Kept contribution workflow and source evidence rules. | 17950a15a141f46d5c543d095622d98eb497e81a895702dfcae13d284e6fe9e9 |
| DESIGN.md | DESIGN.md | Identical | PRESERVE | Kept product design proposal and maturity limits. | e1d0951ebfb0ddf0232a2ebe0033328e9ec18c84588503110ea1ce0bcf5e03e8 |
| README.md | README.md | Different | MERGE | Preserved onboarding; corrected stale stack/store/env/dev-server claims; made links portable. | fc787de2a034980fc031eea0902d783714c2d18563e767c5033fe54e594e09ee |
| docs/AGENT_DOCUMENTATION_RULES.md | docs/AGENT_DOCUMENTATION_RULES.md | Different | MERGE | Preserved source and clarified ownership, status, evidence, lifecycle and definition of done. | 494476445fbc38d23f6cd7c0b6e060063913614dcc45c0bc58bd59a132445e28 |
| docs/API_CONTRACTS.md | docs/API_CONTRACTS.md | Identical | PRESERVE | Kept conceptual route/schema unknowns; linked current evidence. | 740be441ecb6cde122e790697d497e8d521030d0e7d95fa77e0eb23de651df9a |
| docs/APP_FLOWS.md | docs/APP_FLOWS.md | Identical | PRESERVE | Kept flow/state proposals; linked implementation evidence. | 91257b98b0096361f178d630aef7dba0f41e23a0fdc1b48ad48673e6691c0b3a |
| docs/BACKLOG.md | docs/BACKLOG.md | Identical | MERGE | Preserved proposed items and linked verified follow-up backlog. | 1c5ae0c5985d0b52da099f465f66f6ce8fe481c2cf9f0573142436cbe6747f58 |
| docs/COMMERCIAL_MODEL.md | docs/COMMERCIAL_MODEL.md | Identical | PRESERVE | Preserved price/provider hypotheses as unapproved. | b435104a6ae5ccb68880ed791ac76a2a6d213f120f6640579a778dd5d86b669c |
| docs/DATA_MODEL.md | docs/DATA_MODEL.md | Identical | PRESERVE | Preserved candidate entities as proposals rather than actual schema. | fe10ca53731044358fd9331d9ef7debf99b7491e5967b73e0a802ee427bb572d |
| docs/DEPLOYMENT.md | docs/DEPLOYMENT.md | Identical | PRESERVE | Preserved topology caveats and deployment runbook proposal. | 72de0f1cf9d8c339dab5d86d09feea823981cc5ebab8aeb028a12c705df1a840 |
| docs/DESIGN_SYSTEM.md | docs/DESIGN_SYSTEM.md | Identical | PRESERVE | Preserved proposed token contracts; canonical CSS remains authority. | d207fa235c674677667a83204f2c0e2f93301f3b22f4177f2db25e3b0293c6d9 |
| docs/GIS_DATA_GOVERNANCE.md | docs/GIS_DATA_GOVERNANCE.md | Identical | PRESERVE | Preserved source/CRS/licensing requirements and linked source findings. | 596f3d725a274b51c0991b4c444dad47bb2aa8b144829739f36bbb5c3e3ced30 |
| docs/IMPLEMENTATION_HANDOFF.md | docs/IMPLEMENTATION_HANDOFF.md | Identical | PRESERVE | Preserved read-only audit and scoped handoff. | 40d25386310c547662618b0011895b5cfcf0ee6489f4bd339712bc4afd632aaf |
| docs/OBSERVABILITY.md | docs/OBSERVABILITY.md | Identical | PRESERVE | Preserved instrumentation proposals and privacy limits. | ed72c0fe3dc25b2dc9a4f95cc38f4e766e1185388ad3027c50f810e0a9a7e490 |
| docs/OPERATIONS.md | docs/OPERATIONS.md | Identical | MERGE | Changed environment discovery authority from example file to consuming source/config. | b6972acf6e199722953b5882c28e3d8dcc049e8467558d8992191e383de524f4 |
| docs/PRODUCT.md | docs/PRODUCT.md | Identical | MERGE | Namespaced colliding product requirement IDs as PRODUCT-FR. | 86be550b5d34a1c294199bcd9ac9d7ef9e902c2011f84d67e9100d8c3570a40e |
| docs/README.md | docs/README.md | Different | MERGE | Kept canonical taxonomy; restored question-led navigation/status policy and third ADR registry. | b14d7229532533ce148ffc117c289f63317d714971e59a234e90e6c8ad83b069 |
| docs/REPORTING_AND_PROVENANCE.md | docs/REPORTING_AND_PROVENANCE.md | Identical | PRESERVE | Preserved report truth and Proposed artifact contract. | eb0239d80e8bea78a70136491157c27b461f09fd34e4a330879fd91441c8552f |
| docs/REPOSITORY_AUDIT.md | docs/REPOSITORY_AUDIT.md | Identical | MERGE | Source-drafting context retained; linked current evidence. | 6fc6e7ca3d5c52ee354548eb2c41f7ff594a5de067b9faefbec670d3d2b97f51 |
| docs/REQUIREMENTS.md | docs/REQUIREMENTS.md | Identical | PRESERVE | Retained source FR and data requirements; statuses remain historical. | 48c239e64448dfd0dec1bcdba93b6d362b6455468ebefd7a39b018b99d6a2fe4 |
| docs/ROADMAP.md | docs/ROADMAP.md | Identical | MERGE | Retained roadmap hypotheses and linked canonical planning. | c0d0b9c362004b305baec20ba432cffd6b19cae752cd18bf4ae7a30e611566f1 |
| docs/SECURITY.md | docs/SECURITY.md | Identical | PRESERVE | Preserved target contract and linked source-backed risks. | f95a5f3aa9396b3308dec350461f334059aedb910ef7ca85a4d948a64aea680a |
| docs/SOURCE_REGISTER.md | docs/SOURCE_REGISTER.md | Identical | MERGE | Retained source notes and linked inspected implementation paths. | d1d9585e7e1f73943823f3553071252d45cad0b51c87b796f46e5885a29317be |
| docs/TESTING.md | docs/TESTING.md | Identical | PRESERVE | Preserved proposed test strategy and real repository gates. | f25d248beeb35cc774501a9d2957543fb44bf3d2b2afb2c69c66cdfab3a23b6f |
| docs/TRACEABILITY.md | docs/TRACEABILITY.md | Identical | MERGE | Preserved supplied traceability concepts and linked current matrix. | 6338fca51432561ecb0c08d1362e58c53a8c66d77ef2edba57e251dda7f4ac50 |
| docs/decisions/ADR-000-template.md | docs/decisions/ADR-000-template.md | Identical | PRESERVE | Template only; no decision accepted. | 743e212f5055167e69774d007ba3192a40c4a5eabf9f916d8bb71cc4b778117f |
| docs/decisions/ADR-001-identity-and-tenancy.md | docs/decisions/ADR-001-identity-and-tenancy.md | Identical | PRESERVE | Remains Proposed; existing policy is governed independently. | a84d8870e1eda7cf226503ac144f2c53da6d6990bc72513fb6ec10b013333883 |
| docs/decisions/ADR-002-spatial-coordinate-contract.md | docs/decisions/ADR-002-spatial-coordinate-contract.md | Identical | PRESERVE | Remains Proposed; established EPSG boundary still applies. | 18f3543a2b0f4783d4cb52da6fc9d890bad65bb09a5082975454add4208b29be |
| docs/decisions/ADR-003-report-artifacts.md | docs/decisions/ADR-003-report-artifacts.md | Identical | PRESERVE | Remains Proposed; no artifact scheme selected. | a78c4eba08fac871a266dfd3a2d998a086fc8fdcd18f58472bf2676adc51c332 |
| docs/decisions/ADR-004-commercial-ledger.md | docs/decisions/ADR-004-commercial-ledger.md | Identical | PRESERVE | Remains Proposed; no ledger/provider selected. | 066859e834976366d7c5ee9da48ce4d9b745dc3e84c2cf358844b83e730ce357 |
| docs/decisions/README.md | docs/decisions/README.md | Identical | MERGE | Clarified third Proposed ADR sequence and path-qualified references. | 8c95cd30c5754d4db1d737afdeb26235c221c2efe49f4d08b1c62bbda720195c |
| docs/features/COM-01-billing-entitlements.md | docs/features/COM-01-billing-entitlements.md | Identical | MERGE | Cross-linked conflicting canonical commercial specifications; no option chosen. | 50d915c6a3fe30da7dcb61b763252434378b521c22231a27f5abd7a514e6d267 |
| docs/features/REV-01-due-diligence-dossier.md | docs/features/REV-01-due-diligence-dossier.md | Identical | MERGE | Cross-linked canonical report specs; no price or seal claim accepted. | 6f439792a6a3831a2e57facf4b6406ee86a0b74c5f3daeb4499d1553df14f37d |

No file was skipped. No source archive file was extracted. Root-level architecture/design/contribution Markdown was initially ignored. A concurrent .gitignore edit now adds explicit exceptions and these paths appear untracked; the task did not modify that non-Markdown file or commit it. Fresh-clone persistence therefore depends on reviewing and publishing the concurrent changes. No deletion, force-add, commit or publication occurred.
