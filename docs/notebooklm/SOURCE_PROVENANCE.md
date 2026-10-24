<!--
FILE: docs/notebooklm/SOURCE_PROVENANCE.md
PURPOSE: Current per-file byte snapshot, explicit review limitations and independently checked archive-integrity findings. Preserves earlier provenance assertions as historical evidence.
LAST-VERIFIED: 2026-10-16 (current candidate/archive byte snapshot and release hold)
CHANGE NOTES: 2026-10-14: created by B7 of AUDIT-2026-10 (audited revision 5eab8fc).
  - 2026-10-15 (Codex continuation): preserved historical content; added current evidence, limitations and review disposition.
  - 2026-10-15 (acceptance follow-up): refreshed 198 mechanical hashes; provenance self-reference remains uncertified.
  - 2026-10-16 (Codex continuation): added current per-file hashes and archive comparison; all release states remain REVIEW_REQUIRED.
-->

# Source Provenance — AUDIT-2026-10 curated corpus

## Current candidate and archive snapshot — 2026-10-16

Snapshot time: 2026-10-16T13:10:09+02:00 Africa/Johannesburg. Repository branch feat/permitwise-pbi027, HEAD f8aba7617b02dd39573938eab4ad14bb5de2eabe. The manifest has 199 unique candidate paths; all 199 exist and are tracked in the current checkout. This is mechanical provenance, not owner source approval or a claim that candidate material has been validated. Every row remains REVIEW_REQUIRED except explicit exclusions listed below, and sensitivity remains unresolved.

The bounded local pattern scan found 0 matches across selected private-key, Google/AWS/GitHub/Slack token, JWT, and long secret-assignment shapes. No match values are included here. Three prior placeholder-email files remain REVIEW_REQUIRED. A separate read-only review found a credential-bearing example and identifying emails in docs/security/24-hour-architectural-security-audit.md:38–40; validity is UNKNOWN. The raw source is EXCLUDED from external upload until a sanitized derivative is prepared and independently reviewed. The original is unchanged.

Existing archive: SHA-256 4bdcbae960b04622b8420e3da7aa6155ac69acbf42d4e8b54cd75549359f2373; 243 ZIP entries (43 directories and 200 Markdown files; non-Markdown files 0); unsafe paths found: 0. All 199 candidate archive paths exist; 132 members match current source bytes and 67 differ. No file was extracted or changed and nothing was uploaded. The archive remains QUARANTINED.

### Current export dispositions

| Source | Disposition | Reason / limit |
|---|---|---|
| docs/security/24-hour-architectural-security-audit.md | EXCLUDED from external upload pending sanitized derivative review | Contains a password-bearing request example and identifying email values; validity is UNKNOWN. Original remains local and unchanged. |
| docs/security/24-hour-architectural-security-audit-report.md | REVIEW_REQUIRED | Superseded stub contains a historical blanket-security assurance; current notice now disclaims it. |
| docs/security/firestore-tenant-scoping.md | REVIEW_REQUIRED | Nested-tenant rules are a proposal/example, not evidence of current root firestore.rules behavior. |
| Three previously identified placeholder-email documents | REVIEW_REQUIRED | Manual source review remains outstanding. |

