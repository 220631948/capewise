/**
 * ============================================================
 * FILE: src/components/admin/SoftDeleteManager.tsx
 * PURPOSE:
 *   Super-admin-only retention panel for soft-deleted records (currently
 *   `user_profiles`), supporting audited restore with justification and
 *   deliberately blocking hard deletion from the UI.
 *
 * RESPONSIBILITIES:
 *   - Lists `user_profiles` documents where `deletedAt != null`.
 *   - Restore flow: require a non-empty justification, `updateDoc` via
 *     `@/lib/safeFirestore` clearing deletedAt/deletedBy and stamping
 *     restoredAt/restoredBy, then audit-log the action and toast.
 *   - Hard-delete attempts are rejected with a toast noting it requires
 *     a CLI operation with MFA.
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
 *   - Restore refuses empty justification.
 *   - All restores MUST go through `@/lib/safeFirestore`; do not bypass
 *     it with raw Firestore writes.
 *
 * AI AGENT NOTES:
 *   - RBAC guardrail: super_admin only; restore is an audited privileged
 *     action. Hard delete is intentionally unavailable in the UI.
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
  const [justification, setJustification] = useState('');
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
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

  const handleHardDelete = async (entity: DeletedEntity) => {
    // In actual implementation here we'd run a backend function to securely hard delete and bypass all soft checks
    toast({
      title: "Action Restricted",
      description: "Hard deletion must be requested via administrative CLIs with multi-factor auth for security purposes.",
      variant: "destructive",
    });
  };

  if (!isSuperAdmin) return null;

  return (
    <Card className="bg-elevated border-border-default text-fg-primary shadow-xl overflow-hidden">
      <CardHeader className="border-b border-border-subtle bg-elevated px-6 py-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-state-error/10 border border-state-error/20 flex items-center justify-center">
              <ShieldAlert className="w-5 h-5 text-state-error" />
            </div>
            <div>
              <CardTitle className="text-fg-primary text-base">Restoration & Retention</CardTitle>
              <p className="text-xs text-fg-secondary">Manage soft-deleted system entities</p>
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
            className="border border-border-default hover:bg-muted text-fg-secondary hover:text-fg-primary"
          />
        </div>
      </CardHeader>
      <CardContent className="p-6">
        <div className="mb-4">
          <Input 
            placeholder="Audit justification code or note (Required for Restore)" 
            value={justification}
            onChange={e => setJustification(e.target.value)}
            className="bg-canvas border-border-control text-fg-primary text-sm h-10 w-full"
          />
        </div>

        {deletedEntities.length === 0 ? (
          <div className="text-center py-10 bg-muted/50 rounded-xl border border-dashed border-border-default">
            <UserX className="w-8 h-8 text-fg-muted mx-auto mb-3" />
            <p className="text-sm font-medium text-fg-secondary">No deleted entities detected in retention window</p>
          </div>
        ) : (
          <div className="space-y-3">
            {deletedEntities.map(ent => (
              <div key={ent.id} className="flex flex-col sm:flex-row items-start sm:items-center justify-between p-4 rounded-xl bg-muted/60 border border-border-subtle">
                <div className="mb-3 sm:mb-0">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="text-sm font-semibold text-fg-primary">{ent.name}</span>
                    <span className="text-caption uppercase font-mono px-2 py-0.5 rounded-full bg-elevated border border-border-default text-fg-secondary">
                      {ent.type}
                    </span>
                  </div>
                  <div className="text-xs text-fg-muted font-mono">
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
                    onClick={() => handleHardDelete(ent)}
                    className="border-state-error/30 text-state-error hover:bg-state-error/10 hover:border-state-error/50 gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Purge
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
};
