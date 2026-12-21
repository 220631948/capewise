/**
 * ============================================================
 * FILE: src/hooks/usePermitwiseJob.ts
 * PURPOSE:
 *   React hook for managing PermitWise asynchronous feasibility assessment
 *   jobs, status polling, and multi-stage execution progress (PBI-034).
 *
 * ARCHITECTURE ROLE:
 *   Client-side async orchestration layer that enqueues jobs via
 *   POST /api/permitwise/feasibility/assess and polls GET /api/permitwise/jobs/:jobId
 *   with cooperative cancellation and exponential backoff.
 *
 * CHANGE NOTES:
 *   - 2026-10-31: Authored for PBI-034 under QDR-107.
 * ============================================================
 */

import { useState, useCallback, useRef, useEffect } from 'react';
import type {
  PermitwiseJobRecord,
  PermitwiseJobStatus,
  PermitwiseJobStage,
} from '@/services/permitwise/PermitwiseJobService';

export interface UsePermitwiseJobOptions {
  pollingIntervalMs?: number;
  maxPollAttempts?: number;
  onCompleted?: (result: Record<string, unknown>) => void;
  onError?: (error: string) => void;
}

export interface UsePermitwiseJobReturn {
  job: PermitwiseJobRecord | null;
  status: PermitwiseJobStatus | 'IDLE';
  currentStage: PermitwiseJobStage | 'IDLE';
  stageProgressPercent: number;
  isLoading: boolean;
  error: string | null;
  startAssessment: (
    sg26: string,
    proposal?: Record<string, unknown>,
    force?: boolean
  ) => Promise<string | null>;
  cancelAssessment: () => void;
  reset: () => void;
}

export function usePermitwiseJob(options: UsePermitwiseJobOptions = {}): UsePermitwiseJobReturn {
  const { pollingIntervalMs = 2000, maxPollAttempts = 30, onCompleted, onError } = options;

  const [job, setJob] = useState<PermitwiseJobRecord | null>(null);
  const [status, setStatus] = useState<PermitwiseJobStatus | 'IDLE'>('IDLE');
  const [currentStage, setCurrentStage] = useState<PermitwiseJobStage | 'IDLE'>('IDLE');
  const [stageProgressPercent, setStageProgressPercent] = useState<number>(0);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const activeJobIdRef = useRef<string | null>(null);
  const pollTimerRef = useRef<NodeJS.Timeout | null>(null);
  const pollAttemptsRef = useRef<number>(0);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const reset = useCallback(() => {
    stopPolling();
    activeJobIdRef.current = null;
    pollAttemptsRef.current = 0;
    setJob(null);
    setStatus('IDLE');
    setCurrentStage('IDLE');
    setStageProgressPercent(0);
    setIsLoading(false);
    setError(null);
  }, [stopPolling]);

  const pollJobStatus = useCallback(
    async (jobId: string) => {
      if (activeJobIdRef.current !== jobId) return;

      pollAttemptsRef.current += 1;
      if (pollAttemptsRef.current > maxPollAttempts) {
        setIsLoading(false);
        setError('Assessment timed out while waiting for server response');
        stopPolling();
        onError?.('Assessment timed out');
        return;
      }

      try {
        const response = await fetch(`/api/permitwise/jobs/${jobId}`, {
          headers: { 'Content-Type': 'application/json' },
        });

        if (!response.ok) {
          if (response.status === 404) {
            throw new Error('Job not found or access denied for this tenant');
          }
          throw new Error(`Failed to poll status: HTTP ${response.status}`);
        }

        const data = (await response.json()) as PermitwiseJobRecord & {
          retryAfterSeconds?: number;
        };

        if (activeJobIdRef.current !== jobId) return;

        setJob(data);
        setStatus(data.status);
        setCurrentStage(data.currentStage);
        setStageProgressPercent(data.stageProgressPercent || 0);

        if (data.status === 'COMPLETED') {
          setIsLoading(false);
          stopPolling();
          onCompleted?.(data.result || {});
          return;
        }

        if (data.status === 'FAILED') {
          setIsLoading(false);
          const failureMsg = data.error?.message || 'Assessment job execution failed';
          setError(failureMsg);
          stopPolling();
          onError?.(failureMsg);
          return;
        }

        // Schedule next poll using retry-after or configured interval
        const delay = data.retryAfterSeconds ? data.retryAfterSeconds * 1000 : pollingIntervalMs;
        pollTimerRef.current = setTimeout(() => {
          void pollJobStatus(jobId);
        }, delay);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        setIsLoading(false);
        stopPolling();
        onError?.(msg);
      }
    },
    [maxPollAttempts, pollingIntervalMs, onCompleted, onError, stopPolling]
  );

  const startAssessment = useCallback(
    async (
      sg26: string,
      proposal?: Record<string, unknown>,
      force = false
    ): Promise<string | null> => {
      reset();
      setIsLoading(true);

      try {
        const response = await fetch('/api/permitwise/feasibility/assess', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sg26, proposal, force }),
        });

        if (!response.ok) {
          const errData = (await response.json().catch(() => ({}))) as { error?: string };
          throw new Error(errData.error || `Server returned HTTP ${response.status}`);
        }

        const data = (await response.json()) as { jobId: string };
        activeJobIdRef.current = data.jobId;
        setStatus('QUEUED');
        setCurrentStage('QUEUED');
        setStageProgressPercent(10);

        // Begin polling
        pollAttemptsRef.current = 0;
        void pollJobStatus(data.jobId);
        return data.jobId;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        setIsLoading(false);
        onError?.(msg);
        return null;
      }
    },
    [pollJobStatus, onError, reset]
  );

  const cancelAssessment = useCallback(() => {
    stopPolling();
    activeJobIdRef.current = null;
    setIsLoading(false);
    setStatus('CANCELLED');
  }, [stopPolling]);

  useEffect(() => {
    return () => {
      stopPolling();
    };
  }, [stopPolling]);

  return {
    job,
    status,
    currentStage,
    stageProgressPercent,
    isLoading,
    error,
    startAssessment,
    cancelAssessment,
    reset,
  };
}
