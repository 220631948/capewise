/**
 * ============================================================
 * FILE: src/pages/app/WatchlistsPage.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's pages layer, contributing to overall system architecture.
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
 * FILE: src/pages/app/WatchlistsPage.tsx
 * PURPOSE:
 *   Watchlists & alerts page for monitoring properties that match saved
 *   criteria (price, allotment area, zoning). Supports creating/deleting
 *   watchlists and reviewing match logs that navigate to the map.
 *
 * RESPONSIBILITIES:
 *   - List watchlists and recent match logs
 *   - Create watchlists with price/area/zoning criteria
 *   - Delete watchlists and mark match logs as read
 *   - Navigate to the map with an ERF search on log click
 *
 * ARCHITECTURE ROLE:
 *   Route-level page in the /app section; UI layer over the useWatchlists hook.
 *
 * KEY ELEMENTS:
 *   - WatchlistsPage component (named export)
 *   - handleCreate watchlist creation
 *   - handleReadAndGo match-log navigation
 *
 * DEPENDENCIES:
 *   - @/hooks/useWatchlists
 *   - @/components/ui (Button, Card, Input)
 *   - lucide-react icons; react-router useNavigate
 *
 * DATA FLOW:
 *   Input:
 *     Firestore watchlists/match logs via useWatchlists; create form inputs
 *   Output:
 *     Watchlist CRUD and read-marking writes; map navigation
 *
 * CHANGE NOTES:
 *   - Map navigation passes queryErfNumber in router state
 *
 * AI AGENT NOTES:
 *   - Watchlist criteria fields are optional; undefined fields are omitted
 * ============================================================
 */
import React, { useState } from 'react';
import { useWatchlists } from '@/hooks/useWatchlists';
import { Bell, Search, Plus, Trash2, Activity, MapPin } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { cn } from '@/lib/utils';
import { useNavigate } from 'react-router';

