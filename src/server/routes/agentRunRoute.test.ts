/**
 * ============================================================
 * FILE: src/server/routes/agentRunRoute.test.ts
 * PURPOSE:
 *   HTTP integration tests for POST /api/agent/run verifying active
 *   wall-clock deadline enforcement (HTTP 504 AGENT_RUN_TIMEOUT + signal
 *   abort) and GovernanceAdapter propagation into createEngine.
 *
 * RESPONSIBILITIES:
 *   - Verify stalled agent runs abort cleanly at runDeadlineMs and return 504.
 *   - Verify GovernanceAdapter is passed through to createEngine.
 *   - Verify fast runs complete normally with HTTP 200 and clean up timers.
 *
 * ARCHITECTURE ROLE:
 *   CI-discoverable offline HTTP integration suite for agentRunRoute.ts.
 *
 * KEY ELEMENTS:
 *   - Ephemeral Express server harness
 *   - Wall-clock deadline timeout test
 *   - Governance propagation test
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *   - ./agentRunRoute.ts
 *   - ../../agent-core/index.ts
 *
 * DATA FLOW:
 *   Input: JSON POSTs to /api/agent/run
 *   Output: HTTP 200 { run } or HTTP 504 { code: 'AGENT_RUN_TIMEOUT' }
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for unified tenant quota and governance gateway.
 *
 * AI AGENT NOTES:
 *   - Runs fully offline via tsx --test.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import express from 'express';
import type { Server } from 'node:http';
import { createAgentRunHandler, type AgentRunRouteDeps } from './agentRunRoute.ts';
import {
  createLocalGovernanceAdapter,
  type AgentEngineDeps,
  type AgentRunResult,
  type AgentToolContext,
  type GovernanceAdapter,
  type RunRequest,
} from '../../agent-core/index.ts';

async function withServer(
  deps: AgentRunRouteDeps,
  fn: (baseUrl: string) => Promise<void>
) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { auth: unknown }).auth = {
      decodedToken: { uid: 'user-1', tenantId: 'tenant-1' },
      identity: { tenantId: 'tenant-1' },
    };
    next();
  });
  app.post('/api/agent/run', createAgentRunHandler(deps));

  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    server.close();
    throw new Error('Failed to bind ephemeral port');
  }
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('agentRunRoute wall-clock deadline & governance', () => {
  it('aborts a stalled run at runDeadlineMs and returns HTTP 504 AGENT_RUN_TIMEOUT', async () => {
    let signalAborted = false;

    await withServer(
      {
        runDeadlineMs: 40,
        createEngine: (() => ({
          run: async (_req: RunRequest, ctx: AgentToolContext) => {
            return new Promise<AgentRunResult>((_resolve, reject) => {
              ctx.signal?.addEventListener('abort', () => {
                signalAborted = true;
                const err = new Error('Agent run aborted');
                err.name = 'AbortError';
                reject(err);
              });
            });
          },
        })) as unknown as AgentRunRouteDeps['createEngine'],
      },
      async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/agent/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: 'what is the zoning at this point' }),
        });

        assert.equal(res.status, 504);
        const body = (await res.json()) as { code: string; error: string };
        assert.equal(body.code, 'AGENT_RUN_TIMEOUT');
        assert.equal(signalAborted, true, 'abort signal must fire on deadline');
      }
    );
  });

  it('injects GovernanceAdapter into createEngine and returns HTTP 200 on completion', async () => {
    const governance: GovernanceAdapter = createLocalGovernanceAdapter({
      dailySpendLimitCent: 300,
    });
    let receivedGovernance: GovernanceAdapter | undefined;

    await withServer(
      {
        governance,
        runDeadlineMs: 5000,
        createEngine: ((engineDeps: AgentEngineDeps) => {
          receivedGovernance = engineDeps.governance;
          return {
            run: async (req: RunRequest): Promise<AgentRunResult> => ({
              traceId: 'trace-ok',
              plan: { intent: 'zoning_at_point', query: req.query, steps: [] },
              stepResults: [],
              answer: 'SR1',
              evidence: [],
              totalCostCent: 5,
              converged: true,
              badges: [],
            }),
          };
        }) as unknown as AgentRunRouteDeps['createEngine'],
      },
      async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/agent/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: 'what is the zoning at this point' }),
        });

        assert.equal(res.status, 200);
        const body = (await res.json()) as { run: AgentRunResult };
        assert.equal(body.run.totalCostCent, 5);
        assert.equal(receivedGovernance, governance);
      }
    );
  });
});
