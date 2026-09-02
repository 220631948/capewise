/**
 * ============================================================
 * FILE: src/pages/app/DealsPage.tsx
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
 * FILE: src/pages/app/DealsPage.tsx
 * PURPOSE:
 *   Deal pipeline page for tracking acquisitions, parcel options, and client
 *   transactions. Supports creating deals, advancing them through pipeline
 *   stages, and editing/deleting records via the useDeals hook.
 *
 * RESPONSIBILITIES:
 *   - Render pipeline metrics (total value, average deal, stage counts)
 *   - Provide add-deal modal with form validation
 *   - Update deal stage and edit/delete existing deals
 *   - Format monetary values in ZAR
 *
 * ARCHITECTURE ROLE:
 *   Route-level page in the /app section; thin UI over the useDeals hook.
 *
 * KEY ELEMENTS:
 *   - DealsPage component (default export, function declaration)
 *   - stages stage-configuration array
 *   - handleAddDeal / updateDealStage / updateDeal / deleteDeal usage
 *
 * DEPENDENCIES:
 *   - @/hooks/useDeals (Deal type)
 *   - @/components/ui (Button, Input, Textarea, Dialog)
 *   - lucide-react icons; react-router Link
 *
 * DATA FLOW:
 *   Input:
 *     Form fields (parcelId, projectName, address, stage, value, notes)
 *   Output:
 *     Deal CRUD Firestore operations via useDeals; metrics UI
 *
 * CHANGE NOTES:
 *   - Deal stages are prospect/contacted/offer/closed
 *   - Accessibility: hierarchical h1->h2->h3 heading order, text contrast tokens updated to text-surface-600, and aria-labels on stage buttons.
 *
 * AI AGENT NOTES:
 *   - Preserve the Deal['stage'] union when adding new stages
 * ============================================================
 */
import React, { useState } from 'react';
import { useDeals, Deal } from '@/hooks/useDeals';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Textarea } from '@/components/ui/Textarea';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/Dialog';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/useToast';
import { 
  FolderKanban, 
  TrendingUp, 
  Layers, 
  MapPin, 
  Plus, 
  Trash2, 
  ChevronLeft, 
  ChevronRight, 
  DollarSign, 
  Map, 
  Loader2, 
  CheckCircle2,
  AlertTriangle,
  RefreshCw
} from 'lucide-react';
import { Link } from 'react-router';

