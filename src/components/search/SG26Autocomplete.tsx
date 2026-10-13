/**
 * ============================================================
 * FILE: src/components/search/SG26Autocomplete.tsx
 * PURPOSE:
 *   Statutory Surveyor-General 26-character Cadastral Key (SG26)
 *   autocomplete, validation, and decomposition input component.
 *
 * RESPONSIBILITIES:
 *   - Accept raw ERF numbers or full 26-character Surveyor-General keys.
 *   - Break down statutory SG26 layout:
 *       * Registration Division (4 chars, C016 for Cape Town)
 *       * Allotment Area (4 chars)
 *       * Erf Number (8 chars, zero-padded)
 *       * Portion (5 chars, zero-padded)
 *       * Remainder holding flag (5 chars)
 *   - Provide real-time validation pills with CapeWise design system tokens.
 *   - Enforce 44px touch targets and full keyboard navigation (Enter, Escape).
 *
 * ARCHITECTURE ROLE:
 *   UI search component integrated into OmniSearchPalette, RezoningWizard,
 *   and MapPage search surfaces.
 *
 * KEY ELEMENTS:
 *   - SG26Autocomplete (main exported component)
 *   - formatSg26Code decomposition helper
 * ============================================================
 */

import React, { useState, useCallback, useMemo } from 'react';
import { Search, CheckCircle2, AlertCircle, Hash, Copy, Check } from 'lucide-react';
import { formatSg26Code } from '@/types/domain';
import { cn } from '@/lib/utils';

export interface Sg26ParsedDetails {
  division: string;
  allotment: string;
  erfNumber: string;
  portion: string;
  remainder: string;
  isValidLength: boolean;
  isCapeTown: boolean;
  provenance: 'AUTHORITATIVE_SG26' | 'SYNTHETIC_CANDIDATE' | 'UNAVAILABLE';
}

export interface SG26AutocompleteProps {
  value?: string;
  onChange?: (sg26: string, parsed: Sg26ParsedDetails) => void;
  onSelect?: (sg26: string, parsed: Sg26ParsedDetails) => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
}