| Candidate | Exact source path | Current source title | Git byte state | SHA-256 of current source | Archive comparison | Candidate bundle |
|---|---|---|---|---|---|---|
| 1 | `AGENTS.md` | CapeWise Urban Property Intelligence — AI Agent Handbook (`AGENTS.md`) | HEAD_MATCH | b70bc69f124e63d3318eb38d984d94e353cea9a1c5c0efb62607a8bc9705e7cf | BYTE_MISMATCH | B1 |
| 2 | `ARCHITECTURE.md` | CapeWise System Architecture | HEAD_MATCH | c3f7b56f494ca384035bba6b5e7d90d48c2ac0a663d2241084b745f0ce2b60ce | BYTE_MATCH | B1 |
| 3 | `CHANGELOG.md` | Changelog | HEAD_MATCH | 2097375e85d98070a1d85321bf7687c75af751e11dd206a3a18b8c41ff49a9e9 | BYTE_MATCH | B1 |
| 4 | `CONTRIBUTING.md` | Contributing to CapeWise Documentation | HEAD_MATCH | 09712c4c688ded92514dfe9a7181e37bbf7a04a50729bfbe05c24da934bcb5aa | BYTE_MATCH | B1 |
| 5 | `DESIGN.md` | CapeWise Product & Interface Design | HEAD_MATCH | f334a3dee58142ab8c61a92be1d95ec6bb4cfac38c04c8227fb8e2d264cc177e | BYTE_MATCH | B1 |
| 6 | `HANDOVER.md` | CapeWise Urban Property Intelligence — Antigravity Handover & Architecture Document (`HANDOVER.md`) | HEAD_MATCH | f74985271d02f0828e416abc8cda13349d1170816e0568ec02d3c965d7fb89ce | BYTE_MATCH | B1 |
| 7 | `PROJECT_STRUCTURE.md` | PROJECT_STRUCTURE.md — CapeWise Repository Inventory | HEAD_MATCH | 6c3008dedc4ef41f6c15f27d66a4e99fa47df7a6d532a1bf1176a1a631aab9a3 | BYTE_MATCH | B1 |
| 8 | `README.md` | CapeWise Urban Property Intelligence | HEAD_MATCH | e38e49f0e3fd811be6b4ba72c961c54498cf947648b84d07c195a5c4f9973006 | BYTE_MISMATCH | B1 |
| 9 | `SECURITY.md` | Security Policy — CapeWise Urban Property Intelligence | HEAD_MATCH | 4e06c73d8c30561924e25e48eed9d75927bdc6cca4a13b9d9a078883d491d847 | BYTE_MATCH | B1 |
| 10 | `docs/AGENTS.md` | docs/ — Subsystem Instructions | HEAD_MATCH | 04cad8f180c4adce7ad3a898ff9ffd2a863f4811649f8f4b0330bcae0c473175 | BYTE_MATCH | B1 |
| 11 | `docs/AGENT_DOCUMENTATION_RULES.md` | AI Coding Agent: Documentation and Change Protocol | HEAD_MATCH | 953313778219739564ccfc27d650bbaabff7211ad1e16ff1d23d7c36f59932b9 | BYTE_MATCH | B1 |
| 12 | `docs/API_CONTRACTS.md` | API and Integration Contracts | HEAD_MATCH | f592ab8590ce56ecd16980bbf52fc3eadb2fd914ca25846d67732595bf63ca83 | BYTE_MISMATCH | B7 |
| 13 | `docs/APP_FLOWS.md` | CapeWise Application Flows and State Contracts | HEAD_MATCH | 46d6024e9488780fe6fa8809b4328abaca26af3e1eea7abcca8fb4f4f7f39621 | BYTE_MATCH | B1 |
| 14 | `docs/COMMERCIAL_MODEL.md` | Commercial Architecture: Billing, Entitlements and Metering | HEAD_MATCH | 35aac23a3f472aa6cb2a1639aa19b0581793501ece1c5fd1511a843caa6b0924 | BYTE_MATCH | B6 |
| 15 | `docs/DATA_MODEL.md` | Data Architecture and Logical Model | HEAD_MATCH | 130ee88d98bc3f9418dee3c2ccc907a824e8f19ccf1cdd207845973583b60928 | BYTE_MATCH | B8 |
| 16 | `docs/DEPLOYMENT.md` | Deployment and Release Engineering | HEAD_MATCH | f68b79208ed5b611caf640a73ddc34dceb23a10ec8cdf567f563ff8fbe26b6ed | BYTE_MATCH | B10 |
| 17 | `docs/DESIGN_SYSTEM.md` | CapeWise Design System Specification | HEAD_MATCH | e7d359b63ad80d07b1ea0ba2565289967c27f647de0b896d5910a419b1aba13f | BYTE_MATCH | B1 |
| 18 | `docs/DOCUMENTATION_MAP.md` | Documentation Source-of-Truth Map | HEAD_MATCH | d827a197d207e1e21727aeb09d97efd759951e06c84ce7108e04d21254e45b9c | BYTE_MATCH | B1 |
| 19 | `docs/GIS_DATA_GOVERNANCE.md` | Geospatial Data Contracts, Sources and Governance | HEAD_MATCH | 3399872eef5494234d1bc7f4d359379ea66538e74e9a704762684b221c488132 | BYTE_MATCH | B5 |
| 20 | `docs/IMPLEMENTATION_HANDOFF.md` | AI Coding-Agent Documentation Reconciliation Task | HEAD_MATCH | c837911983ce1624307521856d8bfcb0640eb478b94842ccb4e6a5c1819c326e | BYTE_MATCH | B1 |
| 21 | `docs/OBSERVABILITY.md` | Observability, Product Metrics and Data-Cost Governance | HEAD_MATCH | fb696be4d48acc0e319709c9639600dcdfdb29b26a43691824383518a22ea128 | BYTE_MATCH | B10 |
| 22 | `docs/OPERATIONS.md` | Environments, Deployment and Operations | HEAD_MATCH | 6282195a10e7e5541be41276e6973e7fa5c396ae2b944316fcb1458fd167407a | BYTE_MATCH | B10 |
| 23 | `docs/PRODUCT.md` | Product Definition and Scope | HEAD_MATCH | 979a432e065e3a244f7705b2acb897a6e7eeda213ddb2157349edb36bb837ec9 | BYTE_MATCH | B1 |
| 24 | `docs/README.md` | `docs/` — Documentation Index | HEAD_MATCH | 190170baa8524e159415d37ddd6f9be2ab089018a9f5fb817c00e72cbed8a10c | BYTE_MATCH | B1 |
| 25 | `docs/REPORTING_AND_PROVENANCE.md` | Dossier Generation, Evidence Manifest and Verification | HEAD_MATCH | 4b3beda92fa22525d3b9dc6314377d7dea564291851493a276b1c8f727960edc | BYTE_MATCH | B1 |
| 26 | `docs/REQUIREMENTS.md` | CapeWise Requirements Register | HEAD_MATCH | a5285d2552e83d46f5e2ba577de0102bb1c31e4c61c51a63f11db1536c02d535 | BYTE_MATCH | B1 |
| 27 | `docs/SECURITY.md` | Security, Privacy and Trust Model | HEAD_MATCH | 848df3edd92f3612f50ab57d33a05ebb47e3ba84af9c4108c0275beb3c17594a | BYTE_MATCH | B1 |
| 28 | `docs/SOURCE_REGISTER.md` | Source Register and Reference Hierarchy | HEAD_MATCH | 70e818589a41bf71755866c92759b2eb9b1319a0df5cd18a33526f769cad30db | BYTE_MATCH | B5 |
| 29 | `docs/TESTING.md` | Verification and Quality Engineering | HEAD_MATCH | 0495d75c7f6c7de9b9e1f21ccca47cef713ea088bba4040885f3e2ac9113c665 | BYTE_MATCH | B10 |
| 30 | `docs/agent/agent-capability-matrix.md` | Agent Capability Matrix — CapeWise | HEAD_MATCH | e517a591e9084922879400c855688d03f4c3004d8c0e991bea94199afb20336a | BYTE_MATCH | B9 |
| 31 | `docs/agent/agents/docs-writer.md` | No top-level heading | HEAD_MATCH | c13b41d57aa675b40999424caace8c16779e63bb61b7f3e6ba56238fa64f76bc | BYTE_MATCH | B9 |
| 32 | `docs/agent/mcp-tool-inventory.md` | MCP Tool Inventory — CapeWise Codebase | HEAD_MATCH | 3dbf465f3a7ecb84686b0d59a24d3c6ef3ef8dc5b2067bc5429ddf55e512273f | BYTE_MATCH | B9 |
| 33 | `docs/ai/gemini-integration.md` | CapeWise Urban Property Intelligence — Gemini / AI Integration Contract | HEAD_MATCH | 53d7f365ff958f41338e538eb56baedaa30a5cb70f148d621d288fcdb056e917 | BYTE_MATCH | B9 |
| 34 | `docs/ai/known-limitations.md` | CapeWise Platform Known Limitations & Operational Boundaries | HEAD_MATCH | 250be9c1ed4e12978a798669b8648d758cd5ca6d0635278bb85ef3e9f9ca792c | BYTE_MATCH | B9 |
| 35 | `docs/ai/overlay-architecture.md` | CapeWise Canonical Overlay Architecture Specification | HEAD_MATCH | c4f77ba49706fff02a9b430b293617c687e140aedc93c617bf3a53c501b29a35 | BYTE_MATCH | B9 |
| 36 | `docs/ai/spatial-compliance-matrix.md` | Spatial compliance matrix — CapeWise full-feature recovery | HEAD_MATCH | fc8582f3326b4def5925d07e9a4d9cef5fad7c6f073879285ad9ab96bce0febd | BYTE_MATCH | B9 |
| 37 | `docs/ai/statutory-boundary-matrix.md` | Statutory boundary matrix — CapeWise full-feature recovery | HEAD_MATCH | a12ff78a8c65e328fe8099d3ffaed0e6a127f11c49fca1266a689cfde64677dc | BYTE_MATCH | B9 |
| 38 | `docs/architecture/capewise-gev-integration.md` | CapeWise × GEV Integration Design | HEAD_MATCH | 1aab7ee35b3df43fa35bfeb5f6449d2fadcbb16307a93a225933869938b3cc13 | BYTE_MATCH | B2 |
| 39 | `docs/architecture/carto-strategy.md` | CARTO Integration & Portability Strategy | HEAD_MATCH | febf6e58d28608db8bf9d31e00160198e23694fc6ea22a6477adf1a6d4e5c894 | BYTE_MATCH | B2 |
| 40 | `docs/architecture/cpto-strategic-recommendations.md` | CapeWise Executive Strategic Briefing & CPTO Recommendations | HEAD_MATCH | c702058db47b60423f3366643d8c62596f5116cd6e823906846ea420a4552164 | BYTE_MATCH | B2 |
| 41 | `docs/architecture/data-fabric.md` | CapeWise Spatial Data Fabric Architecture | HEAD_MATCH | e96af1f5f50da11307b245aab36f8fae78d2c6475aa9fc37c385430ba9c01e0b | BYTE_MATCH | B2 |
| 42 | `docs/architecture/data-source-inventory.md` | Data Source Inventory — CapeWise Codebase | HEAD_MATCH | 7beef3bc189ec421d34fa7be3caea9504c703c7c58038cde755e7d70d1552403 | BYTE_MATCH | B2 |
| 43 | `docs/architecture/earth-engine-strategy.md` | CapeWise Earth Observation Strategy (STAC-First + Swappable GEE) | HEAD_MATCH | bfa9aea6efefd6dd21bdfab0af73313b8a7b88b1809665c643ecc9940d8d727c | BYTE_MATCH | B2 |
| 44 | `docs/architecture/gods-eye-view-capability-matrix.md` | God's Eye View — Capability Matrix (Cross-Repository Architectural Assessment) | HEAD_MATCH | 0596bb41eca5b4ec03b661f18d315c992c10cbae5312bb9be3ab3f2cad361909 | BYTE_MATCH | B2 |
| 45 | `docs/architecture/hero-unified-canvas.md` | Unified Hero Canvas Architecture | HEAD_MATCH | 7b5567776cb428ed5ffe81c71dc92fa7a12eed7334781d14e3ff9ed968ab2486 | BYTE_MATCH | B2 |
| 46 | `docs/architecture/mcp-spatial-tools.md` | CapeWise MCP Spatial Tools Specification | HEAD_MATCH | cce3eb5a63211b0f384e49394d4d5396242c3bf123d46d9c86853a5468c906a9 | BYTE_MATCH | B2 |
| 47 | `docs/architecture/osint-strategy.md` | CapeWise OSINT Strategy (Lawful Public-Source Intelligence) | HEAD_MATCH | 1fc316d349f068c3477f09fafbe23270142524d3626727b3c99f718ff64bd0d7 | BYTE_MATCH | B2 |
| 48 | `docs/architecture/provenance-model.md` | CapeWise Evidence & Provenance Model | HEAD_MATCH | f1913bb11aa62fee4b5885ed4ea65d0f81cf1e84beaac4ed471e5edc9e7143a0 | BYTE_MATCH | B2 |
| 49 | `docs/architecture/service-boundaries.md` | Service Boundaries & API Contracts (Historical Conceptual Proposal) | HEAD_MATCH | 75726bd0cd4267f8d44da39b8698579f41a0b8a6ffa497a2e5c4d9e1df1b485a | BYTE_MATCH | B2 |
| 50 | `docs/architecture/spatial-intelligence-architecture.md` | CapeWise Spatial Intelligence Architecture | WORKTREE_DIFFERS_FROM_HEAD | 57f6164d27a7f390a1411db33b1a839e72e0ff627c51873e1eaf58dbaa43ea6f | BYTE_MISMATCH | B2 |
| 51 | `docs/architecture/system-overview.md` | System Overview: Cape Town Urban Property Intelligence (Historical Conceptual Proposal) | HEAD_MATCH | b2b9b97577797b3a3104f75fe80fe42bc86cb3fc1e349ce2ddffe7e41c55c79b | BYTE_MATCH | B2 |
| 52 | `docs/audits/ARCHITECTURE_RISKS.md` | Architecture Risks — 2026-10-14 | WORKTREE_DIFFERS_FROM_HEAD | a22ef1b013b501df09358783d9695cdbbbc27ca97ae41730815e13d337fdeca1 | BYTE_MISMATCH | B12 |
| 53 | `docs/audits/AUDIT-2026-10-DOCUMENT-OWNERSHIP.md` | AUDIT-2026-10 — Document Ownership Register | HEAD_MATCH | 3b681f05c5438bfec5289e93b1b90d22090abe1e9bf2d23f492f4b7e1adb328b | BYTE_MISMATCH | B12 |
| 54 | `docs/audits/AUDIT-2026-10-EXECUTION-LEDGER.md` | AUDIT-2026-10 — Execution Ledger | WORKTREE_DIFFERS_FROM_HEAD | 2d9538afc2bd446feb69b4ac17e2c86c2b7b0e2e9768acf2024333b53c8e7451 | BYTE_MISMATCH | B12 |
| 55 | `docs/audits/AUDIT-2026-10-PROTECTED-CHANGE-PROPOSALS.md` | Protected-change proposals — awaiting owner approval | HEAD_MATCH | 6196c7c8b215c6c3b6a316427220a97bfa3d53913e4b9131a951195e8a3bba66 | BYTE_MISMATCH | B12 |
| 56 | `docs/audits/AUDIT-2026-10-SESSION-HANDOFF.md` | AUDIT-2026-10 — Session Handoff | WORKTREE_DIFFERS_FROM_HEAD | 84b7b0ecfb66e40cd2278617346d03b505ff4eaf05aa8c21c9c87b2c61dcfbe6 | BYTE_MISMATCH | B12 |
| 57 | `docs/audits/CURRENT_STATE_AUDIT.md` | Current State Audit — 2026-10-12 | WORKTREE_DIFFERS_FROM_HEAD | 9521c21e4b3495fcd96f84bcff9efd99e859468a6635d0965fa8c17b992a436e | BYTE_MISMATCH | B12 |
| 58 | `docs/audits/DOCUMENTATION_CLEANUP_REPORT.md` | CapeWise Documentation Refactoring & Reconciliation Report | HEAD_MATCH | 27b8cdbe5c27241b50a156aba26664bf1e27965fc15f95f11c7e0175cf2dfe70 | BYTE_MATCH | B12 |
| 59 | `docs/audits/DOCUMENTATION_GAP_ANALYSIS.md` | Documentation Gap Analysis — 2026-10-09 | HEAD_MATCH | 1f1a2be61c77df6f32c33a810073b79f3142550ca8d8e0beb148c7dc63fadf37 | BYTE_MATCH | B12 |
| 60 | `docs/audits/DOCUMENTATION_INTEGRATION_REPORT.md` | Documentation Integration Report — 2026-10-09 | WORKTREE_DIFFERS_FROM_HEAD | 51019bb83f88bb00b0394f3b0ae166441dd91b141cb44871a6bb30c353e492ab | BYTE_MISMATCH | B12 |
| 61 | `docs/audits/DOCUMENTATION_RECONCILIATION_MATRIX.md` | Documentation Reconciliation Matrix | HEAD_MATCH | eb41d7197226f83ef31417187b8a5a13951891d56d30018b04e4ea78dc85a91a | BYTE_MATCH | B12 |
| 62 | `docs/audits/DOCUMENTATION_SOURCE_INVENTORY.md` | Documentation Source Inventory & Repository Classification | HEAD_MATCH | 7ae570279c1893c9d348b0022439488aef3ca17c1831370d53921d1098ad20fe | BYTE_MATCH | B12 |
| 63 | `docs/audits/IMPLEMENTATION_VERIFICATION_MATRIX.md` | Implementation Verification Matrix — 2026-10-12 | WORKTREE_DIFFERS_FROM_HEAD | 146ea26189009c2db1a39eadb64009991ff2b87f9d1bf6ed384de3786900751f | BYTE_MISMATCH | B12 |
| 64 | `docs/azure-storage/architecture.md` | Azure Storage Architecture (CapeWise offload) | HEAD_MATCH | f1e451f3f7e02f882529f5612949978af424d0abbc41df97c2c4db49c8d48566 | BYTE_MATCH | B10 |
| 65 | `docs/azure-storage/migration.md` | Azure Storage Migration — Plan & Status (CapeWise) | HEAD_MATCH | 9c6e2741c76b498fa884a12b98d91d761b69320485f819255c1ee9d330d7a55c | BYTE_MATCH | B10 |
| 66 | `docs/competitive/competitive-landscape.md` | South Africa & Cape Town Property Intelligence — Competitive Landscape | HEAD_MATCH | 7137cad6b2a0c232c555e093346a417406b7077c6f8d1b776e758b62234a0f60 | BYTE_MATCH | B6 |
| 67 | `docs/competitive/competitive-matrix.md` | South Africa Property Intelligence — Feature & Capability Matrix | HEAD_MATCH | 18e2d0f1646c4c8495b961a0efbec51e11543f8b3258edbe909c9fd64e2db123 | BYTE_MATCH | B6 |
| 68 | `docs/data/gods-eye-view-provider-registry.md` | God's Eye View & CapeWise Provider Registry | WORKTREE_DIFFERS_FROM_HEAD | 1193603d8932c3e223873e708f557674602db23166ac936406453f38e17de8c9 | BYTE_MISMATCH | B5 |
| 69 | `docs/decisions/ADR-001-identity-and-tenancy.md` | ADR-001: Identity and Tenant Authorization Authority | HEAD_MATCH | 757733da157d4cd164b22b96361b57fca1e091ef54f6a48e02345097384e1957 | BYTE_MATCH | B2 |
| 70 | `docs/decisions/ADR-0017-permitwise-modular-architecture.md` | ADR-0017: PermitWise Internal Domain Module vs Microservices Rewrite | HEAD_MATCH | 240376477703a2495cc6097ca31a5917429fa6627ba443a791395efd985578a3 | BYTE_MATCH | B3 |
| 71 | `docs/decisions/ADR-002-spatial-coordinate-contract.md` | ADR-002: Spatial Coordinate and Metric Computation Contract | HEAD_MATCH | 71f89bd8e40a5fc51c8a4c88dace46dda045b2241b463b5626a4d22235225406 | BYTE_MATCH | B2 |
| 72 | `docs/decisions/ADR-0023-audit-first-documentation-governance.md` | ADR-0023: Audit-First Documentation Governance & Single Source of Truth | HEAD_MATCH | 7aab0f07d40dea0f62d9fd4db3e72b0c210bc744d10d1f52f103149c7a3128f5 | BYTE_MATCH | B3 |
| 73 | `docs/decisions/ADR-003-report-artifacts.md` | ADR-003: Report Evidence Manifest and Verification Scheme | HEAD_MATCH | ee8c475aea852d9ad6c79402b21caaaeeac925abd7289e8be1c13e3dc6a480e9 | BYTE_MATCH | B2 |
| 74 | `docs/decisions/ADR-004-commercial-ledger.md` | ADR-004: Commercial Purchase, Entitlement and Usage Ledger | HEAD_MATCH | 16fc66f3f748b5e62766921f1c249380fd76c87c1b94f9775a47a0b7c7c58dd1 | BYTE_MATCH | B2 |
| 75 | `docs/decisions/ADR-005-deal-workflow-and-activity-atomicity.md` | ADR-005: Deal workflow and activity atomicity | HEAD_MATCH | 95a48433b650d79117ea81376b07bb2f586994f605a2e31153c085f010e6afd9 | BYTE_MATCH | B2 |
| 76 | `docs/decisions/ADR-008-persistent-webgl-cinematic-landing.md` | ADR-008: Persistent WebGL Canvas & AWS Terrarium DEM for Cinematic Landing | HEAD_MATCH | e51d0b04045b789dfa1b122c0b926ff5a98751d2610f6d6aa8655ef6ea7e1d4c | BYTE_MATCH | B2 |
| 77 | `docs/decisions/README.md` | Architecture Decision Records | HEAD_MATCH | 8890566935f4e6d04638afee817469d79710b89d559f3f79e777f6454df9e2a3 | BYTE_MATCH | B2 |
| 78 | `docs/engineering/AI-AGENT-GOVERNANCE.md` | AI Agent Governance | HEAD_MATCH | 797bcc1b5daa519d89cc44e03e9c0853c55135509f71492098d8f3c4af2d0423 | BYTE_MATCH | B4 |
| 79 | `docs/engineering/AI-INSTRUCTIONS-ARCHITECTURE.md` | AI Instructions Architecture | HEAD_MATCH | 54b169c859923906177b4d37b21eddd401c45fdf389ed123d7fc3e902965fd9b | BYTE_MATCH | B4 |
| 80 | `docs/engineering/DECISION-RECORDS.md` | Interview Decision Records (`QDR-*`) | WORKTREE_DIFFERS_FROM_HEAD | cad2b427f7c60de7e00048b44a5367d072b3d2cc0d1b2fdf2dc8621a4d18bd0f | BYTE_MISMATCH | B4 |
| 81 | `docs/engineering/ENGINEERING-CHECKLIST.md` | Engineering Checklist | HEAD_MATCH | 13b85c4ba82fc7153863227e0767ca10e24d729aebb2bdc90fe70d8db8fa278e | BYTE_MATCH | B4 |
| 82 | `docs/engineering/FRONTEND_APPLICATION_INTELLIGENCE.md` | FRONTEND_APPLICATION_INTELLIGENCE | HEAD_MATCH | 8c5a0b182aeaa7fe0fd44685ba953ff240edcb1f9e610ebe08f2a50d53943ffc | BYTE_MATCH | B4 |
| 83 | `docs/engineering/INTERACTIVE_DECISION_PROTOCOL.md` | CapeWise Interactive Decision Protocol | HEAD_MATCH | 08201a7ffa5babce01c9fc5751e3025898bcc4cb47aa1525b12057cf2240db44 | BYTE_MATCH | B4 |
| 84 | `docs/engineering/SECURITY_AND_GIT_GATES.md` | CapeWise Security, Secrets, and Git Safety Protocol | HEAD_MATCH | 2630ce6878b100e1496c227d3ad2f3661eef612cad6118f1b94d892694ac1e39 | BYTE_MATCH | B4 |
| 85 | `docs/engineering/domains/agent-core.md` | Agent Core Contracts | HEAD_MATCH | bd377460cb4dc2138c69044b4b30bc0b96792453c4bed6ff95fbbcafb56612b0 | BYTE_MATCH | B9 |
| 86 | `docs/engineering/domains/cloud-and-deployment.md` | Cloud and Deployment | HEAD_MATCH | 7050a1fa0b1136e55e94d3751da7fbde1f2e0b6613b5d9b9d0ce00e8fc906f3d | BYTE_MATCH | B10 |
| 87 | `docs/engineering/domains/design-tokens.md` | Design System and Token Contract | HEAD_MATCH | 86a161739668aff04a6da0113d1f3ab73cd39f4a306f950dacc23cee1fb641fb | BYTE_MATCH | B4 |
| 88 | `docs/engineering/domains/documentation-headers.md` | Documentation Headers | HEAD_MATCH | 3ef353a32dc28c3a4cdfc6e24a0309bd1b39ba9a8ddcee1223b2a58160d87264 | BYTE_MATCH | B4 |
| 89 | `docs/engineering/domains/git-and-ci.md` | Branching and Merge Gate | HEAD_MATCH | bfd5839cbc7702bce04a493098f5d438363dc838321e1061f7999e44d0458f92 | BYTE_MATCH | B4 |
| 90 | `docs/engineering/domains/municipal-valuation.md` | CoCT Valuation Tiers and Rate Formulas | HEAD_MATCH | af3f56c421fdfd374b7ff4417747774a74e7f378f91f7edc7e70f9214c7e3527 | BYTE_MATCH | B6 |
| 91 | `docs/engineering/domains/scripts-and-tooling.md` | Scripts & Tooling Inventory | HEAD_MATCH | 2d647ea9be728e726eea440ca04395d6e29f95e1cd2705751d04181d1d1622ce | BYTE_MATCH | B4 |
| 92 | `docs/engineering/domains/spatial-and-projections.md` | Spatial Invariants (CapeWise) | HEAD_MATCH | 8c31c76781e5450d04ce0ca0420754bceba8b8946f8c89ac1d6adaa4f4d145f3 | BYTE_MATCH | B5 |
| 93 | `docs/engineering/domains/tenancy-and-authorization.md` | Tenancy, Roles, and Map Preferences | HEAD_MATCH | 221cafca85ff9a84b2b231aec26b05816ff5c48f42721d851686e73a232a338a | BYTE_MATCH | B4 |
| 94 | `docs/features/COM-01-billing-entitlements.md` | COM-01 / COM-02: Billing, Entitlements and Usage Metering | WORKTREE_DIFFERS_FROM_HEAD | 096d1b01bca167aec380019ad439490dedf9c400f1964e3ee1f1cc27ba0e9164 | BYTE_MISMATCH | B11 |
| 95 | `docs/features/REV-01-due-diligence-dossier.md` | REV-01: Evidence-Sealed Property Due-Diligence Dossier | WORKTREE_DIFFERS_FROM_HEAD | e0836c94168bc4afb93fedb17e44db71639f466dc29da62d535053f85ae21c45 | BYTE_MISMATCH | B11 |
| 96 | `docs/features/administration/FEAT-ADM-001-route-authorization-parity.md` | FEAT-ADM-001 — Express API Route Authorization Parity & Security Hardening | WORKTREE_DIFFERS_FROM_HEAD | d8ac2cd72e314157c62b1e28d5bb1896a1b51ac6c1471af143cb43bc9ca00628 | BYTE_MISMATCH | B11 |
| 97 | `docs/features/administration/FEAT-ADM-002-tenant-invite-workflow.md` | FEAT-ADM-002 — Multi-Seat Tenant Organization Invitations & Atomic Redemption | WORKTREE_DIFFERS_FROM_HEAD | 0b6f0cbbe43246bf1870ef70123ba0709d5ee7ba30f74cb81809f650d8a8a546 | BYTE_MISMATCH | B11 |
| 98 | `docs/features/ai-agent/FEAT-AI-001-spatial-planner-agent.md` | FEAT-AI-001 — Autonomous Spatial Planner Agent (Gemini SSE) | WORKTREE_DIFFERS_FROM_HEAD | 7cef703150847dae88fec1c53d5d6882b53381f4c1e53412333ef5478852bfc7 | BYTE_MISMATCH | B11 |
| 99 | `docs/features/collaboration/FEAT-COLL-001-deals-pipeline-crm.md` | FEAT-COLL-001 — Institutional Deals Pipeline & Due Diligence Workspaces | WORKTREE_DIFFERS_FROM_HEAD | e05e034403623da73c2de4d6ce57910c4f7e6a1db2af527a86edc9f267b3e7d5 | BYTE_MISMATCH | B11 |
| 100 | `docs/features/commercial/FEAT-COMM-001-subscription-entitlement-gateway.md` | FEAT-COMM-001 — Commercial Subscription, Payment & Entitlement Gateway | WORKTREE_DIFFERS_FROM_HEAD | 87f3d9edfd2cc823dffa8aea5ef1443e31160edc81100dd5a8deb2b4fbaff0c3 | BYTE_MISMATCH | B11 |
| 101 | `docs/features/commercial/FEAT-COMM-002-pay-per-export-checkout.md` | FEAT-COMM-002 — R200 agent planning/source brief and deferred transactional checkout | WORKTREE_DIFFERS_FROM_HEAD | dfd7542a2679eee5e3ceb5e4086b011f992a8b127cc4a3d1e6f40ad216542f03 | BYTE_MISMATCH | B11 |
| 102 | `docs/features/commercial/FEAT-COMM-003-white-label-branded-reports.md` | FEAT-COMM-003 — White-Label & Branded Corporate Reports | WORKTREE_DIFFERS_FROM_HEAD | bbe23972b1a123d47abefd22d4e868ac850ffe35d7bed1e0a318c29e0541fee4 | BYTE_MISMATCH | B11 |
| 103 | `docs/features/data-platform/FEAT-DATA-001-offline-cadastre-vector-pipeline.md` | FEAT-DATA-001 — Offline Provincial Cadastre & Web Worker Hydration Engine | WORKTREE_DIFFERS_FROM_HEAD | b36f4c9bb6c3165a3b6fdcebab4f5edcbd04df3da3202ab30c3a0c2b14a8b550 | BYTE_MISMATCH | B11 |
| 104 | `docs/features/developer-platform/FEAT-DEV-001-outbound-mcp-server.md` | FEAT-DEV-001 — Outbound Model Context Protocol (MCP) Server | WORKTREE_DIFFERS_FROM_HEAD | c09facd5a3508bd3eb71e9053d3b97fe7a9e6e4520bcec2467188ee7c0267865 | BYTE_MISMATCH | B11 |
| 105 | `docs/features/enterprise/FEAT-ENT-001-immutable-audit-logging.md` | FEAT-ENT-001 — Immutable Audit Logging & Tenancy Governance | WORKTREE_DIFFERS_FROM_HEAD | c4f8e159bf5b7481127bb1039c8d928a5f19943b563e7539550eab3ed949fbeb | BYTE_MISMATCH | B11 |
| 106 | `docs/features/future-research/FEAT-RES-001-sub-meter-satellite-change-detection.md` | FEAT-RES-001 — Sub-Meter Satellite Change Detection | WORKTREE_DIFFERS_FROM_HEAD | 98834eb268f9f9dda46415db7e89a19498dc4842eb724a1a132d7bd328922c16 | BYTE_MISMATCH | B11 |
| 107 | `docs/features/future-research/FEAT-RES-002-deeds-office-e-lodgement-integration.md` | FEAT-RES-002 — Deeds Office Electronic Lodgement Integration | WORKTREE_DIFFERS_FROM_HEAD | b5a024daff2789580dd7d8a9d55e166f663fe8456d99dae81e27d43f5623ea64 | BYTE_MISMATCH | B11 |
| 108 | `docs/features/future-research/FEAT-RES-003-synthetic-property-yield-underwriting.md` | FEAT-RES-003 — Synthetic Property Yield Underwriting Engine | WORKTREE_DIFFERS_FROM_HEAD | c68cb500ebd0d5226171687e10efad914da7317f68cfc34c6e896074069b8dd0 | BYTE_MISMATCH | B11 |
| 109 | `docs/features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md` | FEAT-PERM-001 — Land Use Permitting & Zoning Feasibility Screener | WORKTREE_DIFFERS_FROM_HEAD | e5b4a0d6c11f9e4b31b0d9047324728548c20af30357ab284943288722739d88 | BYTE_MISMATCH | B3 |
| 110 | `docs/features/permitwise/FEAT-PERM-002-departure-risk-engine.md` | FEAT-PERM-002 — Planning Departure Risk Scoring Engine & Statutory Blocker Gates | WORKTREE_DIFFERS_FROM_HEAD | 84cd6b645daecd6f03e8db751d1d75a80078287d465231614e13e56b7f54d4df | BYTE_MISMATCH | B3 |
| 111 | `docs/features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md` | FEAT-PERM-003 — Development Opportunity Matrix & Assembly Feasibility Engine | WORKTREE_DIFFERS_FROM_HEAD | 779c78d1b514771c6048500e6915e8524a5161c775e3596c34a3142093d85f99 | BYTE_MISMATCH | B3 |
| 112 | `docs/features/permitwise/FEAT-PERM-004-immutable-feasibility-dossier.md` | FEAT-PERM-004 — Cryptographically Sealed Feasibility Dossier PDF Export | WORKTREE_DIFFERS_FROM_HEAD | 63d63933ab9beebfc4e00664d2fc011ed084670d8796423231d17f066f1f4de9 | BYTE_MISMATCH | B3 |
| 113 | `docs/features/planning-zoning/FEAT-PLAN-001-dms2015-3d-massing-extrusion.md` | FEAT-PLAN-001 — DMS 2015 3D Envelope & Massing Extrusion Engine | WORKTREE_DIFFERS_FROM_HEAD | 307f9455498cb43272c816bdb21ffc3dcac8bf36d399eafddccae4e1b3da65e5 | BYTE_MISMATCH | B11 |
| 114 | `docs/features/planning-zoning/FEAT-PLAN-002-heritage-overlay-screener.md` | FEAT-PLAN-002 — Heritage Protection Overlay (HPOZ) & Section 34 Screener | WORKTREE_DIFFERS_FROM_HEAD | 258d75605e5590393de094304ec54257c1ee2c5f7e897ec508fab299c4293ddc | BYTE_MISMATCH | B11 |
| 115 | `docs/features/property-intelligence/FEAT-PROP-001-sectional-title-disambiguation.md` | FEAT-PROP-001 — Sectional Title Unit Disambiguation & Scheme Register | WORKTREE_DIFFERS_FROM_HEAD | d0dfe67709ec5217d51cf481aa7f0f05f5c09e46a4d0ddb6b144abb1e8305150 | BYTE_MISMATCH | B11 |
| 116 | `docs/features/property-intelligence/FEAT-PROP-002-deeds-transfer-pipeline.md` | FEAT-PROP-002 — Registered Deeds Transfers & Price Velocity Tracker | WORKTREE_DIFFERS_FROM_HEAD | c2912bc0033590726c539e2b7aa980883aa549932d04afdda1228d3517673c8a | BYTE_MISMATCH | B11 |
| 117 | `docs/features/reports-evidence/FEAT-REP-001-due-diligence-dossier.md` | FEAT-REP-001 — Evidence-Sealed Property Due Diligence Dossier | WORKTREE_DIFFERS_FROM_HEAD | 95230f69cb50ac8d692e957ca6a0d7a47ba11a284a24bd022e39ada2a3ad58e1 | BYTE_MISMATCH | B11 |
| 118 | `docs/features/reports-evidence/FEAT-REP-002-cryptographic-report-sealing.md` | FEAT-REP-002 — Cryptographic Report Sealing & Public Verification Service | WORKTREE_DIFFERS_FROM_HEAD | 821e864a7a6c39d95e792ea10f4d2d6cea6125245cd6900a996048ad356e6580 | BYTE_MISMATCH | B11 |
| 119 | `docs/features/spatial-analysis/FEAT-SPAT-001-site-assembly-studio.md` | FEAT-SPAT-001 — Multi-Parcel Site Assembly & Consolidation Studio | WORKTREE_DIFFERS_FROM_HEAD | a81177027e7edc5af15bae3168b35f26cc0d5aadf7725e5bdae03dad2da86d0a | BYTE_MISMATCH | B11 |
| 120 | `docs/features/spatial-analysis/FEAT-SPAT-002-environmental-hazard-screening.md` | FEAT-SPAT-002 — Environmental Hazard & Climate Screener | WORKTREE_DIFFERS_FROM_HEAD | 31e7bbb7fce84a27179531217dcce741d3ea4aa91513390294d0c9d45d860a46 | BYTE_MISMATCH | B11 |
| 121 | `docs/features/valuation/FEAT-VAL-001-statutory-rates-objection-pack.md` | FEAT-VAL-001 — GV2025 Statutory Rates Revaluation & Objection Pack | WORKTREE_DIFFERS_FROM_HEAD | 611dcfebb9352b1e8abc102333404356d7185b9269a528c5ff108b0661a08cb5 | BYTE_MISMATCH | B11 |
| 122 | `docs/features/valuation/FEAT-VAL-002-automated-valuation-cma.md` | FEAT-VAL-002 — Verified Spatial Comparative Market Analysis & AVM | WORKTREE_DIFFERS_FROM_HEAD | 0f08476517ee5b44edd6366f7e0622abd10ce2874955a7a4355e2f26904b9ff4 | BYTE_MISMATCH | B11 |
| 123 | `docs/gis/gee-architecture.md` | Google Earth Engine Architecture — CapeWise | HEAD_MATCH | 7abcf27264366a50f027858ff0bc4e861d00a15ddd00516d287146344b70b9dc | BYTE_MATCH | B5 |
| 124 | `docs/gis/map-centric-workflow-audit.md` | Map-Centric GIS Workflow Audit & Strategic Roadmap | HEAD_MATCH | 29067ee69e61c526f14b7af8eaf86d72267d421ac8a164e9d343bfdc9a98a92c | BYTE_MATCH | B5 |
| 125 | `docs/gis/postgis.md` | PostGIS Spatial Database Architecture | HEAD_MATCH | 6c2652f19bfd153a260cec490c8f662dc5c838de5016d692dfc3fe258364ae4e | BYTE_MATCH | B5 |
| 126 | `docs/gis/vector-tiles.md` | Vector Tile Rendering & Pipeline Specification | HEAD_MATCH | 32f9b61030d895e8aeb070a480495e1bdb3f6f0c691e36a5548d86738e20462c | BYTE_MATCH | B5 |
| 127 | `docs/notebooklm/BUNDLES/README.md` | Bundle index (deferred materialization — spec-compliant fallback) | HEAD_MATCH | ae627552dd2b647633a9cd7abc9ad15ddde58b118a3101e56bc318770b028b00 | BYTE_MISMATCH | B12 |
| 128 | `docs/notebooklm/SOURCE_MANIFEST.md` | NotebookLM Source Manifest — CapeWise curated corpus | WORKTREE_DIFFERS_FROM_HEAD | 4cd7775ee2926f3c929c1f8c47477a333e61d483fb2b3b2be82f1a43cacb61af | BYTE_MISMATCH | B12 |
| 129 | `docs/notebooklm/SOURCE_PROVENANCE.md` | Source Provenance — AUDIT-2026-10 curated corpus | SELF_REFERENCE_NOT_CERTIFIED | SELF_REFERENCE_NOT_CERTIFIED | BYTE_MISMATCH | B12 |
| 130 | `docs/notebooklm/UPLOAD_PLAYBOOK.md` | Upload Playbook — CapeWise master notebook | WORKTREE_DIFFERS_FROM_HEAD | 498605043e510ea43b7ab2dfe92e430c8f41cad4155f8f00a9a5af9a759e00de | BYTE_MISMATCH | B12 |
| 131 | `docs/notebooklm/VALIDATION_QUESTIONS.md` | Validation questions — run after upload, expect the cited basis | HEAD_MATCH | 99cf6b74e6657209798fb23b7d6672bb785ca09c790cdcfb3918c9061835e5d6 | BYTE_MISMATCH | B12 |
| 132 | `docs/operations/diagnostic-panel.md` | Real-Time Spatial Diagnostics & Health Checker Panel | HEAD_MATCH | 41e0b6c866178bb84e5b5d03f9df9d0b71ba3d7e7fe45b5ba179fadc808583a7 | BYTE_MATCH | B10 |
| 133 | `docs/operations/error-tracking.md` | Front-End Error Interception & Centralized Logging Specification | HEAD_MATCH | 80541d490d04427459e1f99a250669e7bdcaf9718ad76975531c2679dfa28fac | BYTE_MATCH | B10 |
| 134 | `docs/operations/planning-runbook.md` | Urban Planning Intelligence — Operations Runbook | HEAD_MATCH | 86d48ee794aea9dfdc58de6b0bc5426b2e89aba0acfb12b96de0504efde83eff | BYTE_MATCH | B10 |
| 135 | `docs/performance/00-EXECUTIVE-SUMMARY.md` | 00 · Executive Summary — Site-Wide Quality & Performance Remediation | HEAD_MATCH | 83a109c467e9cfcd2c73182afc449e98ceffe2d2963c25a92486e5982832e405 | BYTE_MATCH | B10 |
| 136 | `docs/performance/01-ROUTE-INVENTORY.md` | 01 · Route Inventory | HEAD_MATCH | c6e48c24628a4bf04544dd90efe4a793937eed9044dd30171c0c233bc42472ec | BYTE_MATCH | B10 |
| 137 | `docs/performance/02-BUNDLE-ANALYSIS.md` | 02 · Bundle Analysis | HEAD_MATCH | 1e260c17d725bc42b00077247641e02de5873b61eddee6831abcebe82fcf2fd8 | BYTE_MATCH | B10 |
| 138 | `docs/performance/03-ACCESSIBILITY-AUDIT.md` | 03 · Accessibility Audit — WCAG 2.2 AA | HEAD_MATCH | 2ec6230046f0717aae97eadca5676691cfa0af5a0c25188067f85e34263c5904 | BYTE_MATCH | B10 |
| 139 | `docs/performance/06-PERFORMANCE-FINDINGS.md` | 06 · Performance Findings | HEAD_MATCH | 8f7b07b535bd4da0916e83b919ec0e7a920611b4191ed1f6176891fa2c7fd0f2 | BYTE_MATCH | B10 |
| 140 | `docs/performance/07-PERFORMANCE-BUDGET.md` | 07 · Performance Budget | HEAD_MATCH | 88cefb4a78dabc7c4da7c640063490e4b3e54c6628e1a064f8374d187ebb604a | BYTE_MATCH | B10 |
| 141 | `docs/performance/08-LIGHTHOUSE-BASELINE.md` | 08 · Lighthouse Baseline | HEAD_MATCH | ec0fd750421448bc4908a6b6d7615cf2ec5dceb2df23422619440d4642b0c251 | BYTE_MATCH | B10 |
| 142 | `docs/performance/10-LIGHTHOUSE-AFTER.md` | 10 · Lighthouse After-Optimization Audit | HEAD_MATCH | 259fcd2de8ef10e6bac657876acaf9c58f5b62068504a0e836edbf1c73f3fded | BYTE_MATCH | B10 |
| 143 | `docs/performance/11-BEFORE-AFTER.md` | 11 · Before vs. After Optimization Scorecard | HEAD_MATCH | c9e73910e422c8efda397c269897f04a24fdad5bed61071e673ea14ba34a5ff1 | BYTE_MATCH | B10 |
| 144 | `docs/planning/00-PLANNING-INDEX.md` | CapeWise Product & Engineering Planning System | WORKTREE_DIFFERS_FROM_HEAD | 3cac31a648f637036cb3a2cbfd511a5e53d857aa17cdd854cae352720a5b65c4 | BYTE_MISMATCH | B11 |
| 145 | `docs/planning/01-EVIDENCE-AND-SOURCE-REGISTER.md` | Document 01 — Evidence & Source Register | WORKTREE_DIFFERS_FROM_HEAD | 5d90f26769346a4881fed31ae4ff807eb87b365b598fc3961625b9169c7c294f | BYTE_MISMATCH | B11 |
| 146 | `docs/planning/02-CURRENT-CAPABILITY-MATRIX.md` | Document 02 — Current Capability Matrix | WORKTREE_DIFFERS_FROM_HEAD | 5fcfad32cee4052099648740f6cd8e853e6f6067174596eb2076686ec16b1a2c | BYTE_MISMATCH | B11 |
| 147 | `docs/planning/03-FEATURE-PORTFOLIO.md` | Document 03 — Master Feature Portfolio | WORKTREE_DIFFERS_FROM_HEAD | 7031cef9f1b99525fd5a3ba57c483abf2fab6fef0f8f90ba84e9f327c1f1840d | BYTE_MISMATCH | B11 |
| 148 | `docs/planning/04-COMMERCIAL-FEATURE-PORTFOLIO.md` | Document 04 — Commercial Feature Portfolio | WORKTREE_DIFFERS_FROM_HEAD | 7dd71a0bb04ca602d629c9161b3169f89d0eefbf15b994ccfc02b0c9ea6f0d44 | BYTE_MISMATCH | B11 |
| 149 | `docs/planning/05-PRODUCT-BACKLOG.md` | Document 05 — Product Backlog | WORKTREE_DIFFERS_FROM_HEAD | 64eec6a60ffda36ac84524a8f7b9af352c9688243c6f6c4bb7e38acc608bea25 | BYTE_MISMATCH | B11 |
| 150 | `docs/planning/06-TECHNICAL-ENABLER-BACKLOG.md` | Document 06 — Technical Enabler Backlog | WORKTREE_DIFFERS_FROM_HEAD | d35320782b039547b83be016e5af408d91765734b088a786138f2c45545a26e7 | BYTE_MISMATCH | B11 |
| 151 | `docs/planning/07-RESEARCH-VALIDATION-BACKLOG.md` | Document 07 — Research & Validation Backlog | WORKTREE_DIFFERS_FROM_HEAD | aa0cc279f06fb4340c7a7f5a7f7cb1827f0703fd1264441fad24e7f23c843085 | BYTE_MISMATCH | B11 |
| 152 | `docs/planning/08-DATA-AND-LICENSING-BACKLOG.md` | Document 08 — Data & Licensing Backlog | WORKTREE_DIFFERS_FROM_HEAD | d0c04b13b7b9dcdbbd16bc9b0f3ace3558f8fab75fb1c658f90652734adf1efc | BYTE_MISMATCH | B11 |
| 153 | `docs/planning/09-DEPENDENCY-MAP.md` | Document 09 — System Dependency Map | WORKTREE_DIFFERS_FROM_HEAD | 0cc92a9c92702b5e4a7b201889cfdb63edd3520b49f70bf65a86df0c5ad477da | BYTE_MISMATCH | B11 |
| 154 | `docs/planning/10-DELIVERY-WAVES.md` | Document 10 — Delivery Waves Architecture | WORKTREE_DIFFERS_FROM_HEAD | 819935808ab749daa9b2e2ebd3023751ecd5dcb53611da9b702c09c3e7824439 | BYTE_MISMATCH | B11 |
| 155 | `docs/planning/11-RISK-ASSUMPTION-DECISION-REGISTER.md` | Document 11 — Risk, Assumption & Decision Register | WORKTREE_DIFFERS_FROM_HEAD | 8c93d063fd195f51c7f659ad9d389f24da5710d57a534433a12176487e7fdb2e | BYTE_MISMATCH | B11 |
| 156 | `docs/planning/12-QUALITY-GATES.md` | Document 12 — Quality Gates & Verification Standards | WORKTREE_DIFFERS_FROM_HEAD | f9cf3a35f2068318155a89f99c1048f6e8f4a71aadf187c2b47dfdcbc9b49f9c | BYTE_MISMATCH | B11 |
| 157 | `docs/planning/13-TRACEABILITY-MATRIX.md` | Document 13 — End-to-End Traceability Matrix | WORKTREE_DIFFERS_FROM_HEAD | bdd7a6efd22e992346aad841e2a6532e45724ce86019c7d4a81e2f2f0744b32b | BYTE_MISMATCH | B11 |
| 158 | `docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md` | Document 14 — Specification Update Register | WORKTREE_DIFFERS_FROM_HEAD | 478f1f44858e9e49d856fc54340bf8c0add4376723945f9491468478ae795e0e | BYTE_MISMATCH | B11 |
| 159 | `docs/planning/15-NEXT-WORK-QUEUE.md` | Document 15 — Next Work Queue | WORKTREE_DIFFERS_FROM_HEAD | 51002e59fa8f40b16c6b6de1cb389060d7d2f30a6ce2b1c7971ff9e856116014 | BYTE_MISMATCH | B11 |
| 160 | `docs/planning/AGENTS.md` | CapeWise Planning Instructions (`docs/planning/AGENTS.md`) | HEAD_MATCH | b99a71aa57a0dee382762bd55489a1770c618114da026beaccf79135091c0487 | BYTE_MATCH | B11 |
| 161 | `docs/planning/AGENT_TASK_PROTOCOL.md` | CapeWise Agent Task Protocol | HEAD_MATCH | c472ff232dc9d6bfe1778bd09a27e6a25bc56290acd3aeec72bddee49a0dfb08 | BYTE_MATCH | B11 |
| 162 | `docs/plans/DOCUMENTATION_RECONCILIATION_PLAN.md` | Documentation Reconciliation Plan — 2026-10-09 | HEAD_MATCH | c112745cf0dbed71578dcef1333a2b6bf347b017a2f734dec44ab0b7554b2ac8 | BYTE_MATCH | B11 |
| 163 | `docs/plans/PRIORITIZED_ENGINEERING_BACKLOG.md` | Prioritized Engineering Backlog — 2026-10-12 | HEAD_MATCH | a3a13f2a59b4342eca721318f41ddd82182a6e985b9e63c9a933597919e5ed57 | BYTE_MATCH | B11 |
| 164 | `docs/product/README.md` | CapeWise Product Documentation | HEAD_MATCH | d64a1792a504d3cdfb82421048ec0a9c21e031a6f334010b4b9e4295bfd36b4d | BYTE_MATCH | B11 |
| 165 | `docs/product/feature-registry.md` | CapeWise Feature Registry | HEAD_MATCH | c992d4d80cbf0ed39b8d63af40909591746cb4203ac1c10d41244269705789ee | BYTE_MATCH | B11 |
| 166 | `docs/product/features/README.md` | CapeWise Feature Specifications | HEAD_MATCH | 709a334a9a50cb851c80828e37d72757c6eb072e1b804ec1e2e40d97669623e2 | BYTE_MATCH | B11 |
| 167 | `docs/qa/comprehensive-webgis-qa-report.md` | CapeWise WebGIS Layer Rendering & Production-Readiness Comprehensive QA Report | HEAD_MATCH | 4f21288f2d1520d67422e541af6104c2a39b3be7935fe5d42a4d081ebb5c33c5 | BYTE_MATCH | B10 |
| 168 | `docs/qa/gods-eye-view-integration-qa.md` | God's Eye View & Spatial Intelligence Integration QA Matrix | HEAD_MATCH | e7f99fc0972a6219f598a21a808dd539177a1abd0f9dd0ba13e22845b6e7e89d | BYTE_MATCH | B10 |
| 169 | `docs/security/24-hour-architectural-security-audit.md` | 24-Hour Architectural & Security Audit Report | HEAD_MATCH | 0586a82354082307d3edc1fc0389d2998a8e7695e843afdfb2ec94f8af44d786 | BYTE_MATCH | B4 |
| 170 | `docs/security/SECRETS_MANAGEMENT.md` | CapeWise Urban Property Intelligence — Secrets Management & Governance | WORKTREE_DIFFERS_FROM_HEAD | 78b7f75d68a7be808ee163c4183061e4aabed11a3a71760ab43188a2b384e1c0 | BYTE_MISMATCH | B4 |
| 171 | `docs/security/auth-propagation.md` | Tenant Context Authentication Propagation Plan | WORKTREE_DIFFERS_FROM_HEAD | ab85d28db90126f9306eca116a7ced7a7952ad453431bdf2746119406f931a12 | BYTE_MISMATCH | B4 |
| 172 | `docs/security/firestore-tenant-scoping.md` | Firestore Multi-Tenant Security & Scoping Mandate | WORKTREE_DIFFERS_FROM_HEAD | 4e01300f48fcdd1821f2b508ea913dc57af65eb9a927552bae92826417fbd4d4 | BYTE_MISMATCH | B4 |
| 173 | `docs/specifications/01-PRODUCT-REQUIREMENTS.md` | Capewise Product Requirements Document | HEAD_MATCH | 6d1ce0cee5bcd0fe33ce897c2c6aa5393303601bf4b8d5c90472f9fad660c267 | BYTE_MATCH | B11 |
| 174 | `docs/specifications/02-TECHNICAL-REQUIREMENTS.md` | Capewise Technical Requirements Document | HEAD_MATCH | 5e09278073bfdd74d57b4c2c582bc1b6540a3e5a342b1b94fc310930361690f4 | BYTE_MATCH | B11 |
| 175 | `docs/specifications/03-APP-FLOW.md` | Capewise Application Flow Specification | HEAD_MATCH | 5548b6d5d7d1c14f7ec2641883f6c025422eb90ad5e5e733eef7bec5bc9aecff | BYTE_MATCH | B11 |
| 176 | `docs/specifications/04-DESIGN-BRIEF.md` | Capewise Design Brief | HEAD_MATCH | 8e68fa795c07fc2b55a4391b353553fb5e5b54f9f9740f4d9da335dc2b405037 | BYTE_MATCH | B11 |
| 177 | `docs/specifications/05-BACKEND-SCHEMA.md` | Capewise Backend Schema and Data Model | HEAD_MATCH | be2d206e16342037e49d0de8ab55acc479c9d2c14fc5f0ce218e100e12cc933a | BYTE_MATCH | B11 |
| 178 | `docs/specifications/06-IMPLEMENTATION-PLAN.md` | Capewise Implementation Plan | HEAD_MATCH | 8cda436546383d847ae891f2dca7a936009a4c3895dbdaeb71080d16d0095788 | BYTE_MATCH | B11 |
| 179 | `docs/specifications/07-COMMERCIAL-FEATURE-BLUEPRINT.md` | 07 — Commercial Feature Blueprint (PDF Mirror) | HEAD_MATCH | 99b3b64b16fd8863a79c5ad99890bae0ee1226b01f61f3b99e8b5910110a2ebb | BYTE_MATCH | B11 |
| 180 | `docs/specifications/evidence/01-auth-roles.md` | Evidence Pack 01 — Authentication, Authorization, Tenancy, Roles | HEAD_MATCH | 36113d3e1735220310cf19280ae41b65b2de6c7c80b84f70795d47450957da38 | BYTE_MATCH | B11 |
| 181 | `docs/specifications/evidence/02-api-server.md` | Evidence Pack 02 — API Server (Express API surface) | HEAD_MATCH | c903bca91cf86dcccf118b5d5af5267106272350eacfccaec0207de93df7821d | BYTE_MATCH | B11 |
| 182 | `docs/specifications/evidence/03-data-model.md` | Evidence Pack 03 — Data Model & Persistence | HEAD_MATCH | 10545b36771e577d56c4d0015986cc22cfd67f823d3be85e28ffc17fc333fae5 | BYTE_MATCH | B11 |
| 183 | `docs/specifications/evidence/04-routes-ui.md` | Evidence Pack 04 — routes-ui (routes, screens, navigation shell) | HEAD_MATCH | fc68ca8b2361c8751178e26a44b9acc6e214a61bb71e7d40fc2b7907ae2a73df | BYTE_MATCH | B11 |
| 184 | `docs/specifications/evidence/05-gis-map.md` | Evidence Pack — DOMAIN: gis-map | HEAD_MATCH | cb09603af27d36a0ccafc6bb41f9c3eeb6995b1e4e41112f06766b2ee4aea400 | BYTE_MATCH | B11 |
| 185 | `docs/specifications/evidence/06-agent-ai.md` | Evidence Pack 06 — DOMAIN: agent-ai (AI integration + agent engine) | HEAD_MATCH | 084337980d2252f1cc32eac2e2e164cdb2a2680efed59ecae58fba2c54c79ae4 | BYTE_MATCH | B11 |
| 186 | `docs/specifications/evidence/07-sources-data.md` | Evidence Pack 07 — sources-data (External Data Sources, Ingestion, Search) | HEAD_MATCH | f55f19322528b524a36e0cb815fc39848050d9f9ca5b7569254a971b3bc633e2 | BYTE_MATCH | B11 |
| 187 | `docs/specifications/evidence/08-quality-ops.md` | Evidence Pack 08 — quality-ops (Testing, CI/CD, Deployment, Observability, Ops) | HEAD_MATCH | cbbfb5101949cfac9e095dd00cd6edfdda6e65d2c8f5170e35dabde7202cc4fd | BYTE_MATCH | B11 |
| 188 | `docs/specifications/evidence/09-design-system.md` | 09 — DESIGN SYSTEM / UI PRIMITIVES / ACCESSIBILITY / RESPONSIVE | HEAD_MATCH | cdcb3d3f60631a88be50b9bc416a82d2885b3af9f9613a719fdd620f66b8a0aa | BYTE_MATCH | B11 |
| 189 | `docs/specifications/evidence/10-docs-history.md` | Evidence Pack 10 — `docs-history`: Existing Documentation, Product Intent, Debt Signals, Direction | HEAD_MATCH | 93e31c8d9036fb2bd108711e004e5dddb87e4417ad8503eedd6932a385111535 | BYTE_MATCH | B11 |
| 190 | `docs/specifications/evidence/CONTRACT.md` | CapeWise Specification Suite — Coordination Contract (draft v0.1) | HEAD_MATCH | fc067c8114af81339d53ad681f073ca8beee1d3940b658ea168e34ab485c7e40 | BYTE_MATCH | B11 |
| 191 | `docs/specifications/evidence/README.md` | Forensic evidence packs | HEAD_MATCH | 9e0b715b02b99cde4362f97698877c0c4fa767658a1f1cdb64e15b3c845789f1 | BYTE_MATCH | B11 |
| 192 | `docs/specifications/evidence/entity-registry.md` | Entity Registry — derived first-hand (firestore.rules + src/db/schema.ts), 2026-10-07 | HEAD_MATCH | a1023a81ccb3dafcd5a07da250ae5cd5c2934f154971aa0a6e7b7ead370bb4e9 | BYTE_MATCH | B11 |
| 193 | `docs/specifications/evidence/verified-core.md` | Verified Core Facts (first-hand, main agent) — 2026-10-07 | HEAD_MATCH | c3356a5600c8c52300e8b201e3b97b6e296afd353b4673f8b7842c040e91dc6f | BYTE_MATCH | B11 |
| 194 | `docs/ui-ux/audit.md` | CapeWise — UI/UX & Engineering Audit | HEAD_MATCH | d0268816a1d48d4d58ba7f0725e723bbcf3b7b200d96bf8fbc2f9f8854060ed6 | BYTE_MATCH | B1 |
| 195 | `docs/ui-ux/geospatial-data-providers.md` | CapeWise Geospatial Data Providers — Phase 0 Gap Analysis (2026-09-04) | HEAD_MATCH | 33b704e286507854a411df8c328d22540564a47f0aa6448050c008762fbd2960 | BYTE_MATCH | B1 |
| 196 | `docs/ui-ux/landing-transformation/00-DISCOVERY.md` | Landing Page Transformation — Discovery & Product Truth | HEAD_MATCH | 02229157f04878f4d9f125e05e0b1fef9560304c393f11e1e838060684ca5a65 | BYTE_MATCH | B1 |
| 197 | `docs/ui-ux/landing-transformation/01-DESIGN-AND-PLAN.md` | Landing Page — Design Directions & Implementation Plan | HEAD_MATCH | 0a8d5e8736dc2fc4ecc563084bc49692558d6b39fb76c2818e08c833f95145fd | BYTE_MATCH | B1 |
| 198 | `docs/ui-ux/landing-transformation/02-VERIFICATION.md` | Landing Transformation — Verification Record | HEAD_MATCH | 2492824350fcdaa281c1711143c904e96b3bdaa1f722a5f9d22ba3dacb420fab | BYTE_MATCH | B1 |
| 199 | `docs/ui-ux/roadmap.md` | CapeWise UI/UX Modernization Roadmap | HEAD_MATCH | bfee635f77e6baa900e56e55b74d3203d4a96fab620d2a4df4668cbe262dd662 | BYTE_MATCH | B1 |
## Historical provenance and release disposition — 2026-10-15 (superseded by the 2026-10-16 snapshot)

