/**
 * ============================================================
 * FILE: src/components/ai/AIStreamingText.tsx
 * PURPOSE:
 *   Presentational component that consumes an async generator of text
 *   chunks and incrementally renders streamed AI output as Markdown,
 *   with a streaming indicator and an attribution footer on completion.
 *
 * RESPONSIBILITIES:
 *   - Drains `streamGenerator` chunk-by-chunk, appending to local text
 *     state and re-rendering the Markdown as data arrives.
 *   - Shows a loader while streaming and a completion footer when done;
 *     calls `onComplete` on finish or error.
 *   - Guards against setState after unmount via an `isMounted` flag.
 *
 * ARCHITECTURE ROLE:
 *   Shared rendering primitive used by AI surfaces (e.g. InsightPanel)
 *   to display Gemini or heuristic streaming insights uniformly.
 *
 * KEY ELEMENTS:
 *   - `AIStreamingTextProps` (interface) — `streamGenerator:
 *     AsyncGenerator<string, void, unknown> | null`, `className?`,
 *     `onComplete?: () => void`.
 *   - `AIStreamingText` — React.FC<AIStreamingTextProps> (named export).
 *
 * DEPENDENCIES:
 *   - react (useEffect, useRef, useState)
 *   - react-markdown
 *   - lucide-react (Loader2, Sparkles)
 *   - `cn` from '@/lib/utils'
 *
 * DATA FLOW:
 *   Input:
 *     An async generator yielding string chunks.
 *   Output:
 *     Rendered Markdown block + status indicators; `onComplete` callback.
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Added explicit `streamError` state and `onRetry` prop. Stream
 *     failures now hide the completion footer, display an inline error alert
 *     (noting partial output if chunks already arrived), and render a retry
 *     button. Abandoned generators are closed on unmount/swap.
 *   - Retriggers only when a NEW generator reference is passed; callers
 *     must create a fresh generator to replay a stream.
 *   - Returns null when there is no generator, no accumulated text, and no error.
 *
 * AI AGENT NOTES:
 *   - Keep the unmount guard; leaking setState here causes React warnings.
 *   - Do not inject raw HTML — render through ReactMarkdown only.
 * ============================================================
 */

import React, { useState, useEffect } from 'react';
import ReactMarkdown from 'react-markdown';
import { cn } from '@/lib/utils';
import { AlertTriangle, Loader2, RefreshCw, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/Button';

export interface AIStreamingTextProps {
  streamGenerator: AsyncGenerator<string, void, unknown> | null;
  className?: string;
  onComplete?: () => void;
  onRetry?: () => void;
}

export const AIStreamingText: React.FC<AIStreamingTextProps> = ({
  streamGenerator,
  className,
  onComplete,
  onRetry,
}) => {
  const [text, setText] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const onCompleteRef = React.useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    let isMounted = true;

    const consumeStream = async () => {
      if (!streamGenerator) {
        setText('');
        setStreamError(null);
        setIsStreaming(false);
        return;
      }
      setText('');
      setStreamError(null);
      setIsStreaming(true);
      let hadError = false;
      try {
        for await (const chunk of streamGenerator) {
          if (!isMounted) break;
          // [BART] Update in chunks directly, works fine for most small summaries.
          setText((prev) => prev + chunk);
        }
      } catch (e) {
        hadError = true;
        console.error('Stream error:', e);
        if (isMounted) {
          const message =
            e instanceof Error && e.message.trim()
              ? e.message.trim()
              : 'Unable to complete AI synthesis stream.';
          setStreamError(message);
        }
      } finally {
        if (isMounted) {
          setIsStreaming(false);
          if (!hadError) {
            onCompleteRef.current?.();
          }
        }
      }
    };

    consumeStream();

    return () => {
      isMounted = false;
      void streamGenerator?.return?.(undefined as unknown as void);
    };
  }, [streamGenerator]);

  if (!streamGenerator && !text && !streamError) return null;

  return (
    <div className={cn('markdown-body text-sm text-surface-700 leading-relaxed', className)}>
      {text && (
        <ReactMarkdown
          components={{
            h1: ({ children, ...props }) => <h3 {...props}>{children}</h3>,
            h2: ({ children, ...props }) => <h3 {...props}>{children}</h3>,
            h3: ({ children, ...props }) => <h3 {...props}>{children}</h3>,
          }}
        >
          {text}
        </ReactMarkdown>
      )}
      {isStreaming && (
        <div className="flex items-center gap-2 mt-3 text-primary-500">
          <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
          <span className="text-[10px] font-medium tracking-wide uppercase italic">
            Generating Insight...
          </span>
        </div>
      )}
      {!isStreaming && streamError && (
        <div
          role="alert"
          data-testid="ai-stream-error"
          className="mt-3 rounded-lg border border-state-error/30 bg-state-error/10 p-3 space-y-2"
        >
          <div className="flex items-start gap-2 text-state-error">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0 space-y-0.5">
              <p className="text-xs font-semibold">
                {text
                  ? 'AI synthesis stream interrupted — partial output shown above.'
                  : 'AI synthesis failed before output could be generated.'}
              </p>
              <p className="text-[11px] text-surface-700 dark:text-surface-300 break-words">
                {streamError}
              </p>
            </div>
          </div>
          {onRetry && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onRetry}
              className="min-h-[44px] text-xs font-semibold border-state-error/40 text-state-error hover:bg-state-error/10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <RefreshCw className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
              Retry synthesis
            </Button>
          )}
        </div>
      )}
      {!isStreaming && !streamError && text && (
        <div
          data-testid="ai-stream-complete-footer"
          className="mt-3 flex items-center gap-1.5 text-[10px] uppercase tracking-widest font-bold text-surface-600"
        >
          <Sparkles className="w-3 h-3" aria-hidden="true" />
          <span>AI-generated insight based on available data</span>
        </div>
      )}
    </div>
  );
};