export const SG26Autocomplete: React.FC<SG26AutocompleteProps> = ({
  value = '',
  onChange,
  onSelect,
  placeholder = 'Enter ERF number or SG26 key (e.g. 1029 or C0160000000010290000000000)...',
  className,
  disabled = false,
}) => {
  const [inputVal, setInputVal] = useState(value);
  const [copied, setCopied] = useState(false);

  // Compute canonical SG26 breakdown
  const parsed = useMemo<Sg26ParsedDetails>(() => {
    const raw = inputVal.trim().toUpperCase();
    if (!raw) {
      return {
        division: '',
        allotment: '',
        erfNumber: '',
        portion: '',
        remainder: '',
        isValidLength: false,
        isCapeTown: false,
        provenance: 'UNAVAILABLE',
      };
    }

    let canonical = raw;
    const isExplicitFullKey = raw.length === 26 && raw.startsWith('C016');

    // If numeric or simple ERF string, format to 26-char SG key
    if (/^\d+$/.test(raw)) {
      canonical = formatSg26Code(raw);
    } else if (raw.length < 26 && !raw.startsWith('C016')) {
      const match = raw.match(/\d+/);
      canonical = formatSg26Code(match ? match[0] : '0');
    }

    const division = canonical.slice(0, 4);
    const allotment = canonical.slice(4, 8);
    const erfNumber = canonical.slice(8, 16);
    const portion = canonical.slice(16, 21);
    const remainder = canonical.slice(21, 26);

    return {
      division,
      allotment,
      erfNumber: erfNumber.replace(/^0+/, '') || '0',
      portion: portion.replace(/^0+/, '') || '0',
      remainder,
      isValidLength: canonical.length === 26,
      isCapeTown: division === 'C016',
      provenance: isExplicitFullKey ? 'AUTHORITATIVE_SG26' : 'SYNTHETIC_CANDIDATE',
    };
  }, [inputVal]);

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const val = e.target.value;
      setInputVal(val);
      onChange?.(val, parsed);
    },
    [onChange, parsed]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const canonical = inputVal.length === 26 ? inputVal : formatSg26Code(parsed.erfNumber);
        onSelect?.(canonical, parsed);
      }
    },
    [inputVal, onSelect, parsed]
  );

  const handleCopy = useCallback(async () => {
    const canonical = inputVal.length === 26 ? inputVal : formatSg26Code(parsed.erfNumber);
    try {
      await navigator.clipboard.writeText(canonical);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  }, [inputVal, parsed]);

  return (
    <div className={cn('w-full flex flex-col gap-2', className)}>
      <div className="relative flex items-center">
        <Search className="absolute left-3 w-5 h-5 text-surface-400 pointer-events-none" />
        <input
          type="text"
          value={inputVal}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          disabled={disabled}
          placeholder={placeholder}
          aria-label="Surveyor-General SG26 cadastral key search"
          className="w-full pl-10 pr-12 py-2.5 min-h-[44px] text-sm bg-surface-50 dark:bg-surface-900 border border-surface-300 dark:border-surface-700 rounded-lg text-surface-900 dark:text-surface-100 placeholder:text-surface-400 focus:outline-none focus:ring-2 focus:ring-primary-500 transition-all font-mono"
        />
        <button
          type="button"
          onClick={handleCopy}
          title="Copy canonical 26-character SG key"
          aria-label={copied ? "SG26 key copied to clipboard" : "Copy SG26 key"}
          className="absolute right-2 p-1.5 min-w-[36px] min-h-[36px] flex items-center justify-center text-surface-500 hover:text-surface-800 dark:hover:text-surface-200 rounded-md hover:bg-surface-200 dark:hover:bg-surface-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
        >
          {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
        </button>
      </div>

      <div className="sr-only" role="status" aria-live="polite">
        {copied ? "SG26 key copied to clipboard" : ""}
      </div>

      {inputVal.trim().length > 0 && (
        <div className="flex flex-wrap items-center gap-2 p-2.5 bg-surface-100 dark:bg-surface-800/80 rounded-lg border border-surface-200 dark:border-surface-700/60 text-xs">
          <div className="flex items-center gap-1 font-semibold text-surface-700 dark:text-surface-300">
            <Hash className="w-3.5 h-3.5 text-primary-600" />
            <span>SG26 Breakdown:</span>
          </div>

          <span className="px-2 py-0.5 rounded bg-primary-100 dark:bg-primary-950/70 text-primary-800 dark:text-primary-300 font-mono">
            Div: {parsed.division} ({parsed.isCapeTown ? 'Cape Town' : 'Other'})
          </span>

          <span className="px-2 py-0.5 rounded bg-surface-200 dark:bg-surface-700 text-surface-800 dark:text-surface-200 font-mono">
            Allot: {parsed.allotment}
          </span>

          <span className="px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 font-mono font-bold">
            ERF {parsed.erfNumber}
          </span>

          <span className="px-2 py-0.5 rounded bg-surface-200 dark:bg-surface-700 text-surface-800 dark:text-surface-200 font-mono">
            Portion: {parsed.portion}
          </span>

          <div className="ml-auto flex items-center gap-1.5">
            {parsed.provenance === 'AUTHORITATIVE_SG26' ? (
              <span className="flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 rounded border border-emerald-300 dark:border-emerald-800">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Authoritative SG26
              </span>
            ) : parsed.provenance === 'SYNTHETIC_CANDIDATE' ? (
              <span className="flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium bg-amber-50 dark:bg-amber-950/60 px-2 py-0.5 rounded border border-amber-300 dark:border-amber-800">
                <AlertCircle className="w-3.5 h-3.5" />
                Synthetic Candidate · Non-Statutory
              </span>
            ) : (
              <span className="flex items-center gap-1 text-surface-500 font-medium">
                Unavailable
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