**The historical screening and readiness assertions below are not a certificate for the current source bytes or existing archive.** The manifest's 199 entries remain candidates, all **REVIEW_REQUIRED** for a new release. A bounded pattern sweep read all 199 current candidates and found no matches for private-key blocks, sufficiently long Google/AWS/GitHub token shapes, JWT shapes, or long secret assignments. No match values were printed. This heuristic does not establish absence of credentials, personal data, unnecessary internal security detail, confidential business content or legal restrictions. The inherited three placeholder-email flags remain unresolved.

### Existing package comparison (read-only, before continuation edits)

Archive SHA-256: `4bdcbae960b04622b8420e3da7aa6155ac69acbf42d4e8b54cd75549359f2373`. Exact member prefix: `CapeWise-Notebook-Sources/`. All 199 candidate member paths exist, plus `MANIFEST.md`; 200 Markdown members total. There were no absolute or parent-traversal member paths. Nothing was extracted, modified or uploaded.

| Source path | Pre-correction comparison |
|---|---|
| `README.md` | **FAIL: source replacement.** Archive member is a generated six-line package handoff, not the canonical repository README. A second reviewer independently read that member and confirmed the replacement. |
| `docs/audits/AUDIT-2026-10-EXECUTION-LEDGER.md` | FAIL: byte mismatch |
| `docs/audits/AUDIT-2026-10-SESSION-HANDOFF.md` | FAIL: byte mismatch |
| `docs/audits/DOCUMENTATION_INTEGRATION_REPORT.md` | FAIL: byte mismatch |
| `docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md` | FAIL: byte mismatch |
| `docs/planning/15-NEXT-WORK-QUEUE.md` | FAIL: byte mismatch |

