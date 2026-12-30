/**
 * ============================================================
 * FILE: scripts/poc6-demo.ts
 * PURPOSE:
 *   POC 6 smoke test: run the agent-core engine end-to-end against a
 *   natural-language Cape Town query without needing Firebase or the
 *   Express server running. Exercises the deterministic planner, the
 *   tool registry, and the loop's $step input resolution with a REAL
 *   HTTP fetch to the CoCT FeatureServer, then prints the evidence trail.
 *
 * RESPONSIBILITIES:
 *   - Bootstrap AgentEngineDeps with node global fetch + crypto.
 *   - Execute "parcels within 500m of rail stations in Cape Town CBD".
 *   - Print plan steps, step results, evidence items, badges, cost.
 *
 * ARCHITECTURE ROLE:
 *   Developer-facing harness for agent-core. Runs via tsx:
 *     npx tsx scripts/poc6-demo.ts
 *   Proves Tier 0 (computed) + Tier 1 (cct-open-data) evidence flows and
 *   the plan -> execute -> observe -> reflect loop before server wiring.
 *
 * KEY ELEMENTS:
 *   - main(): runs the engine and serializes the run result to stdout.
 *
 * DEPENDENCIES:
 *   - ../src/agent-core/index.ts (createEngine, RunRequest)
 *   - node:crypto (randomUUID)
 *   - global fetch (Node 18+)
 *
 * DATA FLOW:
 *   Input:
 *     Cemented demo query + CBD center [18.4241, -33.9249].
 *   Output:
 *     Console JSON with AgentRunResult (steps, evidence, answer, badges).
 *
 * CHANGE NOTES:
 *   - 2026-09-06: V0 POC 6 demo harness.
 *
 * AI AGENT NOTES:
 *   - Requires network egress to services6.arcgis.com; offline runs will
 *     push the cct_parcels step to ok:false and badge 'partial' — that is
 *     the intended evidence-or-general-knowledge behavior (D14), not a bug.
 *   - Demo query intentionally triggers the parcels_in_buffer intent so the
 *     buffer -> parcels -> intersection pipeline is observable.
 * ============================================================
 */
import { randomUUID } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import { createEngine } from '../src/agent-core/index.ts';
import type { RunRequest } from '../src/agent-core/index.ts';

async function main(): Promise<void> {
  const engine = createEngine({
    fetch: globalThis.fetch.bind(globalThis),
    now: () => new Date(),
    newId: () => randomUUID(),
    resolveHost: (hostname) => dnsLookup(hostname, { all: true }),
  });

  const request: RunRequest = {
    query: 'parcels within 500m of rail stations in Cape Town CBD',
    center: [18.4241, -33.9249],
  };

  const run = await engine.run(
    request,
    {
      userId: 'poc6-demo',
      tenantId: 'demo',
      sessionId: 'poc6-1',
      traceId: randomUUID(),
      budgetRemainingCent: 200,
    }
  );

  console.log('PLAN:');
  for (const step of run.plan.steps) {
    console.log(`  [${step.stepId}] ${step.toolName} :: ${step.rationale}`);
  }

  console.log('\nSTEPS:');
  for (const step of run.stepResults) {
    const text = step.result?.content.find((c) => c.type === 'text');
    console.log(`  ${step.stepId} ${step.toolName}: ${step.ok ? 'ok' : 'FAILED'} ${step.error ?? ''}`);
    if (text && text.type === 'text') {
      console.log(`    ${text.text.slice(0, 160)}`);
    }
  }

  console.log(`\nEVIDENCE: ${run.evidence.length} item(s)`);
  for (const item of run.evidence) {
    console.log(`  tier=${item.tier} src=${item.source} tool=${item.toolName} id=${item.id}`);
    for (const assertion of item.assertions) {
      console.log(`    - ${assertion.slice(0, 160)}`);
    }
  }

  console.log(`\nCOST: ${run.totalCostCent} cents (ZAR)`);
  console.log(`CONVERGED: ${run.converged}`);
  console.log(`BADGES: ${run.badges.join(', ') || '(none)'}`);
  console.log('\nANSWER:');
  console.log(run.answer);
}

main().catch((err) => {
  console.error('POC 6 demo failed:', err);
  process.exitCode = 1;
});