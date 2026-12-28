/**
 * ============================================================
 * FILE: src/components/admin/SoftDeleteManager.tsx
 * PURPOSE:
 *   Super-admin-only retention panel for soft-deleted records (currently
 *   `user_profiles`), supporting audited restore with justification and
 *   audited permanent erasure via `POST /api/admin/users/:uid/erase`.
 *
 * RESPONSIBILITIES:
 *   - Lists `user_profiles` documents where `deletedAt != null`.
 *   - Restore flow: require a non-empty justification, `updateDoc` via
 *     `@/lib/safeFirestore` clearing deletedAt/deletedBy and stamping
 *     restoredAt/restoredBy, then audit-log the action and toast.
 *   - Permanent erasure flow: require non-empty `ticketId` and `justification`,
 *     display an explicit confirmation dialog, invoke
 *     `POST /api/admin/users/:uid/erase` with a verified Bearer token, and
 *     display the immutable audit log ID on success.
 *   - Renders nothing for non-super-admin viewers.
 *
 * ARCHITECTURE ROLE:
 *   Consumed on admin data-retention / account-management pages as the
 *   restore surface for the platform's soft-delete strategy.
 *
 * KEY ELEMENTS:
 *   - `DeletedEntity` (interface) — soft-delete record shape.
 *   - `SoftDeleteManager` — React.FC (named export); `handleRestore`,
 *     `handleHardDelete`, `fetchDeletedRecords` internals.
 *
 * DEPENDENCIES:
 *   - react, lucide-react, motion/react
 *   - `db`, `auth` from '@/lib/firebase'; firebase/firestore (collection,
 *     query, where, getDocs, doc, serverTimestamp)
 *   - `updateDoc` from '@/lib/safeFirestore' (wrapped safe writer)
 *   - `useProfile`, `auditService`, `useToast`, Button/Card/Input
 *
 * DATA FLOW:
 *   Input:
 *     `user_profiles` docs where deletedAt != null; justification text;
 *     auth user.
 *   Output:
 *     safeFirestore restore write; `auditService.logAction(...)`;
 *     toast feedback; refreshed list.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Wired `handleHardDelete` to `POST /api/admin/users/:uid/erase`
 *     behind an explicit `ConfirmDialog` requiring non-empty `ticketId` and
 *     `justification`, recording an immutable server-side audit log entry.
 *   - Restore refuses empty justification.
 *   - All restores MUST go through `@/lib/safeFirestore`; do not bypass
 *     it with raw Firestore writes.
 *
 * AI AGENT NOTES:
 *   - RBAC guardrail: super_admin only; restore and permanent erasure are
 *     audited privileged actions. Server-side `adminRequireRole(['super_admin'])`
 *     is the security boundary for erasure.
 * ============================================================
 */

import React, { useState, useEffect } from 'react';
import { db, auth } from '@/lib/firebase';
import { collection, query, where, getDocs, doc, serverTimestamp } from 'firebase/firestore';
import { updateDoc } from '@/lib/safeFirestore';
import { useProfile } from '@/contexts/useProfile';
import { auditService } from '@/services/AuditService';
import { Loader2, RefreshCcw, ShieldAlert, Trash2, UserX } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { IconButton } from '@/components/ui/IconButton';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Input } from '@/components/ui/Input';
import { useToast } from '@/components/ui/useToast';

interface DeletedEntity {
  id: string;
  collectionId: string;
  type: string;
  name: string;
  deletedAt: string;
  deletedBy: string;
}