export const WatchlistsPage = () => {
  const { watchlists, matchLogs, isLoading, createWatchlist, deleteWatchlist, markMatchLogRead } = useWatchlists();
  const [isCreating, setIsCreating] = useState(false);
  const [newWatchlist, setNewWatchlist] = useState({ name: '', minPrice: '', maxPrice: '', allotmentArea: '', zoning: '' });
  const navigate = useNavigate();

  const handleCreate = async () => {
    if (!newWatchlist.name) return;
    
    await createWatchlist(newWatchlist.name, {
      minPrice: newWatchlist.minPrice ? parseInt(newWatchlist.minPrice) : undefined,
      maxPrice: newWatchlist.maxPrice ? parseInt(newWatchlist.maxPrice) : undefined,
      allotmentArea: newWatchlist.allotmentArea || undefined,
      zoning: newWatchlist.zoning || undefined
    });
    
    setIsCreating(false);
    setNewWatchlist({ name: '', minPrice: '', maxPrice: '', allotmentArea: '', zoning: '' });
  };

  const handleReadAndGo = async (logId: string, erfNumber: string) => {
    await markMatchLogRead(logId);
    // Since we don't have the exact coordinates in the match log, we navigate to the map with search query
    // The MapPage needs to rely on search to locate the ERF. Or we could just use Algolia search on MapPage.
    // Let's pass the state over:
    navigate('/app/map', { state: { queryErfNumber: erfNumber } });
  };

  if (isLoading) {
    return (
      <div className="flex-1 flex items-center justify-center">
         <div className="flex items-center gap-2 text-surface-500">
            <Activity className="h-5 w-5 animate-pulse" /> Loading Watchlists...
         </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-auto bg-surface-50 z-0 p-8 h-full">
      <div className="max-w-4xl mx-auto space-y-8">
        
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-surface-900 flex items-center gap-2">
               <Bell className="h-6 w-6 text-rose-500" /> Watchlists & Alerts
            </h1>
            <p className="text-sm text-surface-600 mt-1">Receive notifications when properties matching your criteria hit the market or update.</p>
          </div>
          <Button onClick={() => setIsCreating(true)} className="gap-2">
             <Plus className="h-4 w-4" /> New Watchlist
          </Button>
        </div>

        {isCreating && (
          <Card className="p-6 border-rose-200 shadow-sm animate-in fade-in zoom-in-95">
            <h2 className="text-sm font-semibold text-surface-900 mb-4">Create New Watchlist</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="watchlist-name" className="text-xs font-semibold text-surface-500 mb-1 block uppercase tracking-wider">Watchlist Name</label>
                  <Input 
                    id="watchlist-name"
                    name="watchlistName"
                    placeholder="e.g. Camps Bay Luxury" 
                    value={newWatchlist.name}
                    aria-label="Watchlist Name"
                    onChange={(e) => setNewWatchlist({...newWatchlist, name: e.target.value})}
                  />
               </div>
               <div>
                  <label htmlFor="watchlist-area" className="text-xs font-semibold text-surface-500 mb-1 block uppercase tracking-wider">Allotment Area</label>
                  <Input 
                    id="watchlist-area"
                    name="watchlistArea"
                    placeholder="e.g. CAMPS BAY" 
                    value={newWatchlist.allotmentArea}
                    aria-label="Allotment Area"
                    onChange={(e) => setNewWatchlist({...newWatchlist, allotmentArea: e.target.value})}
                  />
               </div>
               <div>
                  <label htmlFor="watchlist-min-price" className="text-xs font-semibold text-surface-500 mb-1 block uppercase tracking-wider">Min Price (R)</label>
                  <Input 
                    id="watchlist-min-price"
                    name="watchlistMinPrice"
                    type="number" 
                    placeholder="2000000" 
                    value={newWatchlist.minPrice}
                    aria-label="Min Price (R)"
                    onChange={(e) => setNewWatchlist({...newWatchlist, minPrice: e.target.value})}
                  />
               </div>
               <div>
                  <label htmlFor="watchlist-max-price" className="text-xs font-semibold text-surface-500 mb-1 block uppercase tracking-wider">Max Price (R)</label>
                  <Input 
                    id="watchlist-max-price"
                    name="watchlistMaxPrice"
                    type="number" 
                    placeholder="5000000" 
                    value={newWatchlist.maxPrice}
                    aria-label="Max Price (R)"
                    onChange={(e) => setNewWatchlist({...newWatchlist, maxPrice: e.target.value})}
                  />
               </div>
               <div>
                  <label htmlFor="watchlist-zoning" className="text-xs font-semibold text-surface-500 mb-1 block uppercase tracking-wider">Zoning</label>
                  <Input 
                    id="watchlist-zoning"
                    name="watchlistZoning"
                    placeholder="e.g. SR1" 
                    value={newWatchlist.zoning}
                    aria-label="Zoning"
                    onChange={(e) => setNewWatchlist({...newWatchlist, zoning: e.target.value})}
                  />
               </div>
            </div>
            <div className="mt-6 flex gap-3">
               <Button onClick={handleCreate} disabled={!newWatchlist.name} className="bg-rose-600 hover:bg-rose-700">Save Watchlist</Button>
               <Button variant="outline" onClick={() => setIsCreating(false)}>Cancel</Button>
            </div>
          </Card>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="space-y-6">
             <h2 className="text-lg font-semibold text-surface-900 border-b border-surface-200 pb-2">Your Watchlists</h2>
             {watchlists.length === 0 ? (
               <div className="text-center py-8 bg-surface-50 border border-surface-200 rounded-lg">
                  <Bell className="h-8 w-8 text-surface-300 mx-auto mb-2" />
                  <p className="text-sm text-surface-500">No watchlists configured yet.</p>
               </div>
             ) : (
               <div className="space-y-4">
                 {watchlists.map(wl => (
                   <div key={wl.id} className="p-4 bg-surface-50 border border-surface-200 rounded-lg shadow-sm space-y-2">
                     <div className="flex justify-between items-start">
                       <h3 className="font-semibold text-surface-900">{wl.name}</h3>
                       <button 
                         onClick={() => deleteWatchlist(wl.id)} 
                         aria-label={`Delete watchlist ${wl.name}`}
                         className="text-surface-400 hover:text-rose-600 transition-colors cursor-pointer"
                       >
                         <Trash2 className="h-4 w-4" />
                       </button>
                     </div>
                     <div className="space-y-1 text-xs text-surface-500">
                        {wl.filters.allotmentArea && <div><span className="font-medium">Area:</span> {wl.filters.allotmentArea}</div>}
                        {wl.filters.zoning && <div><span className="font-medium">Zoning:</span> {wl.filters.zoning}</div>}
                        {(wl.filters.minPrice || wl.filters.maxPrice) && (
                          <div>
                            <span className="font-medium">Price:</span> R {wl.filters.minPrice?.toLocaleString() || '0'} - {wl.filters.maxPrice ? `R ${wl.filters.maxPrice.toLocaleString()}` : 'Any'}
                          </div>
                        )}
                     </div>
                  </div>
                ))}
              </div>
            )}
         </div>

         <div className="space-y-6 md:col-span-2">
            <h2 className="text-lg font-semibold text-surface-900 border-b border-surface-200 pb-2">Recent Match Alerts</h2>
            {matchLogs.length === 0 ? (
              <div className="text-center py-12 bg-surface-50 border border-surface-200 rounded-lg">
                <Search className="h-8 w-8 text-surface-300 mx-auto mb-2" />
                <p className="text-sm text-surface-500">No alerts yet. We'll notify you when new properties match your watchlists.</p>
              </div>
            ) : (
              <div className="space-y-3">
                {matchLogs.map(log => {
                  const matchedWatchlist = watchlists.find(w => w.id === log.watchlistId);
                  return (
                    <div key={log.id} className={cn(
                      "p-4 border rounded-lg flex items-center justify-between transition-colors",
                      !log.read ? "bg-rose-50 border-rose-200" : "bg-surface-50 border-surface-200"
                    )}>
                       <div>
                         <div className="flex items-center gap-2 mb-1">
                            <div className={cn("h-2 w-2 rounded-full", !log.read ? "bg-rose-500" : "bg-surface-300")} />
                            <span className="text-xs font-semibold text-surface-500 uppercase tracking-widest">{matchedWatchlist?.name || 'Unknown Watchlist'}</span>
                         </div>
                         <h3 className="text-base font-semibold text-surface-900">ERF {log.erfNumber} in {log.allotmentArea}</h3>
                          <p className="text-xs text-surface-500 mt-1">Matched on {new Date(log.matchedAt).toLocaleDateString()}</p>
                        </div>
                        <Button variant="outline" size="sm" onClick={() => handleReadAndGo(log.id, log.erfNumber)} className="gap-2">
                          <MapPin className="h-4 w-4" /> View Map
                        </Button>
                     </div>
                   );
                 })}
               </div>
             )}
          </div>
        </div>
      </div>
    </div>
  );
};