export default function DealsPage() {
  const { deals, isLoading, error, fetchDeals, createDeal, updateDealStage, updateDeal, deleteDeal } = useDeals();
  const { toast } = useToast();
  const [showAddModal, setShowAddModal] = useState(false);
  const [selectedDeal, setSelectedDeal] = useState<Deal | null>(null);
  const [dealToDelete, setDealToDelete] = useState<Deal | null>(null);

  // Form states
  const [parcelId, setParcelId] = useState('');
  const [projectName, setProjectName] = useState('');
  const [address, setAddress] = useState('');
  const [stage, setStage] = useState<Deal['stage']>('prospect');
  const [value, setValue] = useState('');
  const [notes, setNotes] = useState('');

  const formatZar = (val: number) => {
    return new Intl.NumberFormat('en-ZA', { style: 'currency', currency: 'ZAR', maximumFractionDigits: 0 }).format(val);
  };

  const stages: { id: Deal['stage']; label: string; color: string; bg: string; text: string }[] = [
    { id: 'prospect', label: 'Prospect Intake', color: 'border-blue-200', bg: 'bg-blue-50/50', text: 'text-blue-700' },
    { id: 'contacted', label: 'Contacted & Pitch', color: 'border-amber-200', bg: 'bg-amber-50/50', text: 'text-amber-700' },
    { id: 'offer', label: 'Offer & Negotiate', color: 'border-orange-200', bg: 'bg-orange-50/50', text: 'text-orange-700' },
    { id: 'closed', label: 'Closed/SLA Signed', color: 'border-emerald-200', bg: 'bg-emerald-50/50', text: 'text-emerald-700' }
  ];

  const handleAddDeal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!parcelId || !projectName) return;
    try {
      await createDeal({
        parcelId,
        projectName,
        address,
        stage,
        value: parseFloat(value) || 0,
        notes
      });
      toast({
        title: "Listing Added",
        description: `Successfully added listing "${projectName}".`,
        variant: "default",
      });
      // Reset
      setParcelId('');
      setProjectName('');
      setAddress('');
      setStage('prospect');
      setValue('');
      setNotes('');
      setShowAddModal(false);
    } catch (err) {
      toast({
        title: "Error",
        description: "Failed to create deal listing. Please try again.",
        variant: "destructive",
      });
    }
  };

  const handleUpdateStage = async (id: string, newStage: Deal['stage'], name: string) => {
    try {
      await updateDealStage(id, newStage);
      toast({
        title: "Stage Updated",
        description: `Listing "${name}" moved to stage.`,
        variant: "default",
      });
    } catch (err) {
      toast({
        title: "Error",
        description: "Failed to update listing stage.",
        variant: "destructive",
      });
    }
  };

  // Metrics
  const totalVolume = deals.reduce((sum, d) => sum + d.value, 0);
  const averageDeal = deals.length > 0 ? totalVolume / deals.length : 0;
  const stageCounts = deals.reduce((acc, d) => {
    acc[d.stage] = (acc[d.stage] || 0) + 1;
    return acc;
  }, {} as Record<Deal['stage'], number>);

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6 font-sans">
      {/* HEADER SECTION */}
      <div className="flex flex-col md:flex-row md:items-center justify-between pb-4 border-b border-surface-200 gap-4">
        <div>
          <h1 className="text-2xl font-bold font-display text-surface-900 tracking-tight flex items-center gap-2">
            <FolderKanban className="h-6 w-6 text-primary-500" />
            CapeWise Deal Pipeline
          </h1>
          <p className="text-xs text-surface-600 mt-1">
            Track acquisitions, strategic parcel options, and client transactions across Cape Town.
          </p>
        </div>
        <Button 
          onClick={() => setShowAddModal(true)} 
          className="bg-primary-600 hover:bg-primary-700 text-white font-semibold text-xs h-9 flex items-center gap-1.5 self-start md:self-auto"
        >
          <Plus className="h-4 w-4" />
          Add New Listing
        </Button>
      </div>

      {/* METRIC RIBBONS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-surface-50 border border-surface-200 rounded-xl p-4 flex items-center gap-4 shadow-sm">
          <div className="w-10 h-10 rounded-lg bg-primary-50 flex items-center justify-center text-primary-600">
            <TrendingUp className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[10px] uppercase font-bold text-surface-600 tracking-wider">Total Pipeline Value</p>
            <p className="text-lg font-bold text-surface-900 mt-0.5">{formatZar(totalVolume)}</p>
          </div>
        </div>

        <div className="bg-surface-50 border border-surface-200 rounded-xl p-4 flex items-center gap-4 shadow-sm">
          <div className="w-10 h-10 rounded-lg bg-emerald-50 flex items-center justify-center text-emerald-600">
            <DollarSign className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[10px] uppercase font-bold text-surface-600 tracking-wider">Average Deal Price</p>
            <p className="text-lg font-bold text-surface-900 mt-0.5">{formatZar(averageDeal)}</p>
          </div>
        </div>

        <div className="bg-surface-50 border border-surface-200 rounded-xl p-4 flex items-center gap-4 shadow-sm">
          <div className="w-10 h-10 rounded-lg bg-orange-50 flex items-center justify-center text-orange-600">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[10px] uppercase font-bold text-surface-600 tracking-wider">Active Offer Phase</p>
            <p className="text-lg font-bold text-surface-900 mt-0.5">{stageCounts.offer || 0} Listed</p>
          </div>
        </div>

        <div className="bg-surface-50 border border-surface-200 rounded-xl p-4 flex items-center gap-4 shadow-sm">
          <div className="w-10 h-10 rounded-lg bg-blue-50 flex items-center justify-center text-blue-600">
            <Layers className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[10px] uppercase font-bold text-surface-600 tracking-wider">Active Deals</p>
            <p className="text-lg font-bold text-surface-900 mt-0.5">{deals.length} Opportunities</p>
          </div>
        </div>
      </div>

      {error ? (
        <div className="rounded-xl border border-state-error/30 bg-state-error/5 p-4 text-sm text-state-error flex items-start gap-3">
          <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
          <div>
            <p className="font-semibold">Deals unavailable</p>
            <p className="mt-0.5">{error}</p>
            <button
              onClick={fetchDeals}
              className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-state-error/40 bg-transparent px-2.5 py-1 text-xs font-semibold hover:bg-state-error/10"
            >
              <RefreshCw className="h-3 w-3" /> Retry
            </button>
          </div>
        </div>
      ) : isLoading ? (
        <div className="h-64 flex flex-col items-center justify-center gap-2">
          <Loader2 className="h-8 w-8 text-primary-500 animate-spin" />
          <p className="text-xs text-surface-500">Loading pipeline deals database...</p>
        </div>
      ) : (
        /* KANBAN GRID */
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 items-start">
          {stages.map((stg) => {
            const stageDeals = deals.filter(d => d.stage === stg.id);
            const totalStageValue = stageDeals.reduce((sum, d) => sum + d.value, 0);

            return (
              <div 
                key={stg.id} 
                className={`border ${stg.color} ${stg.bg} rounded-xl shadow-sm flex flex-col max-h-[70vh]`}
              >
                {/* Stage Header */}
                <div className="p-3 border-b border-surface-200 flex items-center justify-between">
                  <div>
                    <h2 className={`text-xs font-extrabold uppercase tracking-widest ${stg.text}`}>
                      {stg.label}
                    </h2>
                    <p className="text-[10px] text-surface-600 font-medium mt-0.5">
                      {stageDeals.length} Deals · {formatZar(totalStageValue)}
                    </p>
                  </div>
                </div>

                {/* Stage Body - Column cards list with scrollability */}
                <div className="p-2 space-y-3 overflow-y-auto max-h-[60vh] custom-scrollbar min-h-[200px]">
                  {stageDeals.length === 0 ? (
                    <div className="p-6 text-center border border-dashed border-surface-200 rounded-lg text-surface-600 text-[11px] font-medium">
                      No deals in this stage
                    </div>
                  ) : (
                    stageDeals.map((deal) => {
                      const stageIndex = stages.findIndex(s => s.id === stg.id);

                      return (
                        <div 
                          key={deal.id} 
                          className="bg-surface-50 border border-surface-200 rounded-lg p-3 shadow-xs hover:shadow-md transition-shadow relative group"
                        >
                          {/* Card header */}
                          <div className="flex items-start justify-between">
                            <div>
                              <h3 className="text-xs font-bold text-surface-800 leading-tight">
                                {deal.projectName}
                              </h3>
                              {deal.address && (
                                <p className="text-[10px] text-surface-600 font-medium mt-0.5 flex items-center gap-1">
                                  <MapPin className="h-3 w-3 inline text-surface-600" />
                                  {deal.address}
                                </p>
                              )}
                            </div>
                            <button 
                              onClick={() => setDealToDelete(deal)}
                              className="text-surface-300 hover:text-red-500 p-0.5 rounded transition-colors opacity-0 group-hover:opacity-100 absolute top-2 right-2"
                              title="Delete Deal"
                              aria-label={`Delete deal ${deal.projectName}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>

                          {/* Card details */}
                          <p className="text-xs font-extrabold text-primary-600 mt-2">
                            {formatZar(deal.value)}
                          </p>

                          <div className="mt-2 bg-surface-50 rounded p-1.5 border border-surface-100">
                            <p className="text-[10px] text-surface-600 line-clamp-3 leading-relaxed">
                              {deal.notes}
                            </p>
                          </div>

                          {/* Card action controls: Movability */}
                          <div className="flex items-center justify-between mt-3 pt-2.5 border-t border-surface-100">
                            <Link 
                              to={`/app/map`} 
                              state={{ focusParcelId: deal.parcelId }} 
                              className="text-[9px] font-bold uppercase tracking-wider text-primary-700 dark:text-primary-400 hover:text-primary-800 dark:hover:text-primary-300 flex items-center gap-1"
                            >
                              <Map className="w-3 h-3" /> Map Locator
                            </Link>

                            <div className="flex gap-1">
                              {stageIndex > 0 && (
                                <Button 
                                  variant="ghost" 
                                  size="icon" 
                                  aria-label="Move deal to previous stage"
                                  className="h-5 w-5 rounded p-0 text-surface-400 hover:text-surface-700 hover:bg-surface-100"
                                  onClick={() => updateDealStage(deal.id, stages[stageIndex - 1].id)}
                                >
                                  <ChevronLeft className="h-3.5 w-3.5" />
                                </Button>
                              )}
                              {stageIndex < stages.length - 1 && (
                                <Button 
                                  variant="ghost" 
                                  size="icon" 
                                  aria-label="Move deal to next stage"
                                  className="h-5 w-5 rounded p-0 text-surface-400 hover:text-surface-700 hover:bg-surface-100"
                                  onClick={() => updateDealStage(deal.id, stages[stageIndex + 1].id)}
                                >
                                  <ChevronRight className="h-3.5 w-3.5" />
                                </Button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ADD DEAL MODAL */}
      <Dialog open={showAddModal} onOpenChange={setShowAddModal}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wider">
              <FolderKanban className="w-4 h-4 text-primary-500" />
              Add Pipeline Listing
            </DialogTitle>
          </DialogHeader>

            <form onSubmit={handleAddDeal} className="space-y-4 pt-2">
              <div className="space-y-1.5">
                <label htmlFor="deal-project-name" className="text-[10px] font-bold uppercase tracking-wider text-surface-700">Project Reference / ERF Name</label>
                <Input 
                  id="deal-project-name"
                  value={projectName} 
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder="e.g. ERF 18239 (Claremont Redevelopment)"
                  aria-label="Project Reference / ERF Name"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="deal-parcel-id" className="text-[10px] font-bold uppercase tracking-wider text-surface-700">Parcel/ERF ID Reference</label>
                <Input 
                  id="deal-parcel-id"
                  value={parcelId} 
                  onChange={(e) => setParcelId(e.target.value)}
                  placeholder="e.g. cct-18239"
                  aria-label="Parcel/ERF ID Reference"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="deal-address" className="text-[10px] font-bold uppercase tracking-wider text-surface-700">Physical Address</label>
                <Input 
                  id="deal-address"
                  value={address} 
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="e.g. 12 Main Road, Claremont"
                  aria-label="Physical Address"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="deal-stage" className="text-[10px] font-bold uppercase tracking-wider text-surface-700">Listing Stage</label>
                  <select 
                    id="deal-stage"
                    value={stage} 
                    onChange={(e) => setStage(e.target.value as Deal['stage'])}
                    aria-label="Listing Stage"
                    className="w-full h-9 rounded-md border border-surface-200 font-medium text-xs px-2 focus:outline-none"
                  >
                    <option value="prospect">Prospect Intake</option>
                    <option value="contacted">Contacted & Pitch</option>
                    <option value="offer">Offer Phase</option>
                    <option value="closed">Closed Deal</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="deal-value" className="text-[10px] font-bold uppercase tracking-wider text-surface-700">Value (ZAR)</label>
                  <Input 
                    id="deal-value"
                    type="number" 
                    value={value} 
                    onChange={(e) => setValue(e.target.value)}
                    placeholder="e.g. 12500000"
                    aria-label="Value (ZAR)"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="deal-notes" className="text-[10px] font-bold uppercase tracking-wider text-surface-700">Pipeline Notes / Intelligence Brief</label>
                <Textarea 
                  id="deal-notes"
                  value={notes} 
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Brief on current planning restrictions, director contact details, structure options, target valuation..."
                  aria-label="Pipeline Notes / Intelligence Brief"
                  className="min-h-[80px]"
                />
              </div>

              <div className="flex gap-2 pt-2">
                <Button 
                  type="button" 
                  variant="outline" 
                  className="w-1/2" 
                  onClick={() => setShowAddModal(false)}
                >
                  Cancel
                </Button>
                <Button 
                  type="submit" 
                  className="w-1/2 bg-primary-600 hover:bg-primary-700 text-white font-semibold"
                >
                  Create Deal Card
                </Button>
              </div>
            </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={dealToDelete !== null}
        onOpenChange={(open) => {
          if (!open) setDealToDelete(null);
        }}
        title="Delete Deal Card"
        description="Are you sure you want to delete this deal? This action cannot be undone."
        confirmText="Delete"
        cancelText="Cancel"
        variant="destructive"
        onConfirm={async () => {
          if (dealToDelete) {
            try {
              await deleteDeal(dealToDelete.id);
              toast({
                title: "Deal Deleted",
                description: "The deal card was successfully removed from the pipeline.",
                variant: "success"
              });
            } catch (err: any) {
              toast({
                title: "Error",
                description: err.message || "Failed to delete deal.",
                variant: "destructive"
              });
            } finally {
              setDealToDelete(null);
            }
          }
        }}
      />
    </div>
  );
}
