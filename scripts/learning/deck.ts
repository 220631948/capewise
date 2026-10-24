/**
 * ============================================================
 * FILE: scripts/learning/deck.ts
 * PURPOSE:
 *   Typed definition and validation boundary for the Agent Learning
 *   System's nine recall cards. This module is data plus schema only;
 *   it does not read or write review state.
 * RESPONSIBILITIES:
 *   - Export the card/domain/option types used by the selector and CLI.
 *   - Hold the nine canonical failure-pattern cards.
 *   - Validate card shape, domain balance, option integrity and source paths.
 * ARCHITECTURE ROLE:
 *   Leaf module consumed by select.ts, recall.ts and learning.test.ts.
 * KEY ELEMENTS:
 *   - Domain, OptionId, LearningCard
 *   - DECK
 *   - validateDeck()
 * DEPENDENCIES:
 *   - node:path and node:fs for source-path existence checks
 *   - zod for structural validation
 * DATA FLOW:
 *   Input: in-memory card definitions and a repository root.
 *   Output: validated cards or a descriptive validation error.
 * CHANGE NOTES:
 *   - 2026-10-21: created for TOOL-LEARN-001; the nine cards and
 *     validation rules implement the approved design.
 * AI AGENT NOTES:
 *   - Cards cite canonical owners; do not restate whole policies here.
 *   - Never add secrets, PII, or user-specific data to a card.
 *   - Keep one decision per card and distractors grounded in real failures.
 * ============================================================
 */

import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { z } from 'zod';

export type Domain = 'security' | 'spatial' | 'workflow';
export type OptionId = 'a' | 'b' | 'c' | 'd';

export interface LearningCard {
  id: string;
  domain: Domain;
  title: string;
  paths: string[];
  question: string;
  options: { id: OptionId; text: string }[];
  correct: OptionId;
  explanation: string;
  source: string;
  evidence: string;
  failure: string;
}

const optionSchema = z.object({
  id: z.enum(['a', 'b', 'c', 'd']),
  text: z.string().min(1),
});

const cardSchema = z.object({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  domain: z.enum(['security', 'spatial', 'workflow']),
  title: z.string().min(1),
  paths: z.array(z.string().min(1)).min(1),
  question: z.string().min(1),
  options: z.array(optionSchema).min(3).max(4),
  correct: z.enum(['a', 'b', 'c', 'd']),
  explanation: z.string().min(1),
  source: z.string().min(1),
  evidence: z.string().min(1),
  failure: z.string().min(1),
});

