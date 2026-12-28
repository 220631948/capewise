/**
 * ============================================================
 * FILE: src/components/map/MunicipalitySelector.tsx
 * PURPOSE:
 *   Dropdown that filters map data by municipality. Used within the layer panel
 *   to scope layers to a selected municipal boundary.
 *
 * RESPONSIBILITIES:
 *   - Present municipality options
 *   - Emit the selected municipality filter
 *
 * ARCHITECTURE ROLE:
 *   Filter control in the layer-management stack.
 *
 * KEY ELEMENTS:
 *   - MunicipalitySelector component
 *   - useMunicipalityFilter hook
 *
 * DEPENDENCIES:
 *   - React
 *   - useMunicipalityFilter hook
 *   - UI primitives (Select)
 *
 * DATA FLOW:
 *   Input:
 *     Currently selected municipality.
 *   Output:
 *     Municipality filter change event.
 *
 * CHANGE NOTES:
 *    - 2026-11-29 (unslop pass 7): search placeholder shortened and ellipsis dropped (C7).
 *   - Filter applies to the layer stack, not the basemap.
 *   - Added aria-label on search input to satisfy WCAG form label requirements.
 *   - 2026-09-05 a11y: added accessible name to clear-filter button, hid decorative icon.
 *
 * AI AGENT NOTES:
 *   - Municipality list should come from a shared reference source.
 * ============================================================
 */
import React, { useState, useRef, useEffect, useId, useCallback } from "react";
import { Search, X, Check, ChevronDown, MapPin, Loader2 } from "lucide-react";
import { useMunicipalityFilter } from "../../hooks/useMunicipalityFilter";
import { usePopupKeyboard } from "../../hooks/usePopupKeyboard";
import { IconButton } from "@/components/ui/IconButton";
import { cn } from "../../lib/utils";

export const MunicipalitySelector: React.FC = () => {
  const {
    selectedMunicipality,
    availableMunicipalities,
    isLoading,
    setMunicipality,
    clearMunicipality,
    fetchMunicipalities,
  } = useMunicipalityFilter();

  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listboxId = useId();
  const searchInputId = useId();

  const closePopup = useCallback(() => {
    setIsOpen(false);
  }, []);

  const { onKeyDown: handlePopupKeyDown } = usePopupKeyboard({
    isOpen,
    onClose: closePopup,
    containerRef: popupRef,
    triggerRef,
    initialFocusRef: searchInputRef,
    itemSelector: '[role="option"]',
  });

  useEffect(() => {
    fetchMunicipalities();
  }, [fetchMunicipalities]);

  // Accessible keyboard navigation and outside click
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  const filteredMuni = availableMunicipalities.filter((m) =>
    m.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="relative w-full text-sm" ref={containerRef}>
      <div
        className={cn(
          "flex items-center justify-between w-full bg-surface-50 border rounded-md hover:bg-surface-50 transition-colors shadow-sm",
          isOpen ? "border-state-error ring-2 ring-state-error" : "border-surface-200"
        )}
      >
        <button
          ref={triggerRef}
          type="button"
          className="flex flex-1 items-center justify-between gap-2 px-3 py-2 min-w-0 cursor-pointer text-left rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          onClick={() => setIsOpen(!isOpen)}
          aria-haspopup="listbox"
          aria-expanded={isOpen}
          aria-controls={listboxId}
        >
          <span className="flex items-center gap-2 truncate text-surface-700">
            <MapPin className="w-4 h-4 text-surface-400 shrink-0" aria-hidden="true" />
            <span className="truncate font-medium">
              {selectedMunicipality || "All Municipalities..."}
            </span>
          </span>
          <ChevronDown
            aria-hidden="true"
            className={cn(
              "w-4 h-4 text-surface-400 transition-transform shrink-0",
              isOpen && "rotate-180"
            )}
          />
        </button>
        {selectedMunicipality && (
          <IconButton
            type="button"
            size="compact"
            icon={X}
            label="Clear municipality filter"
            title="Clear Filter"
            onClick={() => {
              clearMunicipality();
            }}
            className="ml-1 mr-2 rounded-full text-surface-400 hover:text-surface-700 hover:bg-surface-200"
          />
        )}
      </div>

      {isOpen && (
        <div
          ref={popupRef}
          className="absolute z-[var(--z-dock,40)] w-full mt-1 bg-surface-50 border border-surface-200 shadow-xl rounded-md overflow-hidden motion-enter-pop"
        >
          <div className="flex items-center px-2 border-b border-surface-100 bg-surface-50 focus-within:ring-2 focus-within:ring-focus-ring focus-within:ring-inset">
            <Search className="w-4 h-4 text-surface-400 mr-2 shrink-0" aria-hidden="true" />
            <label htmlFor={searchInputId} className="sr-only">Search municipality</label>
            <input
              ref={searchInputRef}
              id={searchInputId}
              name="municipality-search"
              type="text"
              aria-label="Search municipality"
              placeholder="Search municipality"
              className="w-full py-2 bg-transparent outline-none text-surface-700 text-sm placeholder:text-fg-placeholder placeholder:opacity-100"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={handlePopupKeyDown}
            />
          </div>
          {isLoading ? (
            <div
              role="status"
              aria-live="polite"
              className="px-3 py-8 flex flex-col items-center justify-center text-surface-500 gap-2"
            >
              <Loader2 className="w-5 h-5 animate-spin text-state-error" aria-hidden="true" />
              <span className="text-xs">Fetching municipalities...</span>
            </div>
          ) : filteredMuni.length > 0 ? (
            <ul
              id={listboxId}
              className="max-h-60 overflow-y-auto py-1"
              role="listbox"
              aria-label="Municipalities"
              onKeyDown={handlePopupKeyDown}
            >
              {filteredMuni.map((muni) => (
                <li key={muni} role="none">
                  <button
                    type="button"
                    role="option"
                    aria-selected={selectedMunicipality === muni}
                    className={cn(
                      "flex w-full items-center justify-between px-3 py-2 cursor-pointer hover:bg-surface-100 transition-colors text-left text-surface-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring",
                      selectedMunicipality === muni && "bg-state-error-bg text-state-error font-medium"
                    )}
                    onClick={() => {
                      if (selectedMunicipality === muni) {
                         clearMunicipality();
                      } else {
                         setMunicipality(muni);
                      }
                      setIsOpen(false);
                      setSearch("");
                    }}
                  >
                    <span>{muni}</span>
                    {selectedMunicipality === muni && (
                      <Check className="w-4 h-4 text-state-error" aria-hidden="true" />
                    )}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div
              role="status"
              aria-live="polite"
              className="px-3 py-4 text-center text-surface-500 italic text-xs"
            >
              No municipalities found.
            </div>
          )}
        </div>
      )}
    </div>
  );
};
