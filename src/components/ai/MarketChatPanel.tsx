/**
 * ============================================================
 * FILE: src/components/ai/MarketChatPanel.tsx
 * PURPOSE:
 *   Chat panel where an AI market analyst answers questions about the
 *   current map viewport, grounding replies in live feature properties,
 *   viewport statistics, and recent conversation history.
 *
 * RESPONSIBILITIES:
 *   - Maintains a message list (user/assistant roles) with streaming AI
 *     messages rendered via ReactMarkdown.
 *   - Builds prompt context from `viewportStats`, up to 50 visible
 *     features (via `getVisibleFeatures`), and the last 5 messages.
 *   - Streams responses through `geminiService.streamMarketChat` (Gemini)
 *     or `streamLocalMarketChat` (fallback); supports clearing chat and
 *     closing the panel.
 *
 * ARCHITECTURE ROLE:
 *   Consumed as an overlay/docked chat in the map workspace; requires the
 *   host to provide `viewportStats` describing the current map view.
 *
 * KEY ELEMENTS:
 *   - `ChatMessage` (interface) — user/assistant message shape.
 *   - `MarketChatPanel` — React.FC<MarketChatPanelProps> (named export);
 *     props `onClose`, `viewportStats: Record<string, unknown>`,
 *     `getVisibleFeatures?: () => Feature[]`.
 *
 * DEPENDENCIES:
 *   - react, lucide-react (Bot, Send, X, Loader2, Trash2)
 *   - Card/Input/Button from '@/components/ui/...', `cn`
 *   - `geminiService` from '@/services/geminiService'; react-markdown
 *
 * DATA FLOW:
 *   Input:
 *     User message; `viewportStats`; visible feature properties.
 *   Output:
 *     Streaming assistant reply appended to chat; scroll-to-bottom;
 *     clear-chat / close actions.
 *
 * CHANGE NOTES:
 *   - Feature list is sliced to 50 items to bound prompt size.
 *   - Streaming failure appends a fallback apology message.
 *   - 2026-12-25: Added AbortController and stream generation guarding on clear,
 *     close, and unmount so active streams cancel cleanly without stale chunks.
 *   - 2026-12-29: Guarded against empty assistant bubbles when a non-aborted
 *     stream completes with zero emitted text.
 *
 * AI AGENT NOTES:
 *   - Keep the 50-feature cap; unbounded context will bloat the prompt.
 * ============================================================
 */

import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { Bot, Send, X, Trash2, Square, MapPin, Navigation } from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { geminiService } from '@/services/geminiService';
import ReactMarkdown from 'react-markdown';
import type { Components } from 'react-markdown';
import { cn } from '@/lib/utils';
import {
  parseMarketChatCitations,
  type MarketChatCitation,
} from '@/utils/marketChatCitations';

interface ChatMessage {
  id: string;
  role: 'user' | 'ai';
  content: string;
  isStreaming?: boolean;
}

export type MarketChatFocusResult =
  | boolean
  | { ok: boolean; message?: string }
  | Promise<boolean | { ok: boolean; message?: string }>
  | void;

export interface MarketChatPanelProps {
  onClose: () => void;
  viewportStats: Record<string, unknown>; // Ideally typed based on map bounds
  getVisibleFeatures?: () => Record<string, any>[];
  onFocusParcel?: (parcelRef: { id: string; label?: string }) => MarketChatFocusResult;
  onFocusSuburb?: (suburbRef: { name: string; label?: string }) => MarketChatFocusResult;
}