export const DECK: LearningCard[] = [
  {
    id: 'vite-secret-boundary',
    domain: 'security',
    title: 'Vite secret boundary',
    paths: ['.env.example', 'src/', 'server.ts'],
    question: 'A new integration needs a private service-account key. Where should it live?',
    options: [
      {
        id: 'a',
        text: 'In `.env` as `VITE_EE_API_KEY`, so the browser can call the service directly.',
      },
      {
        id: 'b',
        text: 'In the server environment as `GOOGLE_EARTH_ENGINE_API`, read only by `server.ts`.',
      },
      {
        id: 'c',
        text: 'In `src/config.ts` as a constant, so both client and server can import it.',
      },
      {
        id: 'd',
        text: 'In a Firestore settings document, so admins can rotate it without a deploy.',
      },
    ],
    correct: 'b',
    explanation:
      'Vite exposes every `VITE_` variable to the browser bundle. A private key must stay server-only and be read by the Express proxy. `GOOGLE_EARTH_ENGINE_API` is the documented server-only name; client code calls the proxy, not the upstream service.',
    source: 'docs/engineering/ENVIRONMENT_VARIABLES.md',
    evidence: 'AGENTS.md §6; scripts/qa/verify-vite-secret-names.mjs',
    failure:
      'A `VITE_`-prefixed private key ships to the browser; this repository removed unused `VITE_EE_*` and `VITE_EARTH_ENGINE_*` names for that reason.',
  },
  {
    id: 'tenant-isolation-triangle',
    domain: 'security',
    title: 'Tenant isolation triangle',
    paths: ['server.ts', 'firestore.rules', 'storage.rules', 'src/services/', 'src/pages/app/'],
    question: 'An admin-only export button is hidden for non-admin users. Is the tenant boundary enforced?',
    options: [
      { id: 'a', text: 'Yes. If the button is not rendered, the action cannot happen.' },
      {
        id: 'b',
        text: 'No. Enforce verified claims, a server-side `tenantId` scope, and the storage path on every read and write.',
      },
      {
        id: 'c',
        text: 'No. Add a client-side route guard and keep the API unchanged.',
      },
      { id: 'd', text: 'Yes, provided the user is authenticated.' },
    ],
    correct: 'b',
    explanation:
      'Hiding UI is not authorization. The enforcement triangle is authentication and claims, the server/database query scope, and the storage path; all three must agree. A hidden button can still be called directly.',
    source: 'docs/engineering/domains/tenancy-and-authorization.md',
    evidence: 'AGENTS.md §6; firestore.rules; server.ts',
    failure: 'Treating a hidden button or a client route guard as a tenant boundary.',
  },
  {
    id: 'role-escalation-write',
    domain: 'security',
    title: 'Role escalation write',
    paths: ['firestore.rules', 'server.ts', 'src/lib/adminEmails.ts', 'src/contexts/'],
    question:
      'A standard user updates their own profile document. Which field must the write rule freeze unless the writer is `super_admin`?',
    options: [
      { id: 'a', text: '`displayName`' },
      { id: 'b', text: '`role`' },
      { id: 'c', text: '`avatarUrl`' },
      { id: 'd', text: '`lastSeenAt`' },
    ],
    correct: 'b',
    explanation:
      'A user must not be able to escalate their own role. Firestore rules must verify `request.resource.data.role == resource.data.role` unless the writer is `super_admin`. Membership changes are separate authorized operations, not a self-service profile update.',
    source: 'firestore.rules',
    evidence: 'AGENTS.md §6; docs/engineering/domains/tenancy-and-authorization.md',
    failure: 'A profile-update rule that checks authentication but allows `role` to change.',
  },
  {
    id: 'rates-canonical',
    domain: 'spatial',
    title: 'Canonical statutory rates',
    paths: ['src/services/', 'server.ts', 'src/components/'],
    question: 'A new export needs the FY2025 residential rate factor. What should the code call?',
    options: [
      { id: 'a', text: 'Use the literal `0.0063`, because the factor is stable.' },
      {
        id: 'b',
        text: 'Call `coctFY2025()` or `computeValuationMatrix`, which owns the statutory bands.',
      },
      {
        id: 'c',
        text: 'Copy the factor from an existing component so the export matches the UI.',
      },
      {
        id: 'd',
        text: 'Read the factor from a client-side constant to avoid a network call.',
      },
    ],
    correct: 'b',
    explanation:
      'Rate factors are statutory data with temporal bands. `coctFY2025()` is the canonical FY2025 entry point; UI, exports, and services must delegate rather than restate the factor. A literal can silently diverge when the bands change.',
    source: 'src/services/SpatialComputationService.ts',
    evidence: 'AGENTS.md §5; docs/audits/IMPLEMENTATION_VERIFICATION_MATRIX.md',
    failure:
      'Hardcoded rate factors in UI, exports, or service wrappers; this repository has a documented rate-hardcoding incident.',
  },
  {
    id: 'coordinate-order',
    domain: 'spatial',
    title: 'Coordinate order and CRS boundary',
    paths: [
      'src/services/',
      'src/components/map/',
      'src/pages/app/MapPage.tsx',
      'server.ts',
    ],
    question:
      'An upstream API returns EPSG:3857 coordinates. What is the correct behavior at the GeoJSON/interchange boundary?',
    options: [
      { id: 'a', text: 'Pass them to MapLibre as GeoJSON; it projects internally.' },
      {
        id: 'b',
        text: 'Transform them to EPSG:4326 `[longitude, latitude]` before the boundary.',
      },
      { id: 'c', text: 'Swap latitude and longitude, then store them as WGS84.' },
      { id: 'd', text: 'Clamp latitude to ±85.0511 and keep the projected values.' },
    ],
    correct: 'b',
    explanation:
      'The interchange and storage boundary is EPSG:4326 with `[longitude, latitude]`. Projected upstream data must be transformed before it becomes GeoJSON. `toEPSG3857` throws on latitude beyond ±85.0511; it does not clamp, so option d is wrong twice.',
    source: 'docs/engineering/domains/spatial-and-projections.md',
    evidence: 'AGENTS.md §3; docs/decisions/ADR-002-spatial-coordinate-contract.md',
    failure:
      'Passing EPSG:3857 coordinates as GeoJSON, swapping lat/lng, or describing the projection helper as clamping.',
  },
  {
    id: 'provenance-before-number',
    domain: 'spatial',
    title: 'Provenance before number',
    paths: ['src/agent-core/', 'src/services/geminiService.ts', 'src/services/planning/'],
    question:
      'No parcel record is available, but the user asks for a numeric valuation. What is the correct response?',
    options: [
      { id: 'a', text: 'Estimate a number and label it "AI-generated insight".' },
      {
        id: 'b',
        text: 'State the evidence gap and decline to assert a numeric valuation, zoning code, area, or coordinate.',
      },
      { id: 'c', text: 'Use a nearby suburb average without a source.' },
      { id: 'd', text: 'Return a range without provenance so the user can decide.' },
    ],
    correct: 'b',
    explanation:
      'An agent is forbidden from asserting numeric valuations, zoning codes, areas, or coordinates without verifiable evidence. The "AI-generated insight" label applies to allowed estimates, not to inventing a parcel-level number. State what is missing and what evidence would resolve it.',
    source: 'docs/architecture/provenance-model.md',
    evidence: 'AGENTS.md §13; docs/specifications/REPORTING_AND_PROVENANCE.md',
    failure:
      'Producing a plausible parcel-level number from general knowledge or an unsourced suburb average.',
  },
  {
    id: 'verify-before-done',
    domain: 'workflow',
    title: 'Verify before saying done',
    paths: ['src/', 'server.ts', 'scripts/', 'docs/'],
    question:
      'Source inspection suggests a fix is correct, but you have not run the gates. What can you claim?',
    options: [
      { id: 'a', text: '"Fixed" — the code path is clear.' },
      { id: 'b', text: '"Verified in source" — inspection is verification.' },
      {
        id: 'c',
        text: '"Implemented, not yet verified" — then run the relevant gates before claiming fixed.',
      },
      { id: 'd', text: '"Production ready" — the change is small.' },
    ],
    correct: 'c',
    explanation:
      'Verification requires running the strongest practical checks. An unrun check is never a pass, and "verified in source" is not a verification result. Report what was changed, what was run, and what remains unverified.',
    source: 'docs/engineering/AI-AGENT-GOVERNANCE.md',
    evidence: 'AGENTS.md §10, §18.6, §18.9',
    failure:
      'Claiming fixed, working, or resolved from code inspection alone; this repository has a documented false "verified" incident.',
  },
  {
    id: 'phantom-scripts',
    domain: 'workflow',
    title: 'Phantom npm scripts',
    paths: ['package.json', 'docs/', 'scripts/', 'README.md'],
    question:
      'You want to document `npm run test:security` as a required gate. What must you do first?',
    options: [
      { id: 'a', text: 'Document it; CI will create the script later.' },
      {
        id: 'b',
        text: 'Check `package.json`; if the script does not exist, use the real script or remove the claim.',
      },
      { id: 'c', text: 'Add it to the README and open a follow-up issue.' },
      { id: 'd', text: 'Assume it exists because another document mentions it.' },
    ],
    correct: 'b',
    explanation:
      'A documented script that `package.json` does not define is a phantom gate. `scripts/qa/verify-documented-scripts.mjs` exists to catch this. Cite the real script or delete the claim; never preserve a phantom gate because it sounds authoritative.',
    source: 'scripts/qa/verify-documented-scripts.mjs',
    evidence: 'AGENTS.md §11; package.json',
    failure:
      'Scripts such as `test:security`, `test:cct`, and `test:planning` were documented as gates for months while never existing in `package.json`.',
  },
  {
    id: 'trunk-and-staging',
    domain: 'workflow',
    title: 'Trunk and staging discipline',
    paths: ['.github/', 'scripts/', 'docs/engineering/'],
    question: 'You are about to commit a multi-file change. Which workflow is allowed?',
    options: [
      { id: 'a', text: '`git add -A` on the current branch, then commit.' },
      {
        id: 'b',
        text: 'Resolve trunk with `git rev-parse --abbrev-ref origin/HEAD`; if on trunk, branch first; stage explicit paths; commit with a conventional title.',
      },
      { id: 'c', text: 'Commit directly to `master`; branch protection will catch it.' },
      { id: 'd', text: '`git reset --hard` to clean unrelated files, then reapply your changes.' },
    ],
    correct: 'b',
    explanation:
      'Never commit directly to trunk; resolve trunk dynamically rather than hardcoding a branch name. Stage explicit paths, never blanket-stage, and preserve unrelated work. A hard reset can destroy user changes and is prohibited without explicit authorization.',
    source: 'docs/engineering/domains/git-and-ci.md',
    evidence: 'AGENTS.md §11, §18.3; docs/engineering/SECURITY_AND_GIT_GATES.md',
    failure: 'Committing on trunk, using `git add -A`, or hard-resetting a dirty tree.',
  },
];

