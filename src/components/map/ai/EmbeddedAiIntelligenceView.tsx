/**
 * ============================================================
 * FILE: src/components/map/ai/EmbeddedAiIntelligenceView.tsx
 * PURPOSE:
 *   Embedded AI Spatial Intelligence view for the CapeWise Right Context Panel.
 *   Merges MarketChat and UnifiedIntelligenceRail into a seamless,
 *   parcel-grounded AI copilot that analyzes zoning feasibility,
 *   statutory valuation anomalies, stormwater hazards, and UDZ tax
 *   incentives without competing floating widgets.
 *
 * RESPONSIBILITIES:
 *   - Ground AI interactions directly in the active selected parcel
 *   - Provide 1-click prompt chips for rapid due diligence inquiries
 *   - Stream conversational intelligence via geminiService
 *   - Display execution trace and evidence provenance
 *   - Allow clear, copy, and export of analytical summaries
 *
 * ARCHITECTURE ROLE:
 *   Primary AI tab inside ContextIntelligencePanel / RightDetailDrawer.
 *   Eliminates floating chat widgets and integrates conversational spatial
 *   reasoning into the core analyst workflow.
 *
 * KEY ELEMENTS:
 *   - EmbeddedAiIntelligenceView (exported functional component)
 *   - EmbeddedAiIntelligenceViewProps (interface contract)
 *   - Quick prompt chips, message stream, grounded parcel context badge
 *
 * DEPENDENCIES:
 *   - react, lucide-react (Bot, Send, RefreshCw, Trash2, ArrowRight, ShieldCheck, Check)
 *   - @/lib/utils (cn)
 *   - @/hooks/useErfSearch (ErfRecord)
 *   - @/services/geminiService (geminiService)
 *   - react-markdown
 *
 * DATA FLOW:
 *   Input:
 *     feature (ErfRecord), viewportStats, onAskAgentQuery.
 *   Output:
 *     Streaming AI commentary, answers to natural language spatial queries.
 *
 * CHANGE NOTES:
 *   - 2026-09-15: Initial implementation per CapeWise Spatial UI Evolution
 *     Blueprint (Phase 5, Embedded AI Intelligence).
 *   - 2026-10-26: Dropped dark:bg-surface-950 overrides to allow clean theme background flipping.
 *
 * AI AGENT NOTES:
 *   - Grounding data must be POPIA-scrubbed before prompt submission
 *   - Strictly follow token contract: surface-*, primary-*, state-*
 * ============================================================
 */

import React, { useState, useRef, useEffect } from 'react';
import { 
  Send, 
  Trash2, 
  Check, 
  Copy, 
  Loader2
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { IconButton } from '@/components/ui/IconButton';
import type { ErfRecord } from '@/hooks/useErfSearch';
import { geminiService } from '@/services/geminiService';
import ReactMarkdown from 'react-markdown';

export interface EmbeddedAiIntelligenceViewProps {
  /** Active selected property record */
  feature?: ErfRecord | null;
  /** Optional viewport statistics or context hints */
  viewportStats?: Record<string, unknown>;
  /** Optional initial prompt to fire */
  initialQuery?: string;
  className?: string;
}

interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}

const PRESET_PROMPTS = [
  { label: 'Zoning & DMS Rights', query: 'Analyze statutory zoning rights, permissible height, floor factor, and setbacks under the Cape Town DMS 2015 for this parcel.' },
  { label: 'Valuation & Appeal', query: 'Evaluate the GV2025 municipal valuation against recent comparable market transactions. Is there ground for an MPRA Section 49 objection?' },
  { label: 'Stormwater & Hazard', query: 'Check stormwater low-lying hazard indicators, flood risks, and environmental sensitivity for this stand.' },
  { label: 'UDZ Tax Incentive', query: 'Explain the SARS Section 13quad Urban Development Zone (UDZ) tax incentive eligibility and potential depreciation benefit.' },
];

