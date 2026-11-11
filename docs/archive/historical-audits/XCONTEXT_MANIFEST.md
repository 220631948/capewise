<!--
FILE: docs/archive/historical-audits/XCONTEXT_MANIFEST.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Recommended XContext Export

## Tier 1 — Essential Context
Files the AI assistant should almost always receive.

- README.md
- docs/product/CAPEWISE_PROJECT_DOCUMENTATION.md
- AGENTS.md
- CLAUDE.md
- package.json
- tsconfig.json
- src/index.css
- src/App.tsx
- src/main.tsx
- server.ts

## Tier 2 — Important Technical Context
Files useful for deeper technical questions.

- src/components/landing/
- src/components/landing/spatial/
- src/services/SpatialComputationService.ts
- src/agent-core/
- src/types/
- src/utils/
- firebase.json
- .firebaserc
- firebase-applet-config.json
- docs/product/implementation-roadmap.md

## Tier 3 — Specialized Context
Files needed only for questions about specific subsystems.

### Frontend
- src/pages/
- src/components/ (excluding landing and spatial if already covered)
- src/contexts/
- src/layouts/

### Backend
- src/backend/
- src/db/
- functions/

### AI/LLM
- src/agent-core/
- src/utils/apiConfig.ts
- src/utils/geminiService.ts
- src/utils/firebaseAi.ts

### Deployment
- firebase/
- .firebaserc
- firebase-applet-config.json
- azure/ (if exists)

### Infrastructure
- docs/architecture/
- .omg/state/

### Testing
- src/services/planning/capewise-quality.regression.test.ts
- e2e-verification/
- playwright.config.ts

## Exclude From XContext
Do not recommend exporting files such as:

- Secrets
- `.env` files containing credentials
- Private keys
- Certificates containing sensitive material
- Huge generated files
- Build artifacts
- Dependency directories
- caches
- binaries
- temporary files
- logs
- user-specific data
- unrelated assets
- duplicated generated documentation

Specifically exclude:
- node_modules/
- dist/
- lib/
- .git/
- .hermes/
- .ai-memory/
- .claude/worktrees/
- coverage/
- *.lock (package-lock.json, yarn.lock)
- .env*
- *.key
- *.pem
- *.cer
- *.crt

## Recommended Default XContext Set
The smallest practical set of files that gives an AI web chat assistant strong project understanding without unnecessary repository noise:

- README.md
- docs/product/CAPEWISE_PROJECT_DOCUMENTATION.md
- AGENTS.md
- CLAUDE.md
- package.json
- tsconfig.json
- src/index.css
- src/App.tsx
- src/main.tsx
- server.ts
- src/components/landing/HeroSection.tsx
- src/components/landing/spatial/SpatialPrimitives.tsx
- src/services/SpatialComputationService.ts
- src/agent-core/loop.ts
- src/types/spatial.ts