These six mismatches were independently confirmed before the current documentation overlays. Later edits cause additional drift; the table is a dated observation, not a claim that exactly six files will differ forever. **Package disposition: QUARANTINED.** Path/count equality must never substitute for comparing source content.

### Source selection, knowledge state and sensitivity

The candidate list has 190 tracked files and nine untracked campaign files. The earlier approval record specifies tracked source selection; no exception is inferred for those nine. Twenty-two tracked candidates differed from HEAD during the specialist review. Base HEAD `5eab8fc` therefore does not identify the reviewed or packaged bytes.

`CURRENT` in the old table is retained historical metadata, not implementation or approval evidence. In particular ADR-0017/0023 explicitly remain Proposed/Gate 2 pending, and ADR-003/004 state Proposed/NOT ACCEPTED. Features, requirements and plans describe intent unless separately corroborated. These distinctions apply even when a source file is current and relevant.

Private-account destination is not, by itself, an export-necessity assessment. All candidate security findings and dossier/risk content require explicit necessity and sensitivity disposition. The previous ordinary/private-only split, including its inconsistent reconciliation-matrix label, is superseded for release by **REVIEW_REQUIRED for every candidate**. No source is promoted by this continuation.

The per-file table appended below records mechanical verification and byte state only. Titles come from the actual first top-level heading. Canonical concern ownership remains routed through [DOCUMENTATION_MAP.md](../DOCUMENTATION_MAP.md); where individual ownership or material-claim review was not established, the table says so. Bundle IDs refer to the exact candidate partition in [BUNDLES/README.md](BUNDLES/README.md), not existing bundle artifacts. This provenance document cannot contain its own final checksum; its own row is explicitly excluded from checksum certification.

