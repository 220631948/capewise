/**
 * ============================================================
 * FILE: src/components/ai/AIStreamingText.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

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
import { Loader2, Sparkles } from 'lucide-react';

interface AIStreamingTextProps {
  streamGenerator: AsyncGenerator<string, void, unknown> | null;
  className?: string;
  onComplete?: () => void;
}

export const AIStreamingText: React.FC<AIStreamingTextProps> = ({ 
  streamGenerator, 
  className,
  onComplete
}) => {
  const [text, setText] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);

  useEffect(() => {
    let isMounted = true;
    
    const consumeStream = async () => {
      if (!streamGenerator) return;
      setText('');
      setIsStreaming(true);
      try {
        for await (const chunk of streamGenerator) {
          if (!isMounted) break;
          // [BART] Update in chunks directly, works fine for most small summaries.
          setText((prev) => prev + chunk);
        }
      } catch (e) {
        console.error("Stream error:", e);
      } finally {
        if (isMounted) {
          setIsStreaming(false);
          onComplete?.();
        }
      }
    };
    
    consumeStream();
    
    return () => {
      isMounted = false;
    };
  }, [streamGenerator]);

  if (!streamGenerator && !text) return null;

  return (
    <div className={cn("markdown-body text-sm text-surface-700 leading-relaxed", className)}>
      <ReactMarkdown
        components={{
          h1: ({ children, ...props }) => <h3 {...props}>{children}</h3>,
          h2: ({ children, ...props }) => <h3 {...props}>{children}</h3>,
          h3: ({ children, ...props }) => <h3 {...props}>{children}</h3>,
        }}
      >{text}</ReactMarkdown>
      {isStreaming && (
        <div className="flex items-center gap-2 mt-3 text-primary-500">
          <Loader2 className="w-3 h-3 animate-spin" />
          <span className="text-[10px] font-medium tracking-wide uppercase italic">Generating Insight...</span>
        </div>
      )}
      {!isStreaming && text && (
         <div className="mt-3 flex items-center gap-1.5 text-[10px] uppercase tracking-widest font-bold text-surface-600">
           <Sparkles className="w-3 h-3" />
           <span>AI-generated insight based on available data</span>
         </div>
      )}
    </div>
  );
};