export const EmbeddedAiIntelligenceView: React.FC<EmbeddedAiIntelligenceViewProps> = ({
  feature,
  viewportStats,
  initialQuery,
  className,
}) => {
  const [messages, setMessages] = useState<Message[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content: feature
        ? `Hello! I am CapeWise AI, grounded in **Erf ${feature.erfNumber}** (${feature.suburb || 'Cape Town'}). How can I assist with statutory planning, valuation economics, or site risk today?`
        : 'Hello! I am CapeWise AI. Select any property on the canvas or ask a general Cape Town urban property intelligence question.',
    },
  ]);
  const [inputValue, setInputValue] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Auto scroll to bottom of messages
  useEffect(() => {
    scrollRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  const handleSendMessageRef = useRef<(textToSend?: string) => Promise<void>>(async () => {});

  // Handle initial query injection
  useEffect(() => {
    if (initialQuery && initialQuery.trim()) {
      handleSendMessageRef.current(initialQuery);
    }
  }, [initialQuery]);

  const handleSendMessage = async (textToSend?: string) => {
    const query = (textToSend || inputValue).trim();
    if (!query || isLoading) return;

    const userMsg: Message = { id: `user-${Date.now()}`, role: 'user', content: query };
    setMessages((prev) => [...prev, userMsg]);
    if (!textToSend) setInputValue('');
    setIsLoading(true);

    try {
      // Build safe grounded context via PII scrub
      const safeFeature = feature ? geminiService.scrubParcelData(feature) : null;
      const contextSummary = safeFeature
        ? `Property Context:
- Erf Number: ${safeFeature.erfNumber}
- Suburb: ${safeFeature.suburb || 'Cape Town'}
- Zoning: ${safeFeature.zoningCode || safeFeature.zoning || 'Unknown'}
- Extent: ${safeFeature.extentSqm || 'Unknown'} m²
- Municipal Valuation: R ${safeFeature.valuationZar ? safeFeature.valuationZar.toLocaleString('en-ZA') : 'Unknown'}`
        : 'General Cape Town GIS Viewport';

      const promptWithContext = `${contextSummary}\n\nUser Question: ${query}`;
      
      const assistantId = `assistant-${Date.now()}`;
      setMessages((prev) => [...prev, { id: assistantId, role: 'assistant', content: '' }]);

      const stream = geminiService.streamMarketChat(
        promptWithContext,
        (safeFeature as Record<string, unknown>) || viewportStats || {}
      );

      for await (const chunk of stream) {
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === assistantId ? { ...msg, content: msg.content + chunk } : msg
          )
        );
      }
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : 'Error retrieving intelligence.';
      setMessages((prev) => [
        ...prev,
        {
          id: `error-${Date.now()}`,
          role: 'assistant',
          content: `Unable to complete AI analysis: ${errorMsg}. Please verify connection or retry.`,
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };
  handleSendMessageRef.current = handleSendMessage;

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleClear = () => {
    setMessages([
      {
        id: 'cleared',
        role: 'assistant',
        content: 'Conversation cleared. How can I assist with your spatial property research?',
      },
    ]);
  };

  return (
    <div className={cn('flex flex-col h-full w-full bg-surface-50 overflow-hidden', className)}>
      {/* Grounding Context Chip Bar */}
      <div className="px-4 py-2 border-b border-surface-200 dark:border-surface-800 bg-surface-100/60 dark:bg-surface-900/60 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-meta font-mono font-medium text-surface-700 dark:text-surface-300 truncate">
            {feature ? `Grounded in Erf ${feature.erfNumber}` : 'Grounded in Map Canvas'}
          </span>
        </div>

        <IconButton
          type="button"
          size="sm"
          variant="ghost"
          icon={Trash2}
          label="Clear chat"
          title="Clear chat"
          onClick={handleClear}
          className="text-surface-400 hover:text-surface-900 dark:hover:text-surface-50"
        />
      </div>

      {/* Preset Quick Prompts */}
      <div className="px-4 py-2 border-b border-surface-200 dark:border-surface-800 bg-surface-50 flex items-center gap-1.5 overflow-x-auto shrink-0 scrollbar-none">
        {PRESET_PROMPTS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            onClick={() => handleSendMessage(preset.query)}
            disabled={isLoading}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-meta font-medium border border-surface-200 dark:border-surface-800 bg-surface-100 dark:bg-surface-900 text-surface-700 dark:text-surface-300 hover:border-primary-500 hover:text-primary-600 dark:hover:text-primary-400 whitespace-nowrap cursor-pointer transition-colors"
          >
            <span>{preset.label}</span>
          </button>
        ))}
      </div>

      {/* Chat Messages */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3 overscroll-contain">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={cn(
              'flex flex-col max-w-[90%] rounded-2xl p-3 text-xs leading-relaxed',
              msg.role === 'user'
                ? 'ml-auto bg-primary-600 text-white rounded-tr-xs'
                : 'mr-auto bg-surface-100 dark:bg-surface-900 text-surface-900 dark:text-surface-100 border border-surface-200 dark:border-surface-800 rounded-tl-xs'
            )}
          >
            {msg.role === 'assistant' ? (
              <div className="prose prose-xs dark:prose-invert max-w-none">
                <ReactMarkdown>{msg.content || '...'}</ReactMarkdown>
                {msg.content && (
                  <div className="flex justify-end mt-2 pt-1 border-t border-surface-200/40 dark:border-surface-800/40">
                    <button
                      type="button"
                      onClick={() => handleCopy(msg.id, msg.content)}
                      className="inline-flex items-center gap-1 text-[10px] text-surface-400 hover:text-surface-600 dark:hover:text-surface-200 cursor-pointer"
                    >
                      {copiedId === msg.id ? (
                        <>
                          <Check className="w-3 h-3 text-state-success" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <span>{msg.content}</span>
            )}
          </div>
        ))}

        {isLoading && (
          <div className="flex items-center gap-2 text-surface-400 text-xs py-2">
            <Loader2 className="w-4 h-4 animate-spin text-primary-500" />
            <span className="font-mono text-meta">Synthesizing spatial intelligence...</span>
          </div>
        )}

        <div ref={scrollRef} />
      </div>

      {/* Input Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSendMessage();
        }}
        className="p-3 border-t border-surface-200 dark:border-surface-800 bg-surface-50 shrink-0 flex items-center gap-2"
      >
        <input
          type="text"
          aria-label={feature ? `Ask about Erf ${feature.erfNumber}` : 'Ask a spatial question'}
          value={inputValue}
          onChange={(e) => setInputValue(e.target.value)}
          placeholder={feature ? `Ask about Erf ${feature.erfNumber}` : 'Ask a spatial question'}
          disabled={isLoading}
          className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-100/80 dark:bg-surface-900/80 text-xs text-surface-900 dark:text-white placeholder-surface-400 focus:outline-none focus:ring-2 focus:ring-focus-ring"
        />
        <button
          type="submit"
          disabled={!inputValue.trim() || isLoading}
          className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-primary-600 hover:bg-primary-500 disabled:opacity-40 text-white cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          aria-label="Send query"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
};
