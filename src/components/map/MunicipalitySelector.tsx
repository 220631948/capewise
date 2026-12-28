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
 *   - 2026-12-28: Migrated to shared Combobox primitive with aria-controls on trigger,
 *     full Arrow/Home/End/Escape navigation, external role="status" announcements,
 *     programmatic search focus (removing autoFocus), and focus restoration to trigger.
 *
 * AI AGENT NOTES:
 *   - Municipality list should come from a shared reference source.
 * ============================================================
 */
import React, { useState, useRef, useEffect, useId, useCallback } from "react";
import { Search, X, Check, ChevronDown, MapPin, Loader2 } from "lucide-react";
import { useMunicipalityFilter } from "../../hooks/useMunicipalityFilter";
import { IconButton } from "@/components/ui/IconButton";
import {
  Combobox,
  ComboboxInput,
  ComboboxList,
  ComboboxOption,
  ComboboxStatus,
} from "@/components/ui/Combobox";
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
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listboxId = useId();

  useEffect(() => {
    fetchMunicipalities();
  }, [fetchMunicipalities]);

  // Move focus into the filter input when the popup opens (avoiding autoFocus prop)
  useEffect(() => {
    if (isOpen) {
      searchInputRef.current?.focus();
    }
  }, [isOpen]);

  // Outside click closes the popup without stealing focus
  useEffect(() => {
    if (!isOpen) return;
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
  }, [isOpen]);

  const closeAndRestoreFocus = useCallback(() => {
    setIsOpen(false);
    setSearch("");
    triggerRef.current?.focus();
  }, []);

  const handleSelectMunicipality = useCallback(
    (muni: string) => {
      if (selectedMunicipality === muni) {
        clearMunicipality();
      } else {
        setMunicipality(muni);
      }
      closeAndRestoreFocus();
    },
    [selectedMunicipality, clearMunicipality, setMunicipality, closeAndRestoreFocus]
  );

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
          className="flex flex-1 items-center justify-between gap-2 px-3 py-2 min-h-[44px] min-w-0 cursor-pointer text-left rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          onClick={() => setIsOpen((prev) => !prev)}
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
        <Combobox
          open={isOpen}
          onOpenChange={setIsOpen}
          listboxId={listboxId}
          onEscape={closeAndRestoreFocus}
          closeOnOutsideInteraction={false}
          className="absolute z-[var(--z-dock,40)] w-full mt-1 bg-surface-50 border border-surface-200 shadow-xl rounded-md overflow-hidden motion-enter-pop"
        >
          <div className="flex items-center px-2 border-b border-surface-100 bg-surface-50 focus-within:ring-2 focus-within:ring-focus-ring focus-within:ring-inset">
            <Search className="w-4 h-4 text-surface-400 mr-2 shrink-0" aria-hidden="true" />
            <label htmlFor="municipality-search-input" className="sr-only">
              Search municipality
            </label>
            <ComboboxInput
              ref={searchInputRef}
              id="municipality-search-input"
              name="municipality-search"
              aria-label="Search municipality"
              placeholder="Search municipality"
              expanded={isOpen}
              className="w-full py-2 min-h-[44px] border-0 rounded-none bg-transparent outline-none focus-visible:ring-0 text-surface-700 text-sm placeholder:text-fg-placeholder placeholder:opacity-100"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <ComboboxList
            aria-label="Municipalities"
            className={cn(
              "max-h-60 overflow-y-auto",
              filteredMuni.length > 0 && !isLoading ? "py-1" : "sr-only"
            )}
          >
            {!isLoading &&
              filteredMuni.map((muni) => (
                <ComboboxOption
                  key={muni}
                  value={muni}
                  selected={selectedMunicipality === muni}
                  onSelect={() => handleSelectMunicipality(muni)}
                  className={cn(
                    "flex items-center justify-between px-3 py-2 hover:bg-surface-100 text-surface-700",
                    selectedMunicipality === muni && "bg-state-error-bg text-state-error font-medium"
                  )}
                >
                  <span>{muni}</span>
                  {selectedMunicipality === muni && (
                    <Check className="w-4 h-4 text-state-error shrink-0" aria-hidden="true" />
                  )}
                </ComboboxOption>
              ))}
          </ComboboxList>

          {isLoading && (
            <ComboboxStatus className="px-3 py-8 flex flex-col items-center justify-center text-surface-500 gap-2">
              <Loader2 className="w-5 h-5 animate-spin text-state-error" aria-hidden="true" />
              <span className="text-xs">Fetching municipalities...</span>
            </ComboboxStatus>
          )}

          {!isLoading && filteredMuni.length === 0 && (
            <ComboboxStatus className="px-3 py-4 text-center text-surface-500 italic text-xs">
              No municipalities found.
            </ComboboxStatus>
          )}
        </Combobox>
      )}
    </div>
  );
};