export const SoftDeleteManager = () => {
  const { isSuperAdmin } = useProfile();
  const [loading, setLoading] = useState(false);
  const [deletedEntities, setDeletedEntities] = useState<DeletedEntity[]>([]);
  const [ticketId, setTicketId] = useState('');
  const [justification, setJustification] = useState('');
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
  const [pendingEraseEntity, setPendingEraseEntity] = useState<DeletedEntity | null>(null);
  const { toast } = useToast();

  const fetchDeletedRecords = React.useCallback(async () => {
    if (!isSuperAdmin) return;
    setLoading(true);
    try {
      // Simulate/mock fetching recently soft-deleted items across some common collections
      // In a real database we wouldn't use collectionGroup for this unless indexed,
      // but for demonstration we'll look for deleted user profiles specifically.
      const q = query(
        collection(db, 'user_profiles'),
        where('deletedAt', '!=', null)
      );
      const snap = await getDocs(q);
      const items: DeletedEntity[] = [];
      snap.forEach(d => {
        const data = d.data();
        if (data.deletedAt) {
          items.push({
            id: d.id,
            collectionId: 'user_profiles',
            type: 'User Profile',
            name: data.fullName || data.email || d.id,
            deletedAt: data.deletedAt,
            deletedBy: data.deletedBy || 'unknown'
          });
        }
      });
      setDeletedEntities(items);
    } catch (err) {
      console.warn('[SoftDeleteManager] Failed to fetch deleted items', err);
    } finally {
      setLoading(false);
    }
  }, [isSuperAdmin]);

  useEffect(() => {
    fetchDeletedRecords();
  }, [fetchDeletedRecords]);

  const handleRestore = async (entity: DeletedEntity) => {
    if (!isSuperAdmin || !auth.currentUser) return;
    if (!justification.trim()) {
      toast({
        title: "Justification Required",
        description: "Please provide a restoration justification note.",
        variant: "warning",
      });
      return;
    }

    setActionLoadingId(entity.id);
    try {
      const ref = doc(db, entity.collectionId, entity.id);
      
      // We perform a safe restoration update
      await updateDoc(ref, {
        deletedAt: null,
        deletedBy: null,
        restoredAt: serverTimestamp(),
        restoredBy: auth.currentUser.uid
      });

      // Audit Log
      await auditService.logAction({
        action: 'user_restored',
        targetId: entity.id,
        targetTenant: 'system',
        justification: justification,
        metadata: { restoredType: entity.type }
      });

      setJustification('');
      setDeletedEntities(prev => prev.filter(e => e.id !== entity.id));
      toast({
        title: "Entity Restored",
        description: `Successfully restored ${entity.name}.`,
        variant: "success",
      });
    } catch (err: any) {
      console.error('[SoftDeleteManager] Restore failed:', err);
      toast({
        title: "Restoration Failed",
        description: err.message,
        variant: "destructive",
      });
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleHardDelete = (entity: DeletedEntity) => {
    if (!isSuperAdmin || !auth.currentUser) return;
    if (!ticketId.trim()) {
      toast({
        title: "Ticket Reference Required",
        description: "Please provide the deletion support ticket ID before purging a user account.",
        variant: "warning",
      });
      return;
    }
    if (!justification.trim()) {
      toast({
        title: "Justification Required",
        description: "Please provide an audit justification note before purging a user account.",
        variant: "warning",
      });
      return;
    }
    setPendingEraseEntity(entity);
  };

  const handleConfirmHardDelete = async () => {
    const entity = pendingEraseEntity;
    if (!entity || !isSuperAdmin || !auth.currentUser) return;

    const trimmedTicketId = ticketId.trim();
    const trimmedJustification = justification.trim();
    if (!trimmedTicketId || !trimmedJustification) {
      setPendingEraseEntity(null);
      return;
    }

    setActionLoadingId(entity.id);
    try {
      const token = await auth.currentUser.getIdToken();
      const response = await fetch(`/api/admin/users/${encodeURIComponent(entity.id)}/erase`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ticketId: trimmedTicketId,
          justification: trimmedJustification,
        }),
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.error || `Permanent erasure failed (HTTP ${response.status}).`);
      }

      setTicketId('');
      setJustification('');
      setDeletedEntities(prev => prev.filter(e => e.id !== entity.id));
      toast({
        title: "User Permanently Erased",
        description: payload?.auditLogId
          ? `Erased ${entity.name} for ticket ${trimmedTicketId}. Audit log ID: ${payload.auditLogId}.`
          : `Erased ${entity.name} for ticket ${trimmedTicketId}.`,
        variant: "success",
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Permanent erasure failed.';
      console.error('[SoftDeleteManager] Permanent erasure failed:', err);
      toast({
        title: "Erasure Failed",
        description: message,
        variant: "destructive",
      });
    } finally {
      setActionLoadingId(null);
      setPendingEraseEntity(null);
    }
  };

  if (!isSuperAdmin) return null;

  return (
    <Card className="bg-surface-900 border-surface-800 text-surface-200 shadow-xl overflow-hidden">
      <CardHeader className="border-b border-surface-800 bg-surface-900 px-6 py-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-state-error/10 border border-state-error/20 flex items-center justify-center">
              <ShieldAlert className="w-5 h-5 text-state-error" />
            </div>
            <div>
              <CardTitle className="text-white text-base">Restoration & Retention</CardTitle>
              <p className="text-xs text-surface-400">Manage soft-deleted system entities</p>
            </div>
          </div>
          <IconButton
            type="button"
            variant="ghost"
            size="sm"
            icon={loading ? Loader2 : RefreshCcw}
            iconClassName={loading ? 'animate-spin' : undefined}
            label="Refresh deleted records"
            onClick={fetchDeletedRecords}
            disabled={loading}
            className="border border-surface-700 hover:bg-surface-800 text-surface-200"
          />
        </div>
      </CardHeader>
      <CardContent className="p-6">
        <div className="mb-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input
            aria-label="Support ticket reference ID"
            placeholder="Deletion ticket reference ID (Required for Purge)"
            value={ticketId}
            onChange={e => setTicketId(e.target.value)}
            className="bg-surface-800/50 border-surface-700 text-sm h-10 w-full"
          />
          <Input
            aria-label="Audit justification note"
            placeholder="Audit justification note (Required for Restore or Purge)"
            value={justification}
            onChange={e => setJustification(e.target.value)}
            className="bg-surface-800/50 border-surface-700 text-sm h-10 w-full"
          />
        </div>

        {deletedEntities.length === 0 ? (
          <div className="text-center py-10 bg-surface-800/20 rounded-xl border border-dashed border-surface-700/50">
            <UserX className="w-8 h-8 text-surface-600 mx-auto mb-3" />
            <p className="text-sm font-medium text-surface-400">No deleted entities detected in retention window</p>
          </div>
        ) : (
          <div className="space-y-3">
            {deletedEntities.map(ent => (
              <div key={ent.id} className="flex flex-col sm:flex-row items-start sm:items-center justify-between p-4 rounded-xl bg-surface-800/30 border border-surface-700/50">
                <div className="mb-3 sm:mb-0">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="text-sm font-semibold text-surface-200">{ent.name}</span>
                    <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded-full bg-surface-700 text-surface-300">
                      {ent.type}
                    </span>
                  </div>
                  <div className="text-xs text-surface-500 font-mono">
                    Deleted: {new Date(ent.deletedAt).toLocaleString()} | ID: {ent.id}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button 
                    variant="outline" 
                    size="sm" 
                    disabled={actionLoadingId === ent.id}
                    onClick={() => handleRestore(ent)}
                    className="border-state-warning/30 text-state-warning hover:bg-state-warning/10 hover:border-state-warning/50 gap-1.5"
                  >
                    {actionLoadingId === ent.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCcw className="w-3.5 h-3.5" />}
                    Restore
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={actionLoadingId === ent.id}
                    onClick={() => handleHardDelete(ent)}
                    className="border-state-error/30 text-state-error hover:bg-state-error/10 hover:border-state-error/50 gap-1.5"
                  >
                    {actionLoadingId === ent.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                    Purge
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>

      <ConfirmDialog
        open={Boolean(pendingEraseEntity)}
        onOpenChange={(open) => {
          if (!open && !actionLoadingId) {
            setPendingEraseEntity(null);
          }
        }}
        title="Permanently erase user account?"
        description={
          pendingEraseEntity
            ? `This will permanently delete account ${pendingEraseEntity.name} (${pendingEraseEntity.id}), including authentication credentials, saved records, preferences, and uploaded files, and record an immutable audit log entry. Ticket: ${ticketId.trim()} | Justification: ${justification.trim()}. This action cannot be undone.`
            : 'This action cannot be undone.'
        }
        confirmText="Permanently erase"
        cancelText="Cancel"
        variant="destructive"
        isLoading={Boolean(pendingEraseEntity && actionLoadingId === pendingEraseEntity.id)}
        onConfirm={handleConfirmHardDelete}
      />
    </Card>
  );
};
