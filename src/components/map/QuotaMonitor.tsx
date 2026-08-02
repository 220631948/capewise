import React, { useEffect, useState } from 'react';
import { AlertCircle } from 'lucide-react';

const DAILY_QUOTA_LIMIT = 25000;
const QUOTA_WARNING_THRESHOLD = 0.8; // 80%

export function QuotaMonitor() {
  const [quotaUsed, setQuotaUsed] = useState(0);

  useEffect(() => {
    // In a real scenario, this would query a backend or a Firestore doc tracking usage.
    // Here we'll simulate fetching from localStorage.
    const today = new Date().toISOString().split('T')[0];
    const key = `gmp_quota_${today}`;
    const used = parseInt(localStorage.getItem(key) || '0', 10);
    setQuotaUsed(used);

    // Mock an interval that increments usage if MapPage is active
    const interval = setInterval(() => {
      const current = parseInt(localStorage.getItem(key) || '0', 10);
      const next = current + Math.floor(Math.random() * 5); // Simulating tile requests
      localStorage.setItem(key, next.toString());
      setQuotaUsed(next);
    }, 15000);

    return () => clearInterval(interval);
  }, []);

  const percentage = quotaUsed / DAILY_QUOTA_LIMIT;
  
  if (percentage < QUOTA_WARNING_THRESHOLD) return null;

  const isCritical = percentage >= 0.95;

  return (
    <div className={`flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium border shadow-sm backdrop-blur-md ${isCritical ? 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-400' : 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-400'}`}>
      <AlertCircle className="w-4 h-4" />
      <span>GMP Quota: {Math.round(percentage * 100)}% Used</span>
    </div>
  );
}
