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
 *   - 2026-12-25: Added error state and optional onRetry control so early or
 *     mid-stream failures replace the completion footer with an inline error
 *     banner and retry button instead of a blank or falsely completed card.
 *   - Retriggers only when a NEW generator reference is passed; callers
 *     must create a fresh generator to replay a stream.
 *   - Returns null when there is no generator and no accumulated text.
 *
 * AI AGENT NOTES:
 *   - Keep the unmount guard; leaking setState here causes React warnings.
 *   - Do not inject raw HTML — render through ReactMarkdown only.
 * ============================================================
 */

import React, { useState, useEffect } from 'react';
import ReactMarkdown from 'react-markdown';
import { cn } from '@/lib/utils';
import { Loader2, Sparkles, AlertCircle, RefreshCw } from 'lucide-react';

interface AIStreamingTextProps {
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
  const [error, setError] = useState<string | null>(null);
  const onCompleteRef = React.useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    let isMounted = true;

    const consumeStream = async () => {
      if (!streamGenerator) {
        setIsStreaming(false);
        setError(null);
        return;
      }
      setText('');
      setError(null);
      setIsStreaming(true);
      let hadError = false;
      try {
        for await (const chunk of streamGenerator) {
          if (!isMounted) break;
          // [BART] Update in chunks directly, works fine for most small summaries.
          setText((prev) => prev + chunk);
        }
      } catch (e) {
        if (!isMounted) return;
        hadError = true;
        console.error("Stream error:", e);
        const message =
          e instanceof Error && e.message.trim().length > 0
            ? e.message
            : 'Unable to complete AI insight stream. Please try again.';
        setError(message);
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
    };
  }, [streamGenerator]);

  if (!streamGenerator && !text && !error) return null;

  return (
    <div className={cn("markdown-body text-sm text-surface-700 leading-relaxed", className)}>
      {text && (
        <ReactMarkdown
          components={{
            h1: ({ children, ...props }) => <h3 {...props}>{children}</h3>,
            h2: ({ children, ...props }) => <h3 {...props}>{children}</h3>,
            h3: ({ children, ...props }) => <h3 {...props}>{children}</h3>,
          }}
        >{text}</ReactMarkdown>
      )}
      {isStreaming && (
        <div className="flex items-center gap-2 mt-3 text-primary-500">
          <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
          <span className="text-[10px] font-medium tracking-wide uppercase italic">Generating Insight...</span>
        </div>
      )}
      {!isStreaming && error && (
        <div
          role="alert"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-state-error/30 bg-state-error/10 px-3 py-2 text-xs text-state-error"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="break-words">{error}</span>
          </div>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1.5 rounded-md border border-state-error/40 bg-surface-50 dark:bg-surface-900 px-2.5 py-1 text-xs font-semibold text-state-error hover:bg-state-error/10 cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              <span>Retry</span>
            </button>
          )}
        </div>
      )}
      {!isStreaming && !error && text && (
        <div className="mt-3 flex items-center gap-1.5 text-[10px] uppercase tracking-widest font-bold text-surface-600">
          <Sparkles className="w-3 h-3" aria-hidden="true" />
          <span>AI-generated insight based on available data</span>
        </div>
      )}
    </div>
  );
};