export const MarketChatPanel: React.FC<MarketChatPanelProps> = ({
  onClose,
  viewportStats,
  getVisibleFeatures,
  onFocusParcel,
  onFocusSuburb,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>([
    { id: '1', role: 'ai', content: 'Hello! I am your AI Market Analyst. I can answer questions based on the geographical area currently visible on your map. What would you like to know?' }
  ]);
  const [input, setInput] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [engine, setEngine] = useState<'gemini' | 'local'>('gemini');
  const [focusNotice, setFocusNotice] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const streamGenerationRef = useRef(0);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  const cancelActiveStream = useCallback(() => {
    streamGenerationRef.current += 1;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setMessages((prev) =>
      prev.map((msg) => (msg.isStreaming ? { ...msg, isStreaming: false } : msg))
    );
    setIsTyping(false);
  }, []);

  const handleCitationClick = useCallback(
    async (citation: MarketChatCitation) => {
      setFocusNotice(null);
      try {
        const result =
          citation.kind === 'parcel'
            ? await onFocusParcel?.({ id: citation.target, label: citation.label })
            : await onFocusSuburb?.({ name: citation.target, label: citation.label });

        if (result === false) {
          setFocusNotice(
            citation.kind === 'parcel'
              ? `Could not locate ${citation.label} in the current viewport.`
              : `Could not locate suburb ${citation.label} on the map.`
          );
        } else if (result && typeof result === 'object' && result.ok === false) {
          setFocusNotice(
            result.message ||
              (citation.kind === 'parcel'
                ? `Could not locate ${citation.label} in the current viewport.`
                : `Could not locate suburb ${citation.label} on the map.`)
          );
        }
      } catch {
        setFocusNotice(`Unable to navigate to ${citation.label} right now.`);
      }
    },
    [onFocusParcel, onFocusSuburb]
  );

  const renderCitationNodes = useCallback(
    (children: React.ReactNode): React.ReactNode => {
      return React.Children.map(children, (child, childIdx) => {
        if (typeof child === 'string') {
          const segments = parseMarketChatCitations(child);
          if (segments.length === 1 && segments[0].type === 'text') {
            return child;
          }
          return segments.map((seg, segIdx) => {
            if (seg.type === 'text') {
              return <React.Fragment key={`txt-${childIdx}-${segIdx}`}>{seg.value}</React.Fragment>;
            }
            const { citation } = seg;
            const isParcel = citation.kind === 'parcel';
            return (
              <button
                key={`cit-${childIdx}-${segIdx}-${citation.kind}-${citation.target}`}
                type="button"
                onClick={() => void handleCitationClick(citation)}
                aria-label={
                  isParcel
                    ? `Focus parcel ${citation.label} on map`
                    : `Focus suburb ${citation.label} on map`
                }
                data-citation-kind={citation.kind}
                data-citation-target={citation.target}
                className={cn(
                  'inline-flex items-center gap-1 align-baseline mx-0.5 px-2 py-0.5 min-h-[24px] rounded-full text-[11px] font-medium transition-colors cursor-pointer',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  isParcel
                    ? 'bg-primary-100 text-primary-800 border border-primary-300 hover:bg-primary-200'
                    : 'bg-surface-200 text-surface-900 border border-border-control hover:bg-surface-300'
                )}
              >
                {isParcel ? (
                  <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
                ) : (
                  <Navigation className="h-3 w-3 shrink-0" aria-hidden="true" />
                )}
                <span>{citation.label}</span>
              </button>
            );
          });
        }
        if (React.isValidElement<{ children?: React.ReactNode }>(child) && child.props.children) {
          return React.cloneElement(child, {
            children: renderCitationNodes(child.props.children),
          });
        }
        return child;
      });
    },
    [handleCitationClick]
  );

  const markdownComponents = useMemo<Components>(
    () => ({
      p: ({ children }) => <p>{renderCitationNodes(children)}</p>,
      li: ({ children }) => <li>{renderCitationNodes(children)}</li>,
      strong: ({ children }) => <strong>{renderCitationNodes(children)}</strong>,
      em: ({ children }) => <em>{renderCitationNodes(children)}</em>,
      blockquote: ({ children }) => <blockquote>{renderCitationNodes(children)}</blockquote>,
      td: ({ children }) => <td>{renderCitationNodes(children)}</td>,
      th: ({ children }) => <th scope="col">{renderCitationNodes(children)}</th>,
      h1: ({ children }) => <h1>{renderCitationNodes(children)}</h1>,
      h2: ({ children }) => <h2>{renderCitationNodes(children)}</h2>,
      h3: ({ children }) => <h3>{renderCitationNodes(children)}</h3>,
    }),
    [renderCitationNodes]
  );

  useEffect(() => {
    return () => {
      streamGenerationRef.current += 1;
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
    };
  }, []);

  const handleClearChat = () => {
    cancelActiveStream();
    setFocusNotice(null);
    setMessages([{ id: Date.now().toString(), role: 'ai', content: 'Chat history cleared. How can I help you today?' }]);
  };

  const handleClose = () => {
    cancelActiveStream();
    onClose();
  };

  const handleSend = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!input.trim() || isTyping) return;

    const generation = streamGenerationRef.current + 1;
    streamGenerationRef.current = generation;
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const userMessage: ChatMessage = { id: Date.now().toString(), role: 'user', content: input };
    setMessages(prev => [...prev, userMessage]);
    setInput('');
    setIsTyping(true);

    const aiMessageId = (Date.now() + 1).toString();
    setMessages(prev => [...prev, { id: aiMessageId, role: 'ai', content: '', isStreaming: true }]);

    try {
      const visibleFeatures = getVisibleFeatures
        ? getVisibleFeatures()
            .slice(0, 50)
            .map((feat) => geminiService.scrubParcelData(feat))
        : [];
      const currentContext = {
        ...viewportStats,
        features: visibleFeatures,
        chatHistory: messages.slice(-5).map(m => `${m.role}: ${m.content}`).join('\n') // Context history
      };
      const stream = engine === 'gemini' 
        ? geminiService.streamMarketChat(userMessage.content, currentContext, controller.signal)
        : geminiService.streamLocalMarketChat(userMessage.content, currentContext, controller.signal);

      let receivedText = false;
      for await (const chunk of stream) {
        if (streamGenerationRef.current !== generation || controller.signal.aborted) {
          break;
        }
        if (chunk.length > 0) {
          receivedText = true;
        }
        setMessages(prev => prev.map(msg => 
          msg.id === aiMessageId 
            ? { ...msg, content: msg.content + chunk }
            : msg
        ));
      }

      if (!receivedText && streamGenerationRef.current === generation && !controller.signal.aborted) {
        setMessages(prev => prev.map(msg =>
          msg.id === aiMessageId
            ? { ...msg, content: 'I could not generate a market analysis right now. Please try again or switch to Local Mode.' }
            : msg
        ));
      }
    } catch (error) {
      if (
        streamGenerationRef.current !== generation ||
        controller.signal.aborted ||
        (error instanceof Error && error.name === 'AbortError')
      ) {
        return;
      }
      console.error(error);
      setMessages(prev => prev.map(msg => 
        msg.id === aiMessageId 
          ? { ...msg, content: 'Sorry, I encountered an error analyzing the market data.', isStreaming: false }
          : msg
      ));
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      if (streamGenerationRef.current === generation) {
        setMessages(prev => prev.map(msg => 
          msg.id === aiMessageId ? { ...msg, isStreaming: false } : msg
        ));
        setIsTyping(false);
      }
    }
  };

  return (
    <Card className="flex flex-col w-full h-full shadow-2xl border-surface-200 overflow-hidden bg-surface-50">
      <CardHeader className="flex flex-row items-center justify-between p-3 border-b border-surface-200 bg-primary-50">
        <div className="flex items-center gap-2">
          <Bot className="h-5 w-5 text-primary-600" />
          <CardTitle className="text-sm font-semibold text-primary-900">Market Analyst AI</CardTitle>
        </div>
        <div className="flex items-center gap-1">
          <select 
            value={engine} 
            onChange={(e) => setEngine(e.target.value as 'gemini' | 'local')}
            aria-label="Select AI engine"
            className="text-[10px] bg-primary-100 border border-primary-200 text-primary-800 rounded px-1.5 py-0.5 outline-none focus:border-primary-400 font-medium mr-1"
          >
            <option value="gemini">Gemini API</option>
            <option value="local">Local Mode</option>
          </select>
          <Button variant="ghost" size="icon" onClick={handleClearChat} className="h-6 w-6 text-primary-400 hover:text-primary-600" title="Clear Chat" aria-label="Clear chat history">
            <Trash2 className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" onClick={handleClose} className="h-6 w-6 text-primary-400 hover:text-primary-600" title="Close Market Analyst AI panel" aria-label="Close Market Analyst AI panel">
            <X className="h-4 w-4" />
          </Button>
        </div>
      </CardHeader>
      
      <CardContent className="flex-1 flex flex-col p-0 overflow-hidden">
        <div
          role="log"
          aria-live="polite"
          aria-label="Market analyst conversation history"
          className="flex-1 overflow-y-auto p-4 space-y-4"
        >
          {messages.map(msg => (
            <div key={msg.id} className={cn("flex flex-col max-w-[85%]", msg.role === 'user' ? "ml-auto items-end" : "mr-auto items-start")}>
              <div className={cn("px-3 py-2 rounded-2xl text-sm", 
                msg.role === 'user' ? "bg-primary-600 text-white rounded-br-none" : "bg-surface-100 text-surface-900 rounded-bl-none"
              )}>
                {msg.role === 'ai' ? (
                  <div className="markdown-body text-xs prose prose-sm prose-p:my-1 prose-headings:my-1">
                     <ReactMarkdown components={markdownComponents}>{msg.content}</ReactMarkdown>
                  </div>
                ) : (
                  msg.content
                )}
              </div>
              {msg.isStreaming && (
                <div className="mt-1 flex gap-1 items-center px-2">
                  <span className="w-1.5 h-1.5 bg-primary-400 rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
                  <span className="w-1.5 h-1.5 bg-primary-400 rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
                  <span className="w-1.5 h-1.5 bg-primary-400 rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
                </div>
              )}
            </div>
          ))}
          <div ref={messagesEndRef} />
        </div>
        
        {focusNotice && (
          <div
            role="status"
            aria-live="polite"
            className="mx-3 mb-2 px-2.5 py-1.5 rounded-lg bg-state-warning-bg text-surface-900 border border-state-warning/30 text-xs flex items-center justify-between gap-2"
          >
            <span>{focusNotice}</span>
            <button
              type="button"
              onClick={() => setFocusNotice(null)}
              aria-label="Dismiss map focus notice"
              className="min-h-[24px] min-w-[24px] flex items-center justify-center rounded hover:bg-surface-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer shrink-0"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        <form onSubmit={handleSend} className="p-3 border-t border-surface-200 bg-surface-50 flex gap-2">
          <Input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about local trends..."
            aria-label="Ask market analyst about local trends"
            className="flex-1 bg-surface-50 text-sm h-9"
            disabled={isTyping}
          />
          {isTyping ? (
            <Button
              type="button"
              variant="destructive"
              size="icon"
              onClick={cancelActiveStream}
              className="h-9 w-9 shrink-0"
              title="Stop generating"
              aria-label="Stop generating"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
            </Button>
          ) : (
            <Button
              type="submit"
              size="icon"
              disabled={!input.trim()}
              className="h-9 w-9 shrink-0 bg-primary-600 hover:bg-primary-700"
              aria-label="Send message"
            >
              <Send className="h-4 w-4 text-white" />
            </Button>
          )}
        </form>
      </CardContent>
    </Card>
  );
};