## Historical provenance assertions — 2026-10-14

## 1. Provenance contract

Every uploaded source traces to: a git-tracked `.md` at revision `5eab8fc` (or a file created by this audit at the same revision), verified 2026-10-14, whose material claims carry evidence types E1–E6 as defined by the audit spec (E1 source · E2 test · E3 authorized runtime · E4 approved governance · E5 git/provenance · E6 unverified). No file in the set was rewritten by the corpus builder; uploads use the canonical repository copy, so the repo remains the single source of truth. NotebookLM never becomes its own proof: answers should re-cite repository paths (see `VALIDATION_QUESTIONS.md`).

## 2. Screening method (values never reproduced)

- Secret-pattern sweep across all INCLUDE candidates: `AIza*`, `BEGIN *PRIVATE KEY`, `eyJ*` (JWT shape), `Password=`, `connectionString=`, `client_secret`, `sk-<key-shape>`, `AKIA`, `ghp_`, `xox*` — **0 true hits**; 25 `sk-[a-z]` matches were word-internal (`task-`, `risk-`, `desk-`, `mask-`). Report was path+pattern only.
- Placeholder-email tokens observed in exactly 3 files (`docs/security/24-hour-architectural-security-audit.md`, `docs/specifications/evidence/01-auth-roles.md`, `docs/azure-storage/migration.md`) → `REVIEW_REQUIRED` (eyeball before upload; all three read as illustrative placeholders, not live PII).
- No tenant-identifying data beyond already-public project identifiers (`capewise-fd-dev`, dev origins). `docs/decisions/ADR/**` legacy GeoVerity tenant strings excluded from the set anyway.
- Ignored/untracked paths were not screened and are not uploaded, except the AUDIT-2026-10 + notebooklm working files created by this campaign (authored here, contents known). `credentials_export.md` and `PERMITWISE_EVIDENCE_DOSSIER.md` (unremediated raw findings) are **excluded**.

## 3. Sensitivity classification

