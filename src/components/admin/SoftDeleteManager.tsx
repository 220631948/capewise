import React, { useState, useEffect } from 'react';
import { db, auth } from '@/lib/firebase';
import { collection, query, where, getDocs, doc, serverTimestamp } from 'firebase/firestore';
import { updateDoc } from '@/lib/safeFirestore';
import { useProfile } from '@/contexts/useProfile';
import { auditService } from '@/services/AuditService';
import { Loader2, RefreshCcw, ShieldAlert, Trash2, UserX } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';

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

  const fetchDeletedRecords = async () => {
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
  };

  useEffect(() => {
    fetchDeletedRecords();
  }, [isSuperAdmin]);

  const handleRestore = async (entity: DeletedEntity) => {
    if (!isSuperAdmin || !auth.currentUser) return;
    if (!justification.trim()) {
      alert("Please provide a restoration justification note.");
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
    } catch (err) {
      console.error('[SoftDeleteManager] Restore failed:', err);
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleHardDelete = async (entity: DeletedEntity) => {
    // In actual implementation here we'd run a backend function to securely hard delete and bypass all soft checks
    alert("Hard deletion must be requested via administrative CLIs with multi-factor auth for security purposes.");
  };

  if (!isSuperAdmin) return null;

  return (
    <Card className="bg-slate-900 border-slate-800 text-slate-200 shadow-xl overflow-hidden">
      <CardHeader className="border-b border-slate-800 bg-slate-950 px-6 py-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center">
              <ShieldAlert className="w-5 h-5 text-rose-400" />
            </div>
            <div>
              <CardTitle className="text-white text-base">Restoration & Retention</CardTitle>
              <p className="text-xs text-slate-400">Manage soft-deleted system entities</p>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={fetchDeletedRecords} disabled={loading} className="h-8 border-slate-700 hover:bg-slate-800">
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCcw className="w-4 h-4" />}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="p-6">
        <div className="mb-4">
          <Input 
            placeholder="Audit justification code or note (Required for Restore)" 
            value={justification}
            onChange={e => setJustification(e.target.value)}
            className="bg-slate-800/50 border-slate-700 text-sm h-10 w-full"
          />
        </div>

        {deletedEntities.length === 0 ? (
          <div className="text-center py-10 bg-slate-800/20 rounded-xl border border-dashed border-slate-700/50">
            <UserX className="w-8 h-8 text-slate-600 mx-auto mb-3" />
            <p className="text-sm font-medium text-slate-400">No deleted entities detected in retention window</p>
          </div>
        ) : (
          <div className="space-y-3">
            {deletedEntities.map(ent => (
              <div key={ent.id} className="flex flex-col sm:flex-row items-start sm:items-center justify-between p-4 rounded-xl bg-slate-800/30 border border-slate-700/50">
                <div className="mb-3 sm:mb-0">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="text-sm font-semibold text-slate-200">{ent.name}</span>
                    <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded-full bg-slate-700 text-slate-300">
                      {ent.type}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 font-mono">
                    Deleted: {new Date(ent.deletedAt).toLocaleString()} | ID: {ent.id}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button 
                    variant="outline" 
                    size="sm" 
                    disabled={actionLoadingId === ent.id}
                    onClick={() => handleRestore(ent)}
                    className="border-amber-500/30 text-amber-500 hover:bg-amber-500/10 hover:border-amber-500/50 gap-1.5"
                  >
                    {actionLoadingId === ent.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCcw className="w-3.5 h-3.5" />}
                    Restore
                  </Button>
                  <Button 
                    variant="outline" 
                    size="sm" 
                    onClick={() => handleHardDelete(ent)}
                    className="border-rose-500/30 text-rose-500 hover:bg-rose-500/10 hover:border-rose-500/50 gap-1.5"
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
