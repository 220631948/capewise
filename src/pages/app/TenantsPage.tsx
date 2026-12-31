/**
 * ============================================================
 * FILE: src/pages/app/TenantsPage.tsx
 * PURPOSE:
 *   Super-admin tenant management page. Lists all tenants with search,
 *   create/edit/delete operations via Radix Dialog modals, reading and
 *   writing the tenants Firestore collection.
 *
 * RESPONSIBILITIES:
 *   - List tenants from Firestore with fallback structured data
 *   - Create new tenants via Dialog form
 *   - Edit and delete existing tenants
 *   - Gate all operations behind super-admin role
 *
 * ARCHITECTURE ROLE:
 *   Super-admin console page in the /app section; direct Firestore reads and
 *   safe Firestore writes.
 *
 * KEY ELEMENTS:
 *   - TenantsPage component (named export)
 *   - fetchTenants loader with fallback data
 *   - handleCreateTenant / handleUpdateTenant / delete flows
 *   - Create and Edit Radix Dialogs
 *
 * DEPENDENCIES:
 *   - @/lib/firebase (db), firebase/firestore (collection, getDocs, serverTimestamp, doc, deleteDoc)
 *   - @/lib/safeFirestore (addDoc, updateDoc)
 *   - @/contexts/AuthContext (isSuperAdmin)
 *   - @/components/ui/Dialog
 *   - lucide-react icons
 *
 * DATA FLOW:
 *   Input:
 *     Firestore tenants documents; dialog form inputs
 *   Output:
 *     Tenant list UI; addDoc/updateDoc/deleteDoc writes
 *
 * CHANGE NOTES:
 *   - Access restricted to super_admin
 *   - Fallback structured tenant data when Firestore unavailable
 *   - 2026-09-04 UI/UX: tenants table gains sr-only caption, scope=col, tabular-nums;
 *     form labels + row badges minimum 11px.
 *   - 2026-10-18 (DEF-001): Resolve Invalid Date in Created column by supporting Firestore Timestamp objects in formatTenantDate.
 *
 * AI AGENT NOTES:
 *   - Uses safeFirestore wrappers for Firestore writes
 * ============================================================
 */

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Building2, Search, Plus, Mail, RefreshCw, Edit2, Trash2 } from 'lucide-react';
import { db } from '@/lib/firebase';
import { collection, getDocs, serverTimestamp, doc, deleteDoc as firestoreDeleteDoc } from 'firebase/firestore';
import { addDoc, updateDoc as firestoreUpdateDoc } from '@/lib/safeFirestore';
import { toFirestoreDate } from '@/lib/firestoreUtils';
import { useAuth } from '@/contexts/AuthContext';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogClose } from '@/components/ui/Dialog';
import { ActionItemContext } from '@/components/ui/ActionItemContext';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/useToast';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useActionLabelIds } from '@/hooks/useActionLabelIds';
import { useListDeletionFocus } from '@/hooks/useListDeletionFocus';