export function validateDeck(cards: LearningCard[] = DECK, repoRoot = process.cwd()): void {
  const errors: string[] = [];

  if (cards.length !== 9) {
    errors.push(`deck must contain 9 cards, found ${cards.length}`);
  }

  const domainCounts: Record<Domain, number> = { security: 0, spatial: 0, workflow: 0 };
  const seenIds = new Set<string>();

  cards.forEach((card, index) => {
    const parsed = cardSchema.safeParse(card);
    if (!parsed.success) {
      const issues = parsed.error.issues
        .map((issue) => `${issue.path.join('.') || 'card'}: ${issue.message}`)
        .join('; ');
      errors.push(`card ${index} (${card.id || 'unknown'}) has invalid shape: ${issues}`);
      return;
    }

    domainCounts[card.domain] += 1;

    if (seenIds.has(card.id)) {
      errors.push(`duplicate card id: ${card.id}`);
    }
    seenIds.add(card.id);

    const optionIds = new Set<string>();
    for (const option of card.options) {
      if (optionIds.has(option.id)) {
        errors.push(`card ${card.id} has duplicate option id: ${option.id}`);
      }
      optionIds.add(option.id);
    }

    if (!optionIds.has(card.correct)) {
      errors.push(`card ${card.id} correct option ${card.correct} is absent`);
    }

    if (card.paths.length === 0) {
      errors.push(`card ${card.id} has empty paths`);
    }

    if (isAbsolute(card.source) || card.source.split(/[\\/]/).includes('..')) {
      errors.push(`card ${card.id} source must be repo-relative: ${card.source}`);
    } else if (!existsSync(join(repoRoot, card.source))) {
      errors.push(`card ${card.id} source does not exist: ${card.source}`);
    }
  });

  for (const [domain, count] of Object.entries(domainCounts) as [Domain, number][]) {
    if (count !== 3) {
      errors.push(`domain ${domain} must have 3 cards, found ${count}`);
    }
  }

  if (errors.length > 0) {
    throw new Error(`Invalid learning deck:\n- ${errors.join('\n- ')}`);
  }
}