| Class | Members | Handling |
|---|---|---|
| READY | All manifest rows except below | Direct upload to private account notebook |
| READY — private-notebook-only (unremediated findings) | `docs/audits/ARCHITECTURE_RISKS.md`, `IMPLEMENTATION_VERIFICATION_MATRIX.md`, `CURRENT_STATE_AUDIT.md`, `DOCUMENTATION_RECONCILIATION_MATRIX.md`, `AUDIT-2026-10-EXECUTION-LEDGER.md`, `docs/security/*` kept files | Upload only to the user's private Gemini Notebook; never export/sync to shared notebooks |
| REVIEW_REQUIRED | the 3 email-token files | Manual glance first |
| EXCLUDED | archive/**, adapters, dossier, credentials file, CW-* one-pagers, superseded plans/qa/ai dupes, PROPOSED-duplicate ADR trees | Not uploaded; reasons logged in `SOURCE_MANIFEST.md` §Deliberately excluded |

## 4. Knowledge-state honesty

Docs whose claims predate 2026-10-14 (e.g. `docs/audits/DOCUMENTATION_*` transcripts, root `HANDOVER.md`, `CHANGELOG.md`) are labeled HISTORICAL-in-parts in the manifest; PROPOSED ADRs are included **as intent records** — the playbook tells the user to ask grounding questions that preserve that distinction. The audit never promoted a status: PermitWise rows remain PARTIAL/CONFLICTING pending SEC-010/011.

## 2026-10-15 mechanical source snapshot
Snapshot time: 2026-10-16T13:10:09+02:00 Africa/Johannesburg. Repository branch feat/permitwise-pbi027, HEAD f8aba7617b02dd39573938eab4ad14bb5de2eabe. The manifest has 199 unique candidate paths; all 199 exist and are tracked in the current checkout. This is mechanical provenance, not owner source approval or a claim that candidate material has been validated. Every row remains REVIEW_REQUIRED except explicit exclusions listed below, and sensitivity remains unresolved.

| Candidate | Exact source path | Source title | Git byte state | SHA-256 of current source | Candidate bundle |
|---|---|---|---|---|---|
| 1 | `AGENTS.md` | CapeWise Urban Property Intelligence — AI Agent Handbook (AGENTS.md) | WORKTREE_DIFFERS_FROM_HEAD | `b70bc69f124e63d3318eb38d984d94e353cea9a1c5c0efb62607a8bc9705e7cf` | B1 |
| 2 | `ARCHITECTURE.md` | CapeWise System Architecture | HEAD_MATCH | `c3f7b56f494ca384035bba6b5e7d90d48c2ac0a663d2241084b745f0ce2b60ce` | B1 |
| 3 | `CHANGELOG.md` | Changelog | HEAD_MATCH | `2097375e85d98070a1d85321bf7687c75af751e11dd206a3a18b8c41ff49a9e9` | B1 |
| 4 | `CONTRIBUTING.md` | Contributing to CapeWise Documentation | HEAD_MATCH | `09712c4c688ded92514dfe9a7181e37bbf7a04a50729bfbe05c24da934bcb5aa` | B1 |
| 5 | `DESIGN.md` | CapeWise Product & Interface Design | HEAD_MATCH | `f334a3dee58142ab8c61a92be1d95ec6bb4cfac38c04c8227fb8e2d264cc177e` | B1 |
| 6 | `HANDOVER.md` | CapeWise Urban Property Intelligence — Antigravity Handover & Architecture Document (HANDOVER.md) | HEAD_MATCH | `f74985271d02f0828e416abc8cda13349d1170816e0568ec02d3c965d7fb89ce` | B1 |
| 7 | `PROJECT_STRUCTURE.md` | PROJECT_STRUCTURE.md — CapeWise Repository Inventory | HEAD_MATCH | `6c3008dedc4ef41f6c15f27d66a4e99fa47df7a6d532a1bf1176a1a631aab9a3` | B1 |
| 8 | `README.md` | CapeWise Urban Property Intelligence | HEAD_MATCH | `e38e49f0e3fd811be6b4ba72c961c54498cf947648b84d07c195a5c4f9973006` | B1 |
| 9 | `SECURITY.md` | Security Policy — CapeWise Urban Property Intelligence | HEAD_MATCH | `4e06c73d8c30561924e25e48eed9d75927bdc6cca4a13b9d9a078883d491d847` | B1 |
| 10 | `docs/AGENTS.md` | docs/ — Subsystem Instructions | HEAD_MATCH | `04cad8f180c4adce7ad3a898ff9ffd2a863f4811649f8f4b0330bcae0c473175` | B1 |
| 11 | `docs/AGENT_DOCUMENTATION_RULES.md` | AI Coding Agent: Documentation and Change Protocol | HEAD_MATCH | `953313778219739564ccfc27d650bbaabff7211ad1e16ff1d23d7c36f59932b9` | B1 |
| 12 | `docs/API_CONTRACTS.md` | API and Integration Contracts | WORKTREE_DIFFERS_FROM_HEAD | `f592ab8590ce56ecd16980bbf52fc3eadb2fd914ca25846d67732595bf63ca83` | B7 |
| 13 | `docs/APP_FLOWS.md` | CapeWise Application Flows and State Contracts | HEAD_MATCH | `46d6024e9488780fe6fa8809b4328abaca26af3e1eea7abcca8fb4f4f7f39621` | B1 |
| 14 | `docs/COMMERCIAL_MODEL.md` | Commercial Architecture: Billing, Entitlements and Metering | HEAD_MATCH | `35aac23a3f472aa6cb2a1639aa19b0581793501ece1c5fd1511a843caa6b0924` | B6 |
| 15 | `docs/DATA_MODEL.md` | Data Architecture and Logical Model | HEAD_MATCH | `130ee88d98bc3f9418dee3c2ccc907a824e8f19ccf1cdd207845973583b60928` | B8 |
| 16 | `docs/DEPLOYMENT.md` | Deployment and Release Engineering | HEAD_MATCH | `f68b79208ed5b611caf640a73ddc34dceb23a10ec8cdf567f563ff8fbe26b6ed` | B10 |
| 17 | `docs/DESIGN_SYSTEM.md` | CapeWise Design System Specification | HEAD_MATCH | `e7d359b63ad80d07b1ea0ba2565289967c27f647de0b896d5910a419b1aba13f` | B1 |
| 18 | `docs/DOCUMENTATION_MAP.md` | Documentation Source-of-Truth Map | WORKTREE_DIFFERS_FROM_HEAD | `d827a197d207e1e21727aeb09d97efd759951e06c84ce7108e04d21254e45b9c` | B1 |
| 19 | `docs/GIS_DATA_GOVERNANCE.md` | Geospatial Data Contracts, Sources and Governance | HEAD_MATCH | `3399872eef5494234d1bc7f4d359379ea66538e74e9a704762684b221c488132` | B5 |
| 20 | `docs/IMPLEMENTATION_HANDOFF.md` | AI Coding-Agent Documentation Reconciliation Task | HEAD_MATCH | `c837911983ce1624307521856d8bfcb0640eb478b94842ccb4e6a5c1819c326e` | B1 |
| 21 | `docs/OBSERVABILITY.md` | Observability, Product Metrics and Data-Cost Governance | HEAD_MATCH | `fb696be4d48acc0e319709c9639600dcdfdb29b26a43691824383518a22ea128` | B10 |
| 22 | `docs/OPERATIONS.md` | Environments, Deployment and Operations | HEAD_MATCH | `6282195a10e7e5541be41276e6973e7fa5c396ae2b944316fcb1458fd167407a` | B10 |
| 23 | `docs/PRODUCT.md` | Product Definition and Scope | HEAD_MATCH | `979a432e065e3a244f7705b2acb897a6e7eeda213ddb2157349edb36bb837ec9` | B1 |
| 24 | `docs/README.md` | docs/ — Documentation Index | HEAD_MATCH | `190170baa8524e159415d37ddd6f9be2ab089018a9f5fb817c00e72cbed8a10c` | B1 |
| 25 | `docs/REPORTING_AND_PROVENANCE.md` | Dossier Generation, Evidence Manifest and Verification | HEAD_MATCH | `4b3beda92fa22525d3b9dc6314377d7dea564291851493a276b1c8f727960edc` | B1 |
| 26 | `docs/REQUIREMENTS.md` | CapeWise Requirements Register | HEAD_MATCH | `a5285d2552e83d46f5e2ba577de0102bb1c31e4c61c51a63f11db1536c02d535` | B1 |
| 27 | `docs/SECURITY.md` | Security, Privacy and Trust Model | HEAD_MATCH | `848df3edd92f3612f50ab57d33a05ebb47e3ba84af9c4108c0275beb3c17594a` | B1 |
| 28 | `docs/SOURCE_REGISTER.md` | Source Register and Reference Hierarchy | HEAD_MATCH | `70e818589a41bf71755866c92759b2eb9b1319a0df5cd18a33526f769cad30db` | B5 |
| 29 | `docs/TESTING.md` | Verification and Quality Engineering | HEAD_MATCH | `0495d75c7f6c7de9b9e1f21ccca47cef713ea088bba4040885f3e2ac9113c665` | B10 |
| 30 | `docs/agent/agent-capability-matrix.md` | Agent Capability Matrix — CapeWise | HEAD_MATCH | `e517a591e9084922879400c855688d03f4c3004d8c0e991bea94199afb20336a` | B9 |
| 31 | `docs/agent/agents/docs-writer.md` | docs-writer | HEAD_MATCH | `c13b41d57aa675b40999424caace8c16779e63bb61b7f3e6ba56238fa64f76bc` | B9 |
| 32 | `docs/agent/mcp-tool-inventory.md` | MCP Tool Inventory — CapeWise Codebase | HEAD_MATCH | `3dbf465f3a7ecb84686b0d59a24d3c6ef3ef8dc5b2067bc5429ddf55e512273f` | B9 |
| 33 | `docs/ai/gemini-integration.md` | CapeWise Urban Property Intelligence — Gemini / AI Integration Contract | HEAD_MATCH | `53d7f365ff958f41338e538eb56baedaa30a5cb70f148d621d288fcdb056e917` | B9 |
| 34 | `docs/ai/known-limitations.md` | CapeWise Platform Known Limitations & Operational Boundaries | HEAD_MATCH | `250be9c1ed4e12978a798669b8648d758cd5ca6d0635278bb85ef3e9f9ca792c` | B9 |
| 35 | `docs/ai/overlay-architecture.md` | CapeWise Canonical Overlay Architecture Specification | HEAD_MATCH | `c4f77ba49706fff02a9b430b293617c687e140aedc93c617bf3a53c501b29a35` | B9 |
| 36 | `docs/ai/spatial-compliance-matrix.md` | Spatial compliance matrix — CapeWise full-feature recovery | HEAD_MATCH | `fc8582f3326b4def5925d07e9a4d9cef5fad7c6f073879285ad9ab96bce0febd` | B9 |
| 37 | `docs/ai/statutory-boundary-matrix.md` | Statutory boundary matrix — CapeWise full-feature recovery | HEAD_MATCH | `a12ff78a8c65e328fe8099d3ffaed0e6a127f11c49fca1266a689cfde64677dc` | B9 |
| 38 | `docs/architecture/capewise-gev-integration.md` | CapeWise × GEV Integration Design | HEAD_MATCH | `1aab7ee35b3df43fa35bfeb5f6449d2fadcbb16307a93a225933869938b3cc13` | B2 |
| 39 | `docs/architecture/carto-strategy.md` | CARTO Integration & Portability Strategy | HEAD_MATCH | `febf6e58d28608db8bf9d31e00160198e23694fc6ea22a6477adf1a6d4e5c894` | B2 |
| 40 | `docs/architecture/cpto-strategic-recommendations.md` | CapeWise Executive Strategic Briefing & CPTO Recommendations | HEAD_MATCH | `c702058db47b60423f3366643d8c62596f5116cd6e823906846ea420a4552164` | B2 |
| 41 | `docs/architecture/data-fabric.md` | CapeWise Spatial Data Fabric Architecture | HEAD_MATCH | `e96af1f5f50da11307b245aab36f8fae78d2c6475aa9fc37c385430ba9c01e0b` | B2 |
| 42 | `docs/architecture/data-source-inventory.md` | Data Source Inventory — CapeWise Codebase | HEAD_MATCH | `7beef3bc189ec421d34fa7be3caea9504c703c7c58038cde755e7d70d1552403` | B2 |
| 43 | `docs/architecture/earth-engine-strategy.md` | CapeWise Earth Observation Strategy (STAC-First + Swappable GEE) | HEAD_MATCH | `bfa9aea6efefd6dd21bdfab0af73313b8a7b88b1809665c643ecc9940d8d727c` | B2 |
| 44 | `docs/architecture/gods-eye-view-capability-matrix.md` | God's Eye View — Capability Matrix (Cross-Repository Architectural Assessment) | HEAD_MATCH | `0596bb41eca5b4ec03b661f18d315c992c10cbae5312bb9be3ab3f2cad361909` | B2 |
| 45 | `docs/architecture/hero-unified-canvas.md` | Unified Hero Canvas Architecture | HEAD_MATCH | `7b5567776cb428ed5ffe81c71dc92fa7a12eed7334781d14e3ff9ed968ab2486` | B2 |
| 46 | `docs/architecture/mcp-spatial-tools.md` | CapeWise MCP Spatial Tools Specification | HEAD_MATCH | `cce3eb5a63211b0f384e49394d4d5396242c3bf123d46d9c86853a5468c906a9` | B2 |
| 47 | `docs/architecture/osint-strategy.md` | CapeWise OSINT Strategy (Lawful Public-Source Intelligence) | HEAD_MATCH | `1fc316d349f068c3477f09fafbe23270142524d3626727b3c99f718ff64bd0d7` | B2 |
| 48 | `docs/architecture/provenance-model.md` | CapeWise Evidence & Provenance Model | HEAD_MATCH | `f1913bb11aa62fee4b5885ed4ea65d0f81cf1e84beaac4ed471e5edc9e7143a0` | B2 |
| 49 | `docs/architecture/service-boundaries.md` | Service Boundaries & API Contracts (Historical Conceptual Proposal) | HEAD_MATCH | `75726bd0cd4267f8d44da39b8698579f41a0b8a6ffa497a2e5c4d9e1df1b485a` | B2 |
| 50 | `docs/architecture/spatial-intelligence-architecture.md` | CapeWise Spatial Intelligence Architecture | HEAD_MATCH | `431a8498b4773f551fbec4fec7838ee1059164905b7e12eb5a22e3eaf1e5721b` | B2 |
| 51 | `docs/architecture/system-overview.md` | System Overview: Cape Town Urban Property Intelligence (Historical Conceptual Proposal) | HEAD_MATCH | `b2b9b97577797b3a3104f75fe80fe42bc86cb3fc1e349ce2ddffe7e41c55c79b` | B2 |
| 52 | `docs/audits/ARCHITECTURE_RISKS.md` | Architecture Risks — 2026-10-14 | WORKTREE_DIFFERS_FROM_HEAD | `5cb9e038039dc9d92251708184348d6647faa07122dbd3ad094753859f1fb0a8` | B12 |
| 53 | `docs/audits/AUDIT-2026-10-DOCUMENT-OWNERSHIP.md` | AUDIT-2026-10 — Document Ownership Register | UNTRACKED | `3b681f05c5438bfec5289e93b1b90d22090abe1e9bf2d23f492f4b7e1adb328b` | B12 |
| 54 | `docs/audits/AUDIT-2026-10-EXECUTION-LEDGER.md` | AUDIT-2026-10 — Execution Ledger | UNTRACKED | 2d9538afc2bd446feb69b4ac17e2c86c2b7b0e2e9768acf2024333b53c8e7451 | BYTE_MISMATCH |
| 55 | `docs/audits/AUDIT-2026-10-PROTECTED-CHANGE-PROPOSALS.md` | Protected-change proposals — awaiting owner approval | UNTRACKED | `6196c7c8b215c6c3b6a316427220a97bfa3d53913e4b9131a951195e8a3bba66` | B12 |
| 56 | `docs/audits/AUDIT-2026-10-SESSION-HANDOFF.md` | AUDIT-2026-10 — Session Handoff | UNTRACKED | 84b7b0ecfb66e40cd2278617346d03b505ff4eaf05aa8c21c9c87b2c61dcfbe6 | BYTE_MISMATCH |
| 57 | `docs/audits/CURRENT_STATE_AUDIT.md` | Current State Audit — 2026-10-12 | WORKTREE_DIFFERS_FROM_HEAD | `c707500bc4c122c3d6db31e399a8266e8d429586e7ee3658cfb3d99ddefecd1c` | B12 |
| 58 | `docs/audits/DOCUMENTATION_CLEANUP_REPORT.md` | CapeWise Documentation Refactoring & Reconciliation Report | HEAD_MATCH | `27b8cdbe5c27241b50a156aba26664bf1e27965fc15f95f11c7e0175cf2dfe70` | B12 |
| 59 | `docs/audits/DOCUMENTATION_GAP_ANALYSIS.md` | Documentation Gap Analysis — 2026-10-09 | WORKTREE_DIFFERS_FROM_HEAD | `1f1a2be61c77df6f32c33a810073b79f3142550ca8d8e0beb148c7dc63fadf37` | B12 |
| 60 | `docs/audits/DOCUMENTATION_INTEGRATION_REPORT.md` | Documentation Integration Report — 2026-10-09 | WORKTREE_DIFFERS_FROM_HEAD | `f13c8f94db76359889e0d917454d10e2eccdffccd7167eb8cdce0000f3f37388` | B12 |
| 61 | `docs/audits/DOCUMENTATION_RECONCILIATION_MATRIX.md` | Documentation Reconciliation Matrix | WORKTREE_DIFFERS_FROM_HEAD | `eb41d7197226f83ef31417187b8a5a13951891d56d30018b04e4ea78dc85a91a` | B12 |
| 62 | `docs/audits/DOCUMENTATION_SOURCE_INVENTORY.md` | Documentation Source Inventory & Repository Classification | WORKTREE_DIFFERS_FROM_HEAD | `7ae570279c1893c9d348b0022439488aef3ca17c1831370d53921d1098ad20fe` | B12 |
| 63 | `docs/audits/IMPLEMENTATION_VERIFICATION_MATRIX.md` | Implementation Verification Matrix — 2026-10-12 | WORKTREE_DIFFERS_FROM_HEAD | `de62a6a5383a7886c20b2046cc2a759755c4a3dbf93e7439cf4e72bed3e969b1` | B12 |
| 64 | `docs/azure-storage/architecture.md` | Azure Storage Architecture (CapeWise offload) | HEAD_MATCH | `f1e451f3f7e02f882529f5612949978af424d0abbc41df97c2c4db49c8d48566` | B10 |
| 65 | `docs/azure-storage/migration.md` | Azure Storage Migration — Plan & Status (CapeWise) | HEAD_MATCH | `9c6e2741c76b498fa884a12b98d91d761b69320485f819255c1ee9d330d7a55c` | B10 |
| 66 | `docs/competitive/competitive-landscape.md` | South Africa & Cape Town Property Intelligence — Competitive Landscape | HEAD_MATCH | `7137cad6b2a0c232c555e093346a417406b7077c6f8d1b776e758b62234a0f60` | B6 |
| 67 | `docs/competitive/competitive-matrix.md` | South Africa Property Intelligence — Feature & Capability Matrix | HEAD_MATCH | `18e2d0f1646c4c8495b961a0efbec51e11543f8b3258edbe909c9fd64e2db123` | B6 |
| 68 | `docs/data/gods-eye-view-provider-registry.md` | God's Eye View & CapeWise Provider Registry | HEAD_MATCH | `b93faed6e12de69afc5a48d0b935edc32e421eab6ae81188c7d8dce3448ed7e3` | B5 |
| 69 | `docs/decisions/ADR-001-identity-and-tenancy.md` | ADR-001: Identity and Tenant Authorization Authority | HEAD_MATCH | `757733da157d4cd164b22b96361b57fca1e091ef54f6a48e02345097384e1957` | B2 |
| 70 | `docs/decisions/ADR-0017-permitwise-modular-architecture.md` | ADR-0017: PermitWise Internal Domain Module vs Microservices Rewrite | HEAD_MATCH | `240376477703a2495cc6097ca31a5917429fa6627ba443a791395efd985578a3` | B3 |
| 71 | `docs/decisions/ADR-002-spatial-coordinate-contract.md` | ADR-002: Spatial Coordinate and Metric Computation Contract | HEAD_MATCH | `71f89bd8e40a5fc51c8a4c88dace46dda045b2241b463b5626a4d22235225406` | B2 |
| 72 | `docs/decisions/ADR-0023-audit-first-documentation-governance.md` | ADR-0023: Audit-First Documentation Governance & Single Source of Truth | HEAD_MATCH | `7aab0f07d40dea0f62d9fd4db3e72b0c210bc744d10d1f52f103149c7a3128f5` | B3 |
| 73 | `docs/decisions/ADR-003-report-artifacts.md` | ADR-003: Report Evidence Manifest and Verification Scheme | HEAD_MATCH | `ee8c475aea852d9ad6c79402b21caaaeeac925abd7289e8be1c13e3dc6a480e9` | B2 |
| 74 | `docs/decisions/ADR-004-commercial-ledger.md` | ADR-004: Commercial Purchase, Entitlement and Usage Ledger | HEAD_MATCH | `16fc66f3f748b5e62766921f1c249380fd76c87c1b94f9775a47a0b7c7c58dd1` | B2 |
| 75 | `docs/decisions/ADR-005-deal-workflow-and-activity-atomicity.md` | ADR-005: Deal workflow and activity atomicity | HEAD_MATCH | `95a48433b650d79117ea81376b07bb2f586994f605a2e31153c085f010e6afd9` | B2 |
| 76 | `docs/decisions/ADR-008-persistent-webgl-cinematic-landing.md` | ADR-008: Persistent WebGL Canvas & AWS Terrarium DEM for Cinematic Landing | HEAD_MATCH | `e51d0b04045b789dfa1b122c0b926ff5a98751d2610f6d6aa8655ef6ea7e1d4c` | B2 |
| 77 | `docs/decisions/README.md` | Architecture Decision Records | HEAD_MATCH | `8890566935f4e6d04638afee817469d79710b89d559f3f79e777f6454df9e2a3` | B2 |
| 78 | `docs/engineering/AI-AGENT-GOVERNANCE.md` | AI Agent Governance | HEAD_MATCH | `797bcc1b5daa519d89cc44e03e9c0853c55135509f71492098d8f3c4af2d0423` | B4 |
| 79 | `docs/engineering/AI-INSTRUCTIONS-ARCHITECTURE.md` | AI Instructions Architecture | HEAD_MATCH | `54b169c859923906177b4d37b21eddd401c45fdf389ed123d7fc3e902965fd9b` | B4 |
| 80 | `docs/engineering/DECISION-RECORDS.md` | Interview Decision Records (QDR-*) | HEAD_MATCH | `254b0abd86f334a05615c162a29316474e223bc30e260968fe06c34a876edfbd` | B4 |
| 81 | `docs/engineering/ENGINEERING-CHECKLIST.md` | Engineering Checklist | HEAD_MATCH | `13b85c4ba82fc7153863227e0767ca10e24d729aebb2bdc90fe70d8db8fa278e` | B4 |
| 82 | `docs/engineering/FRONTEND_APPLICATION_INTELLIGENCE.md` | FRONTEND_APPLICATION_INTELLIGENCE | HEAD_MATCH | `8c5a0b182aeaa7fe0fd44685ba953ff240edcb1f9e610ebe08f2a50d53943ffc` | B4 |
| 83 | `docs/engineering/INTERACTIVE_DECISION_PROTOCOL.md` | CapeWise Interactive Decision Protocol | HEAD_MATCH | `08201a7ffa5babce01c9fc5751e3025898bcc4cb47aa1525b12057cf2240db44` | B4 |
| 84 | `docs/engineering/SECURITY_AND_GIT_GATES.md` | CapeWise Security, Secrets, and Git Safety Protocol | HEAD_MATCH | `2630ce6878b100e1496c227d3ad2f3661eef612cad6118f1b94d892694ac1e39` | B4 |
| 85 | `docs/engineering/domains/agent-core.md` | Agent Core Contracts | HEAD_MATCH | `bd377460cb4dc2138c69044b4b30bc0b96792453c4bed6ff95fbbcafb56612b0` | B9 |
| 86 | `docs/engineering/domains/cloud-and-deployment.md` | Cloud and Deployment | HEAD_MATCH | `7050a1fa0b1136e55e94d3751da7fbde1f2e0b6613b5d9b9d0ce00e8fc906f3d` | B10 |
| 87 | `docs/engineering/domains/design-tokens.md` | Design System and Token Contract | HEAD_MATCH | `86a161739668aff04a6da0113d1f3ab73cd39f4a306f950dacc23cee1fb641fb` | B4 |
| 88 | `docs/engineering/domains/documentation-headers.md` | Documentation Headers | HEAD_MATCH | `3ef353a32dc28c3a4cdfc6e24a0309bd1b39ba9a8ddcee1223b2a58160d87264` | B4 |
| 89 | `docs/engineering/domains/git-and-ci.md` | Branching and Merge Gate | HEAD_MATCH | `bfd5839cbc7702bce04a493098f5d438363dc838321e1061f7999e44d0458f92` | B4 |
| 90 | `docs/engineering/domains/municipal-valuation.md` | CoCT Valuation Tiers and Rate Formulas | HEAD_MATCH | `af3f56c421fdfd374b7ff4417747774a74e7f378f91f7edc7e70f9214c7e3527` | B6 |
| 91 | `docs/engineering/domains/scripts-and-tooling.md` | Scripts & Tooling Inventory | HEAD_MATCH | `2d647ea9be728e726eea440ca04395d6e29f95e1cd2705751d04181d1d1622ce` | B4 |
| 92 | `docs/engineering/domains/spatial-and-projections.md` | Spatial Invariants (CapeWise) | WORKTREE_DIFFERS_FROM_HEAD | `8c31c76781e5450d04ce0ca0420754bceba8b8946f8c89ac1d6adaa4f4d145f3` | B5 |
| 93 | `docs/engineering/domains/tenancy-and-authorization.md` | Tenancy, Roles, and Map Preferences | WORKTREE_DIFFERS_FROM_HEAD | `221cafca85ff9a84b2b231aec26b05816ff5c48f42721d851686e73a232a338a` | B4 |
| 94 | `docs/features/COM-01-billing-entitlements.md` | COM-01 / COM-02: Billing, Entitlements and Usage Metering | HEAD_MATCH | `07abb0c5aec368aa9cd20e613affd94b839623f130384ba5a99ca63077f5e7a3` | B11 |
| 95 | `docs/features/REV-01-due-diligence-dossier.md` | REV-01: Evidence-Sealed Property Due-Diligence Dossier | HEAD_MATCH | `202a1545eccef2ebce53540c8613b0c71c51fe4f32b1165c6866070b284ad140` | B11 |
| 96 | `docs/features/administration/FEAT-ADM-001-route-authorization-parity.md` | FEAT-ADM-001 — Express API Route Authorization Parity & Security Hardening | HEAD_MATCH | `07dae68961d2a8200aa78312da514798ab9991969b0000b5432d6b6ce5d8eca6` | B11 |
| 97 | `docs/features/administration/FEAT-ADM-002-tenant-invite-workflow.md` | FEAT-ADM-002 — Multi-Seat Tenant Organization Invitations & Atomic Redemption | HEAD_MATCH | `44761da07137a1db385da456a94f75edea0f8941dd94329c5bd0e23eed7f28c9` | B11 |
| 98 | `docs/features/ai-agent/FEAT-AI-001-spatial-planner-agent.md` | FEAT-AI-001 — Autonomous Spatial Planner Agent (Gemini SSE) | HEAD_MATCH | `a72f1967adf886f14d98ea14287d6f7f880ee3f6f0adea4d003a39f152eefa47` | B11 |
| 99 | `docs/features/collaboration/FEAT-COLL-001-deals-pipeline-crm.md` | FEAT-COLL-001 — Institutional Deals Pipeline & Due Diligence Workspaces | HEAD_MATCH | `ea8febb6b3d62c6f22becaa3d2d681adac62a0467b37cd8f497248446cec2659` | B11 |
| 100 | `docs/features/commercial/FEAT-COMM-001-subscription-entitlement-gateway.md` | FEAT-COMM-001 — Commercial Subscription, Payment & Entitlement Gateway | HEAD_MATCH | `326ec789dbf4d7554d6152275c7ff4cb4b171d9680dcf7071d8f75716c7c6955` | B11 |
| 101 | `docs/features/commercial/FEAT-COMM-002-pay-per-export-checkout.md` | FEAT-COMM-002 — Pay-Per-Export Transactional Checkout | HEAD_MATCH | `7d6247258d6fcddcd28ee28c36c50309ec876834131fd2e853b3a3fd99dbe698` | B11 |
| 102 | `docs/features/commercial/FEAT-COMM-003-white-label-branded-reports.md` | FEAT-COMM-003 — White-Label & Branded Corporate Reports | HEAD_MATCH | `58ebbbc44d25bcccda1acd061f2a9e475a570338943c51efccdb8aefc09c7be7` | B11 |
| 103 | `docs/features/data-platform/FEAT-DATA-001-offline-cadastre-vector-pipeline.md` | FEAT-DATA-001 — Offline Provincial Cadastre & Web Worker Hydration Engine | HEAD_MATCH | `5b48b12f903ba35c617d47206ebc366e22a796806c15cc52e8fa11b1be8e7996` | B11 |
| 104 | `docs/features/developer-platform/FEAT-DEV-001-outbound-mcp-server.md` | FEAT-DEV-001 — Production Outbound Model Context Protocol (MCP) Server | HEAD_MATCH | `8cc71e2ea46cfea157f438b7512c49987eb2838f573041b89f6a8fad5c997d55` | B11 |
| 105 | `docs/features/enterprise/FEAT-ENT-001-immutable-audit-logging.md` | FEAT-ENT-001 — Immutable Audit Logging & Tenancy Governance | HEAD_MATCH | `00c0401b806d297cd82ef49c042ee4bde09ad01fcad5d2739ecfa91ca64afbc3` | B11 |
| 106 | `docs/features/future-research/FEAT-RES-001-sub-meter-satellite-change-detection.md` | FEAT-RES-001 — Sub-Meter Satellite Change Detection | HEAD_MATCH | `0258ebfb6ba3a08c8eac4e3e783112ebb11f8705023187f921ce11a71dc7ad44` | B11 |
| 107 | `docs/features/future-research/FEAT-RES-002-deeds-office-e-lodgement-integration.md` | FEAT-RES-002 — Deeds Office Electronic Lodgement Integration | HEAD_MATCH | `5b835b48a9aad36515d3ae55083ea37910e4c3630820e2e0381dd036ced36ebb` | B11 |
| 108 | `docs/features/future-research/FEAT-RES-003-synthetic-property-yield-underwriting.md` | FEAT-RES-003 — Synthetic Property Yield Underwriting Engine | HEAD_MATCH | `6654e5bd80857ebbd1d86643f210f830d049c96eeb4f0795e4d7fd42eaee034f` | B11 |
| 109 | `docs/features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md` | FEAT-PERM-001 — Land Use Permitting & Zoning Feasibility Screener | HEAD_MATCH | `05bc1755df93bdd9321a96a8243b52082eddc2538dbb94a3dcae62e472e9c5f3` | B3 |
| 110 | `docs/features/permitwise/FEAT-PERM-002-departure-risk-engine.md` | FEAT-PERM-002 — Planning Departure Risk Scoring Engine & Statutory Blocker Gates | HEAD_MATCH | `0d08bbc6b84bdf7986dc3e2e15f584858724c6f23e83a685927034f31e4accd3` | B3 |
| 111 | `docs/features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md` | FEAT-PERM-003 — Development Opportunity Matrix & Assembly Feasibility Engine | HEAD_MATCH | `0500b763b3fe4fecbcfbd0ab2094ca118390da20fd3f5b678b1db9ac4376bf3a` | B3 |
| 112 | `docs/features/permitwise/FEAT-PERM-004-immutable-feasibility-dossier.md` | FEAT-PERM-004 — Cryptographically Sealed Feasibility Dossier PDF Export | HEAD_MATCH | `737ee2cfa7fdbae14a3716ad067db1068af91e703e6dd23ab60e4d4575821592` | B3 |
| 113 | `docs/features/planning-zoning/FEAT-PLAN-001-dms2015-3d-massing-extrusion.md` | FEAT-PLAN-001 — DMS 2015 3D Envelope & Massing Extrusion Engine | HEAD_MATCH | `db71990713417fa4ead2ce4568775f678fc8dc181d5e6747ebbccbea57d8ba5b` | B11 |
| 114 | `docs/features/planning-zoning/FEAT-PLAN-002-heritage-overlay-screener.md` | FEAT-PLAN-002 — Heritage Protection Overlay (HPOZ) & Section 34 Screener | HEAD_MATCH | `55fc27b1a4dd2e6cf8d0864789a43cf129f281cfbeed2dd97988ca953f4db6a4` | B11 |
| 115 | `docs/features/property-intelligence/FEAT-PROP-001-sectional-title-disambiguation.md` | FEAT-PROP-001 — Sectional Title Unit Disambiguation & Scheme Register | HEAD_MATCH | `644f7137d2d2f190383d8eb126b0c4126fddafbb737cb973bf383ffaac5fabe8` | B11 |
| 116 | `docs/features/property-intelligence/FEAT-PROP-002-deeds-transfer-pipeline.md` | FEAT-PROP-002 — Registered Deeds Transfers & Price Velocity Tracker | HEAD_MATCH | `7c0bf673c65ecd927c7167ab68cfdae78855be97562db824816aca70fe15e5c0` | B11 |
| 117 | `docs/features/reports-evidence/FEAT-REP-001-due-diligence-dossier.md` | FEAT-REP-001 — Evidence-Sealed Property Due Diligence Dossier | HEAD_MATCH | `0b9419e5a2fce95016993b1fda8d924eac55b86e9712c75ed1643c9b635aa347` | B11 |
| 118 | `docs/features/reports-evidence/FEAT-REP-002-cryptographic-report-sealing.md` | FEAT-REP-002 — Cryptographic Report Sealing & Public Verification Service | HEAD_MATCH | `060c7656041d23a410f92b6cae3337f8918c1489dcca951afebb6e33b200a9d4` | B11 |
| 119 | `docs/features/spatial-analysis/FEAT-SPAT-001-site-assembly-studio.md` | FEAT-SPAT-001 — Multi-Parcel Site Assembly & Consolidation Studio | HEAD_MATCH | `e7477c662485eae15300a786faf0cff25393ca6bb8f2b8f99045bbe8727589f5` | B11 |
| 120 | `docs/features/spatial-analysis/FEAT-SPAT-002-environmental-hazard-screening.md` | FEAT-SPAT-002 — Environmental Hazard & Climate Screener | HEAD_MATCH | `04d0e4901413cf4c5708bc717d3eba24aa9cfdf6b591826edf0fefaad254f7b1` | B11 |
| 121 | `docs/features/valuation/FEAT-VAL-001-statutory-rates-objection-pack.md` | FEAT-VAL-001 — GV2025 Statutory Rates Revaluation & Objection Pack | HEAD_MATCH | `caad68ffc5d9685fc97696bf0fa0aa75e8f19cc4075e4317ff17ba88b3ca9f13` | B11 |
| 122 | `docs/features/valuation/FEAT-VAL-002-automated-valuation-cma.md` | FEAT-VAL-002 — Verified Spatial Comparative Market Analysis & AVM | HEAD_MATCH | `5c5af6f075ac947a704d9c65183f6671b05e8678fe595f7837e93d8613afeddf` | B11 |
| 123 | `docs/gis/gee-architecture.md` | Google Earth Engine Architecture — CapeWise | HEAD_MATCH | `7abcf27264366a50f027858ff0bc4e861d00a15ddd00516d287146344b70b9dc` | B5 |
| 124 | `docs/gis/map-centric-workflow-audit.md` | Map-Centric GIS Workflow Audit & Strategic Roadmap | HEAD_MATCH | `29067ee69e61c526f14b7af8eaf86d72267d421ac8a164e9d343bfdc9a98a92c` | B5 |
| 125 | `docs/gis/postgis.md` | PostGIS Spatial Database Architecture | HEAD_MATCH | `6c2652f19bfd153a260cec490c8f662dc5c838de5016d692dfc3fe258364ae4e` | B5 |
| 126 | `docs/gis/vector-tiles.md` | Vector Tile Rendering & Pipeline Specification | HEAD_MATCH | `32f9b61030d895e8aeb070a480495e1bdb3f6f0c691e36a5548d86738e20462c` | B5 |
| 127 | `docs/notebooklm/BUNDLES/README.md` | Bundle index (deferred materialization — spec-compliant fallback) | UNTRACKED | `ae627552dd2b647633a9cd7abc9ad15ddde58b118a3101e56bc318770b028b00` | B12 |
| 128 | `docs/notebooklm/SOURCE_MANIFEST.md` | NotebookLM Source Manifest — CapeWise curated corpus | UNTRACKED | `a825ea4272a346d2e4471fb0d2efd0bd37c4256f17d68216366fc2e9fa17ad20` | B12 |
| 129 | `docs/notebooklm/SOURCE_PROVENANCE.md` | Source Provenance — AUDIT-2026-10 curated corpus | UNTRACKED | `SELF_REFERENCE_NOT_CERTIFIED` | B12 |
| 130 | `docs/notebooklm/UPLOAD_PLAYBOOK.md` | Upload Playbook — CapeWise master notebook | UNTRACKED | `0b7f2e86b1766aab9edc8cd9b61f6493f561dc43603a955a691479ff584996ff` | B12 |
| 131 | `docs/notebooklm/VALIDATION_QUESTIONS.md` | Validation questions — run after upload, expect the cited basis | UNTRACKED | `99cf6b74e6657209798fb23b7d6672bb785ca09c790cdcfb3918c9061835e5d6` | B12 |
| 132 | `docs/operations/diagnostic-panel.md` | Real-Time Spatial Diagnostics & Health Checker Panel | HEAD_MATCH | `41e0b6c866178bb84e5b5d03f9df9d0b71ba3d7e7fe45b5ba179fadc808583a7` | B10 |
| 133 | `docs/operations/error-tracking.md` | Front-End Error Interception & Centralized Logging Specification | HEAD_MATCH | `80541d490d04427459e1f99a250669e7bdcaf9718ad76975531c2679dfa28fac` | B10 |
| 134 | `docs/operations/planning-runbook.md` | Urban Planning Intelligence — Operations Runbook | HEAD_MATCH | `86d48ee794aea9dfdc58de6b0bc5426b2e89aba0acfb12b96de0504efde83eff` | B10 |
| 135 | `docs/performance/00-EXECUTIVE-SUMMARY.md` | 00 · Executive Summary — Site-Wide Quality & Performance Remediation | HEAD_MATCH | `83a109c467e9cfcd2c73182afc449e98ceffe2d2963c25a92486e5982832e405` | B10 |
| 136 | `docs/performance/01-ROUTE-INVENTORY.md` | 01 · Route Inventory | HEAD_MATCH | `c6e48c24628a4bf04544dd90efe4a793937eed9044dd30171c0c233bc42472ec` | B10 |
| 137 | `docs/performance/02-BUNDLE-ANALYSIS.md` | 02 · Bundle Analysis | HEAD_MATCH | `1e260c17d725bc42b00077247641e02de5873b61eddee6831abcebe82fcf2fd8` | B10 |
| 138 | `docs/performance/03-ACCESSIBILITY-AUDIT.md` | 03 · Accessibility Audit — WCAG 2.2 AA | HEAD_MATCH | `2ec6230046f0717aae97eadca5676691cfa0af5a0c25188067f85e34263c5904` | B10 |
| 139 | `docs/performance/06-PERFORMANCE-FINDINGS.md` | 06 · Performance Findings | HEAD_MATCH | `8f7b07b535bd4da0916e83b919ec0e7a920611b4191ed1f6176891fa2c7fd0f2` | B10 |
| 140 | `docs/performance/07-PERFORMANCE-BUDGET.md` | 07 · Performance Budget | HEAD_MATCH | `88cefb4a78dabc7c4da7c640063490e4b3e54c6628e1a064f8374d187ebb604a` | B10 |
| 141 | `docs/performance/08-LIGHTHOUSE-BASELINE.md` | 08 · Lighthouse Baseline | HEAD_MATCH | `ec0fd750421448bc4908a6b6d7615cf2ec5dceb2df23422619440d4642b0c251` | B10 |
| 142 | `docs/performance/10-LIGHTHOUSE-AFTER.md` | 10 · Lighthouse After-Optimization Audit | HEAD_MATCH | `259fcd2de8ef10e6bac657876acaf9c58f5b62068504a0e836edbf1c73f3fded` | B10 |
| 143 | `docs/performance/11-BEFORE-AFTER.md` | 11 · Before vs. After Optimization Scorecard | HEAD_MATCH | `c9e73910e422c8efda397c269897f04a24fdad5bed61071e673ea14ba34a5ff1` | B10 |
| 144 | `docs/planning/00-PLANNING-INDEX.md` | CapeWise Product & Engineering Planning System | HEAD_MATCH | `f76e5cd16bd29ceed10829e264756009fd9aec41c48528167bb8bbde6d7a1914` | B11 |
| 145 | `docs/planning/01-EVIDENCE-AND-SOURCE-REGISTER.md` | Document 01 — Evidence & Source Register | WORKTREE_DIFFERS_FROM_HEAD | `0341e39557427925cae110fbec18ce6b2bddd70e1da4e01d9266de2038548ced` | B11 |
| 146 | `docs/planning/02-CURRENT-CAPABILITY-MATRIX.md` | Document 02 — Current Capability Matrix | WORKTREE_DIFFERS_FROM_HEAD | `6e1e22816fca75ceddb016073c6fc75d654587e5ed8018208e1cae0e95e91ce7` | B11 |
| 147 | `docs/planning/03-FEATURE-PORTFOLIO.md` | Document 03 — Master Feature Portfolio | HEAD_MATCH | `b5520709e47632eb2939658a56f2fd8b62078206a6f4ea97563171f944e7a899` | B11 |
| 148 | `docs/planning/04-COMMERCIAL-FEATURE-PORTFOLIO.md` | Document 04 — Commercial Feature Portfolio | HEAD_MATCH | `0788076dd27c04589078b18f0129f9969829454dc86142109b3af4657bc29352` | B11 |
| 149 | `docs/planning/05-PRODUCT-BACKLOG.md` | Document 05 — Product Backlog | WORKTREE_DIFFERS_FROM_HEAD | `6b66109b319bd6b2ed1b502192b04a7008d1d728d04c42f8666b262f9e66290b` | B11 |
| 150 | `docs/planning/06-TECHNICAL-ENABLER-BACKLOG.md` | Document 06 — Technical Enabler Backlog | WORKTREE_DIFFERS_FROM_HEAD | `3f06b5f3cac5e6cfbd767938f0dd3f1cf299dd9ae0ca4b03807100ce6158cc32` | B11 |
| 151 | `docs/planning/07-RESEARCH-VALIDATION-BACKLOG.md` | Document 07 — Research & Validation Backlog | WORKTREE_DIFFERS_FROM_HEAD | `fd26090554521e506aabcd3343843dc55fb8e653909223e10f9b7cbe8cc151cd` | B11 |
| 152 | `docs/planning/08-DATA-AND-LICENSING-BACKLOG.md` | Document 08 — Data & Licensing Backlog | WORKTREE_DIFFERS_FROM_HEAD | `8ca7f3fb1d2d72aa84d610e2e5cc45d25919233c79cae9d13323ed6e737dc379` | B11 |
| 153 | `docs/planning/09-DEPENDENCY-MAP.md` | Document 09 — System Dependency Map | HEAD_MATCH | `5521551430030f43243273af0bed5f38e75417b970a4edae1b2dea38dc0299c9` | B11 |
| 154 | `docs/planning/10-DELIVERY-WAVES.md` | Document 10 — Delivery Waves Architecture | HEAD_MATCH | `dd5ed2b1d5cff178204b95427e10e59eb8e5c56fab3c5413e2ab60d483b82f4c` | B11 |
| 155 | `docs/planning/11-RISK-ASSUMPTION-DECISION-REGISTER.md` | Document 11 — Risk, Assumption & Decision Register | WORKTREE_DIFFERS_FROM_HEAD | `70d8ba9e560ac0f9c9b8d3d5fd39b9995e78ed32a215cf5682ad9aba0a895e35` | B11 |
| 156 | `docs/planning/12-QUALITY-GATES.md` | Document 12 — Quality Gates & Verification Standards | HEAD_MATCH | `7051eafba44c11d263fb7628c6776bb28e2f0c1ad19e9de66f797269c4574b5c` | B11 |
| 157 | `docs/planning/13-TRACEABILITY-MATRIX.md` | Document 13 — End-to-End Traceability Matrix | WORKTREE_DIFFERS_FROM_HEAD | `f49ca70fa7fd0941ef1d8e6d3c33ef76d440861d302ea89da600949480337fed` | B11 |
| 158 | `docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md` | Document 14 — Specification Update Register | WORKTREE_DIFFERS_FROM_HEAD | `aaf15292be2514175c575373fe68309f201259ba6acc3689f0986e1732ed0563` | B11 |
| 159 | `docs/planning/15-NEXT-WORK-QUEUE.md` | Document 15 — Next Work Queue | WORKTREE_DIFFERS_FROM_HEAD | `6a0e865f25b7914d488196b9748ba2bd58b465fbf9f23be2430d80612e83e756` | B11 |
| 160 | `docs/planning/AGENTS.md` | CapeWise Planning Instructions (docs/planning/AGENTS.md) | HEAD_MATCH | `b99a71aa57a0dee382762bd55489a1770c618114da026beaccf79135091c0487` | B11 |
| 161 | `docs/planning/AGENT_TASK_PROTOCOL.md` | CapeWise Agent Task Protocol | HEAD_MATCH | `c472ff232dc9d6bfe1778bd09a27e6a25bc56290acd3aeec72bddee49a0dfb08` | B11 |
| 162 | `docs/plans/DOCUMENTATION_RECONCILIATION_PLAN.md` | Documentation Reconciliation Plan — 2026-10-09 | HEAD_MATCH | `c112745cf0dbed71578dcef1333a2b6bf347b017a2f734dec44ab0b7554b2ac8` | B11 |
| 163 | `docs/plans/PRIORITIZED_ENGINEERING_BACKLOG.md` | Prioritized Engineering Backlog — 2026-10-12 | HEAD_MATCH | `a3a13f2a59b4342eca721318f41ddd82182a6e985b9e63c9a933597919e5ed57` | B11 |
| 164 | `docs/product/README.md` | CapeWise Product Documentation | HEAD_MATCH | `d64a1792a504d3cdfb82421048ec0a9c21e031a6f334010b4b9e4295bfd36b4d` | B11 |
| 165 | `docs/product/feature-registry.md` | CapeWise Feature Registry | HEAD_MATCH | `c992d4d80cbf0ed39b8d63af40909591746cb4203ac1c10d41244269705789ee` | B11 |
| 166 | `docs/product/features/README.md` | CapeWise Feature Specifications | HEAD_MATCH | `709a334a9a50cb851c80828e37d72757c6eb072e1b804ec1e2e40d97669623e2` | B11 |
| 167 | `docs/qa/comprehensive-webgis-qa-report.md` | CapeWise WebGIS Layer Rendering & Production-Readiness Comprehensive QA Report | HEAD_MATCH | `4f21288f2d1520d67422e541af6104c2a39b3be7935fe5d42a4d081ebb5c33c5` | B10 |
| 168 | `docs/qa/gods-eye-view-integration-qa.md` | God's Eye View & Spatial Intelligence Integration QA Matrix | HEAD_MATCH | `e7f99fc0972a6219f598a21a808dd539177a1abd0f9dd0ba13e22845b6e7e89d` | B10 |
| 169 | `docs/security/24-hour-architectural-security-audit.md` | 24-Hour Architectural & Security Audit Report | HEAD_MATCH | `0586a82354082307d3edc1fc0389d2998a8e7695e843afdfb2ec94f8af44d786` | B4 |
| 170 | `docs/security/SECRETS_MANAGEMENT.md` | CapeWise Urban Property Intelligence — Secrets Management & Governance | HEAD_MATCH | `7eddf460ea3ca19db2b5b4b3cecea59426070b302ae30a9000d801b37216d91d` | B4 |
| 171 | `docs/security/auth-propagation.md` | Tenant Context Authentication Propagation Plan | HEAD_MATCH | `2f4f4a141aac095e69f0e4ead6ff35c25cb7133bd5c8e5992bea1a194fb71b9a` | B4 |
| 172 | `docs/security/firestore-tenant-scoping.md` | Firestore Multi-Tenant Security & Scoping Mandate | HEAD_MATCH | `d826a783f3857d4ee56d5d7d5f42d166c059ae94092f916e91181162fdf4f613` | B4 |
| 173 | `docs/specifications/01-PRODUCT-REQUIREMENTS.md` | Capewise Product Requirements Document | HEAD_MATCH | `6d1ce0cee5bcd0fe33ce897c2c6aa5393303601bf4b8d5c90472f9fad660c267` | B11 |
| 174 | `docs/specifications/02-TECHNICAL-REQUIREMENTS.md` | Capewise Technical Requirements Document | HEAD_MATCH | `5e09278073bfdd74d57b4c2c582bc1b6540a3e5a342b1b94fc310930361690f4` | B11 |
| 175 | `docs/specifications/03-APP-FLOW.md` | Capewise Application Flow Specification | HEAD_MATCH | `5548b6d5d7d1c14f7ec2641883f6c025422eb90ad5e5e733eef7bec5bc9aecff` | B11 |
| 176 | `docs/specifications/04-DESIGN-BRIEF.md` | Capewise Design Brief | HEAD_MATCH | `8e68fa795c07fc2b55a4391b353553fb5e5b54f9f9740f4d9da335dc2b405037` | B11 |
| 177 | `docs/specifications/05-BACKEND-SCHEMA.md` | Capewise Backend Schema and Data Model | HEAD_MATCH | `be2d206e16342037e49d0de8ab55acc479c9d2c14fc5f0ce218e100e12cc933a` | B11 |
| 178 | `docs/specifications/06-IMPLEMENTATION-PLAN.md` | Capewise Implementation Plan | HEAD_MATCH | `8cda436546383d847ae891f2dca7a936009a4c3895dbdaeb71080d16d0095788` | B11 |
| 179 | `docs/specifications/07-COMMERCIAL-FEATURE-BLUEPRINT.md` | 07 — Commercial Feature Blueprint (PDF Mirror) | HEAD_MATCH | `99b3b64b16fd8863a79c5ad99890bae0ee1226b01f61f3b99e8b5910110a2ebb` | B11 |
| 180 | `docs/specifications/evidence/01-auth-roles.md` | Evidence Pack 01 — Authentication, Authorization, Tenancy, Roles | HEAD_MATCH | `36113d3e1735220310cf19280ae41b65b2de6c7c80b84f70795d47450957da38` | B11 |
| 181 | `docs/specifications/evidence/02-api-server.md` | Evidence Pack 02 — API Server (Express API surface) | HEAD_MATCH | `c903bca91cf86dcccf118b5d5af5267106272350eacfccaec0207de93df7821d` | B11 |
| 182 | `docs/specifications/evidence/03-data-model.md` | Evidence Pack 03 — Data Model & Persistence | HEAD_MATCH | `10545b36771e577d56c4d0015986cc22cfd67f823d3be85e28ffc17fc333fae5` | B11 |
| 183 | `docs/specifications/evidence/04-routes-ui.md` | Evidence Pack 04 — routes-ui (routes, screens, navigation shell) | HEAD_MATCH | `fc68ca8b2361c8751178e26a44b9acc6e214a61bb71e7d40fc2b7907ae2a73df` | B11 |
| 184 | `docs/specifications/evidence/05-gis-map.md` | Evidence Pack — DOMAIN: gis-map | HEAD_MATCH | `cb09603af27d36a0ccafc6bb41f9c3eeb6995b1e4e41112f06766b2ee4aea400` | B11 |
| 185 | `docs/specifications/evidence/06-agent-ai.md` | Evidence Pack 06 — DOMAIN: agent-ai (AI integration + agent engine) | HEAD_MATCH | `084337980d2252f1cc32eac2e2e164cdb2a2680efed59ecae58fba2c54c79ae4` | B11 |
| 186 | `docs/specifications/evidence/07-sources-data.md` | Evidence Pack 07 — sources-data (External Data Sources, Ingestion, Search) | HEAD_MATCH | `f55f19322528b524a36e0cb815fc39848050d9f9ca5b7569254a971b3bc633e2` | B11 |
| 187 | `docs/specifications/evidence/08-quality-ops.md` | Evidence Pack 08 — quality-ops (Testing, CI/CD, Deployment, Observability, Ops) | HEAD_MATCH | `cbbfb5101949cfac9e095dd00cd6edfdda6e65d2c8f5170e35dabde7202cc4fd` | B11 |
| 188 | `docs/specifications/evidence/09-design-system.md` | 09 — DESIGN SYSTEM / UI PRIMITIVES / ACCESSIBILITY / RESPONSIVE | HEAD_MATCH | `cdcb3d3f60631a88be50b9bc416a82d2885b3af9f9613a719fdd620f66b8a0aa` | B11 |
| 189 | `docs/specifications/evidence/10-docs-history.md` | Evidence Pack 10 — docs-history: Existing Documentation, Product Intent, Debt Signals, Direction | HEAD_MATCH | `93e31c8d9036fb2bd108711e004e5dddb87e4417ad8503eedd6932a385111535` | B11 |
| 190 | `docs/specifications/evidence/CONTRACT.md` | CapeWise Specification Suite — Coordination Contract (draft v0.1) | HEAD_MATCH | `fc067c8114af81339d53ad681f073ca8beee1d3940b658ea168e34ab485c7e40` | B11 |
| 191 | `docs/specifications/evidence/README.md` | Forensic evidence packs | HEAD_MATCH | `9e0b715b02b99cde4362f97698877c0c4fa767658a1f1cdb64e15b3c845789f1` | B11 |
| 192 | `docs/specifications/evidence/entity-registry.md` | Entity Registry — derived first-hand (firestore.rules + src/db/schema.ts), 2026-10-07 | HEAD_MATCH | `a1023a81ccb3dafcd5a07da250ae5cd5c2934f154971aa0a6e7b7ead370bb4e9` | B11 |
| 193 | `docs/specifications/evidence/verified-core.md` | Verified Core Facts (first-hand, main agent) — 2026-10-07 | HEAD_MATCH | `c3356a5600c8c52300e8b201e3b97b6e296afd353b4673f8b7842c040e91dc6f` | B11 |
| 194 | `docs/ui-ux/audit.md` | CapeWise — UI/UX & Engineering Audit | HEAD_MATCH | `d0268816a1d48d4d58ba7f0725e723bbcf3b7b200d96bf8fbc2f9f8854060ed6` | B1 |
| 195 | `docs/ui-ux/geospatial-data-providers.md` | CapeWise Geospatial Data Providers — Phase 0 Gap Analysis (2026-09-04) | HEAD_MATCH | `33b704e286507854a411df8c328d22540564a47f0aa6448050c008762fbd2960` | B1 |
| 196 | `docs/ui-ux/landing-transformation/00-DISCOVERY.md` | Landing Page Transformation — Discovery & Product Truth | HEAD_MATCH | `02229157f04878f4d9f125e05e0b1fef9560304c393f11e1e838060684ca5a65` | B1 |
| 197 | `docs/ui-ux/landing-transformation/01-DESIGN-AND-PLAN.md` | Landing Page — Design Directions & Implementation Plan | HEAD_MATCH | `0a8d5e8736dc2fc4ecc563084bc49692558d6b39fb76c2818e08c833f95145fd` | B1 |
| 198 | `docs/ui-ux/landing-transformation/02-VERIFICATION.md` | Landing Transformation — Verification Record | HEAD_MATCH | `2492824350fcdaa281c1711143c904e96b3bdaa1f722a5f9d22ba3dacb420fab` | B1 |
| 199 | `docs/ui-ux/roadmap.md` | CapeWise UI/UX Modernization Roadmap | HEAD_MATCH | `bfee635f77e6baa900e56e55b74d3203d4a96fab620d2a4df4668cbe262dd662` | B1 |