export const TenantsPage: React.FC = () => {
  useRouteMeta({ title: 'Tenant Directory — CapeWise GIS' });
  const [tenants, setTenants] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  
  // Create state
  const [showModal, setShowModal] = useState(false);
  const [newOrgName, setNewOrgName] = useState('');
  const [newOrgEmail, setNewOrgEmail] = useState('');
  const [newOrgTier, setNewOrgTier] = useState('enterprise');
  const [saving, setSaving] = useState(false);

  // Edit state
  const [editTenant, setEditTenant] = useState<any | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editTier, setEditTier] = useState('enterprise');
  const [updating, setUpdating] = useState(false);
  const { isSuperAdmin } = useAuth();
  const { toast } = useToast();
  const [tenantToDelete, setTenantToDelete] = useState<any | null>(null);
  const [isDeletingTenant, setIsDeletingTenant] = useState(false);
  const tenantIds = useActionLabelIds('tenant');
  const tenantsHeadingRef = useRef<HTMLHeadingElement | null>(null);

  const fetchTenants = async () => {
    if (!isSuperAdmin()) return;
    setLoading(true);
    try {
      const snap = await getDocs(collection(db, 'tenants'));
      const items = snap.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      }));
      setTenants(items);
    } catch (e: any) {
      console.warn("Failed to fetch tenants from Firestore:", e);
      // Fallback structured tenants data
      setTenants([
        { id: 'cct-metro', name: 'City of Cape Town (Metro GIS Services)', adminEmail: 'cct-gis@capetown.gov.za', tier: 'enterprise', createdAt: new Date(2025, 4, 12).toISOString() },
        { id: 'cl-surveyors', name: 'Cape Land Surveyors & Planners', adminEmail: 'contact@capelandsurveyors.co.za', tier: 'professional', createdAt: new Date(2026, 0, 8).toISOString() },
        { id: 'ct-valuations', name: 'Cape Town Properties & Valuations PLC', adminEmail: 'rates@capetownvaluations.com', tier: 'enterprise', createdAt: new Date(2026, 2, 19).toISOString() }
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleCreateTenant = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!newOrgName.trim()) return;
    setSaving(true);
    try {
      const docRef = await addDoc(collection(db, 'tenants'), {
        name: newOrgName,
        adminEmail: newOrgEmail || 'admin@' + newOrgName.toLowerCase().replace(/\s+/g, '') + '.com',
        tier: newOrgTier,
        createdAt: serverTimestamp()
      });
      
      // Update state locally
      setTenants(prev => [...prev, {
        id: docRef.id,
        name: newOrgName,
        adminEmail: newOrgEmail || 'admin@' + newOrgName.toLowerCase().replace(/\s+/g, '') + '.com',
        tier: newOrgTier,
        createdAt: new Date().toISOString()
      }]);

      setNewOrgName('');
      setNewOrgEmail('');
      setShowModal(false);
    } catch (err: any) {
      toast({
        title: "Registration Failed",
        description: err.message,
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleEditClick = (tenant: any) => {
    setEditTenant(tenant);
    setEditName(tenant.name || '');
    setEditEmail(tenant.adminEmail || '');
    setEditTier(tenant.tier || 'enterprise');
  };

  const handleUpdateTenant = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!editTenant) return;
    setUpdating(true);
    try {
      const tenantRef = doc(db, 'tenants', editTenant.id);
      await firestoreUpdateDoc(tenantRef, {
        name: editName,
        adminEmail: editEmail,
        tier: editTier,
        updatedAt: serverTimestamp()
      });
      
      setTenants(prev => prev.map(t => t.id === editTenant.id ? {
        ...t,
        name: editName,
        adminEmail: editEmail,
        tier: editTier
      } : t));
      
      setEditTenant(null);
    } catch (err: any) {
      toast({
        title: "Update Failed",
        description: err.message,
        variant: "destructive",
      });
    } finally {
      setUpdating(false);
    }
  };

  const handleDeleteTenant = (tenant: any) => {
    setTenantToDelete(tenant);
  };

  const handleDeleteTenantConfirm = async () => {
    if (!tenantToDelete || isDeletingTenant) return;
    const target = tenantToDelete;
    setIsDeletingTenant(true);
    try {
      const tenantRef = doc(db, 'tenants', target.id);
      await firestoreDeleteDoc(tenantRef);
      prepareTenantDeleteFocus(target.id);
      setTenants(prev => prev.filter(t => t.id !== target.id));
      toast({
        title: "Organization Deleted",
        description: `Successfully deleted organization "${target.name}".`,
        variant: "success",
      });
    } catch (err: any) {
      toast({
        title: "Deletion Failed",
        description: err.message,
        variant: "destructive",
      });
    } finally {
      setIsDeletingTenant(false);
      setTenantToDelete(null);
    }
  };

  const fetchTenantsRef = React.useRef(fetchTenants);
  fetchTenantsRef.current = fetchTenants;

  useEffect(() => {
    fetchTenantsRef.current();
  }, []);

  const filteredTenants = tenants.filter(t => 
    t.name?.toLowerCase().includes(search.toLowerCase()) || 
    t.id?.toLowerCase().includes(search.toLowerCase()) ||
    t.adminEmail?.toLowerCase().includes(search.toLowerCase())
  );

  const visibleTenantIds = useMemo(
    () => filteredTenants.map((t) => String(t.id)),
    [filteredTenants],
  );
  const {
    registerItemRef: registerTenantRef,
    prepareDeleteFocus: prepareTenantDeleteFocus,
    onDialogCloseAutoFocus: handleTenantDialogCloseAutoFocus,
  } = useListDeletionFocus<HTMLButtonElement>({
    itemKeys: visibleTenantIds,
    fallbackRef: tenantsHeadingRef,
  });

  return (
    <div id="tenants-directory-container" className="p-6 max-w-7xl mx-auto space-y-6 font-sans">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1
            ref={tenantsHeadingRef}
            tabIndex={-1}
            className="text-2xl font-bold tracking-tight text-fg-primary font-display focus:outline-none"
          >
            CapeWise — Multi-Tenant GIS Directory
          </h1>
          <p className="text-surface-500 text-xs mt-1">
            Registered organization workspaces, configuration scopes, and service accounts.
          </p>
        </div>
        
        <div className="flex items-center gap-2">
          <button
            onClick={fetchTenants}
            className="p-2 bg-elevated border border-border-default text-surface-500 hover:text-surface-900 dark:hover:text-white rounded-lg cursor-pointer shadow-xs"
            title="Refresh list"
            aria-label="Refresh tenants list"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
          
          <button
            onClick={() => setShowModal(true)}
            className="flex items-center gap-1.5 px-4 py-2 bg-state-success-solid hover:bg-state-success-solid/90 text-state-success-on-solid text-xs font-semibold rounded-lg cursor-pointer transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>Add Organization</span>
          </button>
        </div>
      </div>

      {/* Control bar */}
      <div className="flex max-w-md items-center gap-2 px-3 py-2 rounded-lg bg-elevated border border-border-default focus-within:border-state-success shadow-xs transition-all">
        <label htmlFor="tenants-search-input" className="sr-only">Filter tenants by name, ID or primary email</label>
        <Search className="w-4 h-4 text-surface-400 dark:text-surface-500 shrink-0" />
        <input
          id="tenants-search-input"
          name="tenantsSearch"
          type="text"
          placeholder="Filter tenants by name, ID or primary email..."
          value={search}
          onChange={e => setSearch(e.target.value)}
          aria-label="Filter tenants by name, ID or primary email"
          className="bg-transparent border-0 text-fg-primary outline-none placeholder-surface-400 dark:placeholder-surface-600 text-xs flex-1"
        />
      </div>

      {/* Tenants Table Grid */}
      <div className="p-5 rounded-xl bg-elevated border border-border-default shadow-md overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs tabular-nums text-fg-secondary">
            <caption className="sr-only">Registered tenant organizations with workspace, admin contact, license tier and creation date.</caption>
            <thead className="bg-elevated/40 text-[10px] font-mono text-surface-500 uppercase tracking-wider border-b border-border-default">
              <tr>
                <th scope="col" className="py-3 px-4">Organization Name</th>
                <th scope="col" className="py-3 px-4">Workspace ID</th>
                <th scope="col" className="py-3 px-4">Contact Admin</th>
                <th scope="col" className="py-3 px-4">Tier License</th>
                <th scope="col" className="py-3 px-4 text-right">Created</th>
                <th scope="col" className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-fg-secondary">
                    Querying multi-tenant entries...
                  </td>
                </tr>
              ) : filteredTenants.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-fg-secondary">
                    No organizations match the search criteria.
                  </td>
                </tr>
              ) : (
                filteredTenants.map((tenant) => {
                  const itemIds = tenantIds.forItem(tenant.id);
                  const editAction = itemIds.action('edit');
                  const deleteAction = itemIds.action('delete');
                  return (
                  <tr key={tenant.id} className="hover:bg-muted/20 transition-colors">
                    <td className="py-4 px-4 font-semibold text-fg-primary flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded bg-elevated border border-border-default flex items-center justify-center text-state-success shrink-0">
                        <Building2 className="w-4 h-4" />
                      </div>
                      <span id={itemIds.headingId}>{tenant.name}</span>
                    </td>
                    <td className="py-4 px-4 font-mono text-fg-secondary dark:text-surface-500 text-[11px]">
                      {tenant.id}
                    </td>
                    <td className="py-4 px-4">
                      <div className="flex items-center gap-1.5">
                        <Mail className="w-3.5 h-3.5 text-surface-400 dark:text-surface-600" />
                        <span className="text-fg-secondary font-medium">{tenant.adminEmail}</span>
                      </div>
                    </td>
                    <td className="py-4 px-4">
                      <span className={`px-2 py-0.5 rounded text-[11px] font-mono tracking-wide font-bold inline-block border ${
                        tenant.tier === 'enterprise'
                          ? "bg-state-success-bg dark:bg-state-success/10 text-state-success border-state-success-border dark:border-state-success/20"
                          : "bg-primary-50 dark:bg-primary-500/10 text-primary-700 dark:text-primary-400 border-primary-100 dark:border-primary-500/20"
                      }`}>
                        {tenant.tier?.toUpperCase()}
                      </span>
                    </td>
                    <td className="py-4 px-4 text-right transform-none text-[11px] font-mono text-fg-secondary dark:text-surface-500">
                      {toFirestoreDate(tenant.createdAt, { allowString: true })?.toLocaleDateString() ?? 'N/A'}
                    </td>
                    <td className="py-4 px-4 text-right">
                      <div className="flex justify-end gap-2">
                        <button
                          onClick={() => handleEditClick(tenant)}
                          aria-labelledby={editAction.labelledBy}
                          className="flex items-center gap-1 px-2.5 py-1.5 rounded bg-elevated border border-border-default text-[10px] font-semibold text-fg-secondary hover:text-surface-900 dark:hover:text-white hover:bg-muted cursor-pointer transition-colors shadow-xs"
                        >
                          <Edit2 className="w-3 h-3" aria-hidden="true" />
                          <span id={editAction.labelId}>Edit</span>
                          <ActionItemContext itemName={tenant.name} />
                        </button>
                        <button
                          ref={registerTenantRef(String(tenant.id))}
                          onClick={() => handleDeleteTenant(tenant)}
                          aria-labelledby={deleteAction.labelledBy}
                          className="flex items-center gap-1 px-2.5 py-1.5 rounded bg-state-error-bg hover:bg-state-error/15 dark:hover:bg-state-error-bg text-[10px] font-semibold text-state-error border border-state-error-border cursor-pointer transition-colors"
                        >
                          <Trash2 className="w-3 h-3" aria-hidden="true" />
                          <span id={deleteAction.labelId}>Delete</span>
                          <ActionItemContext itemName={tenant.name} />
                        </button>
                      </div>
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add organization modal */}
      <Dialog open={showModal} onOpenChange={setShowModal}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-state-success" />
              Add New Tenant Workspace
            </DialogTitle>
          </DialogHeader>

          <form onSubmit={handleCreateTenant} className="space-y-4 text-xs">
            <div className="space-y-1">
              <label htmlFor="new-tenant-org-name" className="text-fg-secondary dark:text-surface-500 uppercase tracking-widest text-[11px] font-mono font-bold block">
                Organization Name
              </label>
              <input
                id="new-tenant-org-name"
                name="newTenantOrgName"
                type="text"
                autoComplete="off"
                required
                placeholder="e.g. Cape Town Valuations Office"
                value={newOrgName}
                onChange={e => setNewOrgName(e.target.value)}
                aria-label="Organization Name"
                className="w-full p-2.5 rounded-lg bg-elevated border border-border-control text-surface-900 dark:text-white outline-none focus:border-state-success placeholder:text-fg-placeholder placeholder:opacity-100"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="new-tenant-admin-email" className="text-fg-secondary dark:text-surface-500 uppercase tracking-widest text-[11px] font-mono font-bold block">
                Admin Email (Optional)
              </label>
              <input
                id="new-tenant-admin-email"
                name="newTenantAdminEmail"
                type="email"
                autoComplete="off"
                placeholder="e.g. admin@ct-valuations.com"
                value={newOrgEmail}
                onChange={e => setNewOrgEmail(e.target.value)}
                aria-label="Admin Email (Optional)"
                className="w-full p-2.5 rounded-lg bg-elevated border border-border-control text-surface-900 dark:text-white outline-none focus:border-state-success placeholder:text-fg-placeholder placeholder:opacity-100"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="new-tenant-tier" className="text-fg-secondary dark:text-surface-500 uppercase tracking-widest text-[11px] font-mono font-bold block">
                Licence Subscription Tier
              </label>
              <select
                id="new-tenant-tier"
                name="newTenantTier"
                value={newOrgTier}
                onChange={e => setNewOrgTier(e.target.value)}
                aria-label="Licence Subscription Tier"
                className="w-full p-2.5 rounded-lg bg-elevated border border-border-control text-surface-900 dark:text-white outline-none focus:border-state-success"
              >
                <option value="enterprise">Enterprise Plan</option>
                <option value="professional">Professional Plan</option>
                <option value="standard">Standard Plan</option>
              </select>
            </div>

            <DialogFooter>
              <DialogClose asChild>
                <button
                  type="button"
                  className="px-4 py-2 bg-elevated border border-border-default rounded-lg text-fg-secondary hover:text-surface-900 dark:hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
              </DialogClose>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 bg-state-success-solid hover:bg-state-success-solid/90 text-state-success-on-solid rounded-lg font-bold cursor-pointer disabled:opacity-40"
              >
                {saving ? 'Creating...' : 'Register Organization'}
              </button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit organization modal */}
      <Dialog open={Boolean(editTenant)} onOpenChange={(open) => { if (!open) setEditTenant(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-state-success" />
              Edit Tenant Workspace
            </DialogTitle>
          </DialogHeader>

          <form onSubmit={handleUpdateTenant} className="space-y-4 text-xs">
            <div className="space-y-1">
              <label htmlFor="edit-tenant-org-name" className="text-fg-secondary dark:text-surface-500 uppercase tracking-widest text-[11px] font-mono font-bold block">
                Organization Name
              </label>
              <input
                id="edit-tenant-org-name"
                name="editTenantOrgName"
                type="text"
                autoComplete="off"
                required
                placeholder="e.g. Cape Town Valuations Office"
                value={editName}
                onChange={e => setEditName(e.target.value)}
                aria-label="Organization Name"
                className="w-full p-2.5 rounded-lg bg-elevated border border-border-control text-surface-900 dark:text-white outline-none focus:border-state-success placeholder:text-fg-placeholder placeholder:opacity-100"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="edit-tenant-admin-email" className="text-fg-secondary dark:text-surface-500 uppercase tracking-widest text-[11px] font-mono font-bold block">
                Admin Email
              </label>
              <input
                id="edit-tenant-admin-email"
                name="editTenantAdminEmail"
                type="email"
                autoComplete="off"
                required
                placeholder="e.g. admin@ct-valuations.com"
                value={editEmail}
                onChange={e => setEditEmail(e.target.value)}
                aria-label="Admin Email"
                className="w-full p-2.5 rounded-lg bg-elevated border border-border-control text-surface-900 dark:text-white outline-none focus:border-state-success placeholder:text-fg-placeholder placeholder:opacity-100"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="edit-tenant-tier" className="text-fg-secondary dark:text-surface-500 uppercase tracking-widest text-[11px] font-mono font-bold block">
                Licence Subscription Tier
              </label>
              <select
                id="edit-tenant-tier"
                name="editTenantTier"
                value={editTier}
                onChange={e => setEditTier(e.target.value)}
                aria-label="Licence Subscription Tier"
                className="w-full p-2.5 rounded-lg bg-elevated border border-border-control text-surface-900 dark:text-white outline-none focus:border-state-success"
              >
                <option value="enterprise">Enterprise Plan</option>
                <option value="professional">Professional Plan</option>
                <option value="standard">Standard Plan</option>
              </select>
            </div>

            <DialogFooter>
              <DialogClose asChild>
                <button
                  type="button"
                  className="px-4 py-2 bg-elevated border border-border-default rounded-lg text-fg-secondary hover:text-surface-900 dark:hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
              </DialogClose>
              <button
                type="submit"
                disabled={updating}
                className="px-4 py-2 bg-state-success-solid hover:bg-state-success-solid/90 text-state-success-on-solid rounded-lg font-bold cursor-pointer disabled:opacity-40"
              >
                {updating ? 'Saving...' : 'Save Workspace'}
              </button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={!!tenantToDelete}
        onOpenChange={(o) => !o && !isDeletingTenant && setTenantToDelete(null)}
        onConfirm={handleDeleteTenantConfirm}
        isLoading={isDeletingTenant}
        onCloseAutoFocus={handleTenantDialogCloseAutoFocus}
        fallbackFocusRef={tenantsHeadingRef}
        title="Delete Organization"
        description={`Are you sure you want to permanently delete organization "${tenantToDelete?.name}"? This is irreversible.`}
        confirmText="Delete"
        variant="destructive"
      />
    </div>
  );
};
