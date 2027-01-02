/**
 * ============================================================
 * FILE: src/pages/app/TenantSettingsPage.tsx
 * PURPOSE:
 *   Tenant organization settings page with tabs for general org details,
 *   security policies, API keys, and customization. Loads tenant data via
 *   the tenancy library and surfaces in-app Maps diagnostics.
 *
 * RESPONSIBILITIES:
 *   - Load and edit tenant profile fields (name, domain, currency, language, timezone)
 *   - Manage security settings (MFA, password expiration, session timeout, audit log)
 *   - Maintain API key list state and customization options
 *   - Display MapsDiagnostics ingress events
 *
 * ARCHITECTURE ROLE:
 *   Route-level tenant admin page; reads/writes the tenant document and
 *   integrates the maps diagnostics utility.
 *
 * KEY ELEMENTS:
 *   - TenantSettingsPage component (named export)
 *   - handleSave tenant update flow
 *   - ApiKey interface and key management state
 *   - MapsDiagnostics event subscription
 *
 * DEPENDENCIES:
 *   - @/lib/tenancy (getTenant, updateTenant)
 *   - @/contexts/useProfile
 *   - @/utils/mapsDiagnostics (MapsDiagnostics, MapsDiagnosticEvent)
 *   - @/components/ui/Button
 *   - lucide-react icons
 *
 * DATA FLOW:
 *   Input:
 *     profile.tenantId; form field state; maps diagnostic events
 *   Output:
 *     updateTenant Firestore writes; settings UI
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Added autoComplete="organization" to the organization name input (#tenant-org-name) for WCAG 2.2 SC 1.3.5.
 *   - 2026-12-24: Hydrated all 11 tenant settings and logoUrl from Firestore,
 *     replaced mock logo upload with PNG/200KB validation + Firebase Storage
 *     upload on save, and wired authenticated GET/POST/DELETE /api/keys with a
 *     one-time plaintext copy dialog.
 *   - Listens for window 'maps-diagnostic-update' events
 *   - 2026-09-04 UI/UX: toggles use Switch primitive (focus ring, no gray-300);
 *     selects meet 44px with focus-ring token; logo hint minimum 11px.
 *   - 2026-09-04 UI/UX: brand-icon section heading uses span (not unassociated label).
 *   - 2026-12-11: Subscribed to maps diagnostics via subscribeMapsDiagnostics and guarded async tenant loadData state updates against unmount.
 *   - 2026-09-20 Privacy & Analytics tab: GA4 consent Switch seeded from
 *     ga4AnalyticsHelper.getAnalyticsConsent(); onCheckedChange persists via
 *     setAnalyticsConsent (granted/denied union); status badge + POPIA
 *     denied-by-default notice card; tab triggers no analytics calls itself.
 *   - 2026-12-21: Wired Upgrade Workspace button to the self-serve Billing & Plans tab (?tab=billing),
 *     removed fabricated 240MB/1GB GeoJSON Buffer meter, rendered optional tenant.tier only when present,
 *     and preserved personal-to-organization upgrade flow and Invite Team Members CTA.
 *   - 2026-12-26: Marked fixed bottom action bar with data-fixed-bottom-bar="true" so AppLayout's scroll container applies bottom scroll-padding clearance on non-billing tabs (WCAG 2.2 SC 2.4.11).
 *   - 2026-12-30: Read erf and source query parameters for BillingPlansTab upgrade context banner
 *     and infer default highlighted plan from known feature sources when ?plan= is absent.
 *   - 2026-12-26: Added brandingHydratedRef guard against Firestore/branding mount race, added Remove logo control persisting logoUrl: "", gated Custom Report Disclaimer on Enterprise + whiteLabeling, and differentiated Teal Lagoon swatch token (bg-layer-environment).
 *
 * AI AGENT NOTES:
 *   - validate org name before saving; error surfaced via errorMsg state
 * ============================================================
 */
import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useProfile } from '@/contexts/useProfile';
import { useAuth } from '@/contexts/AuthContext';
import { auth, storage } from '@/lib/firebase';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import {
  getTenant,
  updateTenant,
  DEFAULT_TENANT_SETTINGS,
  resolveTenantSettings,
  type Tenant,
} from '@/lib/tenancy';
import { resolveAccentColorHex } from '@/services/branding/pdfBrandingAdapter';
import { invalidateTenantBrandingCache } from '@/services/branding/clientBranding';
import { canManageBilling } from '@/lib/roles';
import { BillingPlansTab } from '@/components/settings/BillingPlansTab';
import { Input } from '@/components/ui/Input';
import {
  isBillingCycle,
  isCreditPackId,
  isPaidPlanTier,
  type PaidPlanTier,
} from '@/services/billing/planCatalog';
import type { BillingCycle, CreditPackId } from '@/services/billing/types';
import { resolveDefaultPlanForUpgradeSource } from '@/utils/returnPath';
import { HeadingSection, SectionHeading } from '@/components/ui/SectionHeading';
import { 
  Shield, 
  Building2, 
  BarChart3, 
  Save, 
  AlertTriangle, 
  Globe, 
  RefreshCw, 
  Trash2, 
  Key, 
  Eye, 
  EyeOff, 
  Copy,
  Palette, 
  Upload, 
  Check, 
  Lock, 
  Clock, 
  CreditCard,
  Users
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { IconButton } from '@/components/ui/IconButton';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/Tabs';
import { ErrorState } from '@/components/ui/ErrorState';
import { PageLoadingState } from '@/components/ui/PageLoadingState';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { Switch } from '@/components/ui/Switch';
import { MapsDiagnostics, subscribeMapsDiagnostics, MapsDiagnosticEvent } from '@/utils/mapsDiagnostics';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/useToast';
import { getAnalyticsConsent, isAnalyticsEnabled, setAnalyticsConsent } from '@/services/analytics/ga4AnalyticsHelper';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { usePausableDismiss } from '@/hooks/usePausableDismiss';
import { useAppScrollContainer } from '@/hooks/useAppScrollContainer';
import { useScrollPaddingOffset } from '@/hooks/useScrollPaddingOffset';
import { useListDeletionFocus } from '@/hooks/useListDeletionFocus';
import { formatWorkspaceLabel } from '@/utils/displayCopy';

interface TenantSettingsPageProps {
  loadTenant?: typeof getTenant;
  saveTenant?: typeof updateTenant;
  getIdToken?: () => Promise<string | null>;
  uploadLogo?: (tenantId: string, file: File) => Promise<string>;
}

interface ApiKey {
  id: string;
  name: string;
  keyPrefix?: string;
  last4?: string;
  createdAt: string;
  /** Plaintext token is returned once on creation and never persisted or returned on reload. */
  token?: string;
  isVisible?: boolean;
}

interface ProfileSyncWarningState {
  message: string;
  payload: {
    tenantName: string;
    workspaceType?: 'organization';
  };
}

const MAX_LOGO_SIZE_BYTES = 200 * 1024;

async function defaultUploadTenantLogo(tenantId: string, file: File): Promise<string> {
  const storageRef = ref(storage, `tenants/${tenantId}/branding/logo-${Date.now()}.png`);
  await uploadBytes(storageRef, file, { contentType: 'image/png' });
  return getDownloadURL(storageRef);
}

export const TenantSettingsPage: React.FC<TenantSettingsPageProps> = ({
  loadTenant = getTenant,
  saveTenant = updateTenant,
  getIdToken,
  uploadLogo = defaultUploadTenantLogo,
}) => {
  useRouteMeta({ title: 'Organization Settings — CapeWise GIS' });
  const { profile, updateProfile } = useProfile();
  const { user, hasPermission } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [upgrading, setUpgrading] = useState(false);

  const hasBillingAccess =
    canManageBilling(profile?.role) &&
    typeof hasPermission === 'function' &&
    hasPermission('manage_billing');

  const requestedTab = searchParams.get('tab');
  const upgradeContextErf = searchParams.get('erf')?.trim() || null;
  const upgradeContextSource = searchParams.get('source')?.trim() || null;
  const rawRequestedPlan = searchParams.get('plan')?.trim().toLowerCase() ?? '';
  const highlightedPlanId: PaidPlanTier | null = isPaidPlanTier(rawRequestedPlan)
    ? rawRequestedPlan
    : resolveDefaultPlanForUpgradeSource(upgradeContextSource);
  const rawRequestedPack = searchParams.get('pack')?.trim().toLowerCase() ?? '';
  const highlightedPackId: CreditPackId | null = isCreditPackId(rawRequestedPack)
    ? rawRequestedPack
    : null;
  const rawRequestedCycle = searchParams.get('cycle')?.trim().toLowerCase() ?? '';
  const initialBillingCycle: BillingCycle = isBillingCycle(rawRequestedCycle)
    ? rawRequestedCycle
    : 'monthly';
  const billingReturnParam = searchParams.get('billing');
  const billingReturnStatus: 'success' | 'cancelled' | 'card_updated' | null =
    billingReturnParam === 'success' ||
    billingReturnParam === 'cancelled' ||
    billingReturnParam === 'card_updated'
      ? billingReturnParam
      : null;
  // Tab states & active setting values
  const [activeTab, setActiveTab] = useState<string>(() => {
    if (requestedTab === 'billing') return 'billing';
    if (requestedTab && ['general', 'security', 'privacy', 'api', 'customization'].includes(requestedTab)) {
      return requestedTab;
    }
    return 'general';
  });

  const appScrollContainerRef = useAppScrollContainer();
  const bottomActionBarRef = useRef<HTMLDivElement | null>(null);
  useScrollPaddingOffset({
    targetRef: appScrollContainerRef,
    bottom: {
      refs: bottomActionBarRef,
    },
    enabled: activeTab !== 'billing',
    deps: [activeTab],
  });

  const selectTab = (tab: string) => {
    setActiveTab(tab);
    const nextParams = new URLSearchParams(searchParams);
    if (tab === 'general') {
      nextParams.delete('tab');
    } else {
      nextParams.set('tab', tab);
    }
    setSearchParams(nextParams, { replace: true });
  };
  const [orgName, setOrgName] = useState('');
  const [primaryDomain, setPrimaryDomain] = useState(DEFAULT_TENANT_SETTINGS.primaryDomain);
  const [currency, setCurrency] = useState(DEFAULT_TENANT_SETTINGS.currency);
  const [language, setLanguage] = useState(DEFAULT_TENANT_SETTINGS.language);
  const [timezone, setTimezone] = useState(DEFAULT_TENANT_SETTINGS.timezone);
  const [billingLegalName, setBillingLegalName] = useState(DEFAULT_TENANT_SETTINGS.billingLegalName);
  const [billingVatNumber, setBillingVatNumber] = useState(DEFAULT_TENANT_SETTINGS.billingVatNumber);
  const [billingAddress, setBillingAddress] = useState(DEFAULT_TENANT_SETTINGS.billingAddress);

  // Security Sub-states
  const [mfaEnabled, setMfaEnabled] = useState(DEFAULT_TENANT_SETTINGS.mfaEnabled);
  const [passwordExpiration, setPasswordExpiration] = useState(DEFAULT_TENANT_SETTINGS.passwordExpiration);
  const [sessionTimeout, setSessionTimeout] = useState(DEFAULT_TENANT_SETTINGS.sessionTimeout);
  const [auditLogEnabled, setAuditLogEnabled] = useState(DEFAULT_TENANT_SETTINGS.auditLogEnabled);

  // Privacy & Analytics sub-states (GA4 consent denied by default)
  const [analyticsConsent, setAnalyticsConsentState] = useState(getAnalyticsConsent());
  const analyticsStatus = !(import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env?.VITE_GA4_MEASUREMENT_ID
    ? { label: 'Not configured', tone: 'info' }
    : isAnalyticsEnabled()
      ? { label: 'Enabled', tone: 'success' }
      : { label: 'Disabled', tone: 'warning' };

  // API keys Sub-states
  const [apiKeys, setApiKeys] = useState<ApiKey[]>([]);
  const [apiKeysLoading, setApiKeysLoading] = useState(false);
  const [apiKeysError, setApiKeysError] = useState<string | null>(null);
  const [mcpUsage, setMcpUsage] = useState<{
    month: string;
    planId: string;
    planName: string;
    mcpToolTier: 'core' | 'all';
    used: number;
    limit: number;
    remaining: number;
  } | null>(null);
  const [newKeyName, setNewKeyName] = useState('');
  const [copiedKeyId, setCopiedKeyId] = useState<string | null>(null);
  const [revokingKey, setRevokingKey] = useState(false);
  const apiKeysFallbackRef = useRef<HTMLDivElement | null>(null);

  // Customization Sub-states
  const [themeAccent, setThemeAccent] = useState(DEFAULT_TENANT_SETTINGS.themeAccent);
  const [whiteLabeling, setWhiteLabeling] = useState(DEFAULT_TENANT_SETTINGS.whiteLabeling);
  const [defaultZoom, setDefaultZoom] = useState(DEFAULT_TENANT_SETTINGS.defaultZoom);
  const [persistedLogoUrl, setPersistedLogoUrl] = useState<string>('');
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [pendingLogoFile, setPendingLogoFile] = useState<File | null>(null);
  const [logoRemoved, setLogoRemoved] = useState(false);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [customDisclaimer, setCustomDisclaimer] = useState(DEFAULT_TENANT_SETTINGS.customDisclaimer);
  const [enterpriseEligible, setEnterpriseEligible] = useState<boolean | null>(null);
  const brandingHydratedRef = useRef(false);
  const logoFileInputRef = useRef<HTMLInputElement | null>(null);

  // Feedback alerts
  const [successNotice, setSuccessNotice] = useState<{
    id: number;
    message: string;
    durationMs: number;
  } | null>(null);
  const successNoticeIdRef = useRef(0);
  const showSuccessNotice = useCallback((message: string, durationMs = 5000) => {
    successNoticeIdRef.current += 1;
    setSuccessNotice({ id: successNoticeIdRef.current, message, durationMs });
  }, []);
  const clearSuccessNotice = useCallback(() => {
    setSuccessNotice(null);
  }, []);
  const successDismiss = usePausableDismiss({
    isOpen: Boolean(successNotice),
    durationMs: successNotice?.durationMs ?? 5000,
    onDismiss: clearSuccessNotice,
    resetKey: successNotice?.id ?? null,
  });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [profileSyncWarning, setProfileSyncWarning] = useState<ProfileSyncWarningState | null>(null);
  const [retryingProfileSync, setRetryingProfileSync] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [createdTokenDialog, setCreatedTokenDialog] = useState<{ name: string; token: string } | null>(null);
  const [copiedCreatedToken, setCopiedCreatedToken] = useState(false);
  const { toast } = useToast();
  const [keyToRevoke, setKeyToRevoke] = useState<ApiKey | null>(null);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const isMountedRef = useRef(true);

  // Maps Ingress Diagnostics state
  const [mapsEvents, setMapsEvents] = useState<MapsDiagnosticEvent[]>([]);

  const applyTenantSettingsToForm = useCallback(
    (t: Tenant | null, options?: { skipBranding?: boolean }) => {
      const resolved = resolveTenantSettings(t);
      setOrgName(resolved.name);
      setPrimaryDomain(resolved.primaryDomain);
      setCurrency(resolved.currency);
      setLanguage(resolved.language);
      setTimezone(resolved.timezone);
      setBillingLegalName(resolved.billingLegalName);
      setBillingVatNumber(resolved.billingVatNumber);
      setBillingAddress(resolved.billingAddress);
      setMfaEnabled(resolved.mfaEnabled);
      setPasswordExpiration(resolved.passwordExpiration);
      setSessionTimeout(resolved.sessionTimeout);
      setAuditLogEnabled(resolved.auditLogEnabled);
      setDefaultZoom(resolved.defaultZoom);
      if (!options?.skipBranding) {
        setThemeAccent(resolved.themeAccent);
        setWhiteLabeling(resolved.whiteLabeling);
        setPersistedLogoUrl(resolved.logoUrl);
        setLogoPreview(resolved.logoUrl || null);
        setCustomDisclaimer(resolved.customDisclaimer);
        if (t?.tier === 'enterprise') {
          setEnterpriseEligible(true);
        } else if (t?.tier) {
          setEnterpriseEligible(false);
        }
      }
    },
    []
  );

  const resolveIdToken = useCallback(async (): Promise<string | null> => {
    if (getIdToken) {
      return getIdToken();
    }
    const activeUser = user ?? auth.currentUser;
    if (!activeUser || typeof activeUser.getIdToken !== 'function') {
      return null;
    }
    return activeUser.getIdToken();
  }, [getIdToken, user]);

  const loadApiKeys = useCallback(async () => {
    if (!profile?.tenantId) return;
    let idToken: string | null = null;
    try {
      idToken = await resolveIdToken();
    } catch {
      idToken = null;
    }
    if (!idToken) return;

    if (isMountedRef.current) {
      setApiKeysLoading(true);
      setApiKeysError(null);
    }
    try {
      const res = await fetch('/api/keys', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      });
      const data = await res.json().catch(() => ({}));
      if (!isMountedRef.current) return;
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load API keys.');
      }
      const loadedKeys: ApiKey[] = Array.isArray(data.keys)
        ? data.keys.map((k: Record<string, unknown>) => ({
            id: String(k.id ?? ''),
            name: String(k.name ?? 'Unnamed key'),
            keyPrefix: typeof k.keyPrefix === 'string' ? k.keyPrefix : undefined,
            last4: typeof k.last4 === 'string' ? k.last4 : undefined,
            createdAt: typeof k.createdAt === 'string' ? k.createdAt : '',
            isVisible: false,
          }))
        : [];
      setApiKeys(loadedKeys);

      // Load monthly MCP quota snapshot non-fatally alongside API keys
      try {
        const usageRes = await fetch('/api/mcp/usage', {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${idToken}`,
          },
        });
        if (usageRes.ok) {
          const usagePayload = await usageRes.json().catch(() => ({}));
          const u = usagePayload?.usage;
          if (
            isMountedRef.current &&
            u &&
            typeof u.used === 'number' &&
            typeof u.limit === 'number' &&
            typeof u.planName === 'string'
          ) {
            setMcpUsage({
              month: typeof u.month === 'string' ? u.month : '',
              planId: typeof u.planId === 'string' ? u.planId : 'free',
              planName: u.planName,
              mcpToolTier: u.mcpToolTier === 'core' ? 'core' : 'all',
              used: u.used,
              limit: u.limit,
              remaining: typeof u.remaining === 'number' ? u.remaining : Math.max(0, u.limit - u.used),
            });
          }
        }
      } catch {
        // Non-fatal: keep API key management available if usage endpoint is unreachable.
      }
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      setApiKeysError(err instanceof Error && err.message ? err.message : 'Failed to load API keys.');
    } finally {
      if (isMountedRef.current) {
        setApiKeysLoading(false);
      }
    }
  }, [profile?.tenantId, resolveIdToken]);

  const loadTenantData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    if (profile?.tenantId) {
      try {
        const t = await loadTenant(profile.tenantId);
        if (!isMountedRef.current) return;
        setTenant(t);
        applyTenantSettingsToForm(t, { skipBranding: brandingHydratedRef.current });
      } catch (e: unknown) {
        console.error("Error loading tenant", e);
        if (!isMountedRef.current) return;
        const message =
          e instanceof Error && e.message
            ? e.message
            : 'Unable to load organization settings. Please retry.';
        setTenant(null);
        setLoadError(message);
      }
    }
    if (isMountedRef.current) {
      setLoading(false);
    }
  }, [profile?.tenantId, loadTenant, applyTenantSettingsToForm]);

  const loadTenantBranding = useCallback(async () => {
    if (!profile?.tenantId) return;
    let idToken: string | null = null;
    try {
      idToken = await resolveIdToken();
    } catch {
      idToken = null;
    }
    if (!idToken) return;

    try {
      const res = await fetch('/api/tenants/branding', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      });
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      if (!isMountedRef.current || !data?.branding) return;

      if (typeof data.enterpriseEligible === 'boolean') {
        setEnterpriseEligible(data.enterpriseEligible);
      }
      if (!data.isDefault) {
        brandingHydratedRef.current = true;
        setLogoRemoved(false);
        if (typeof data.branding.themeAccent === 'string' && data.branding.themeAccent) {
          setThemeAccent(data.branding.themeAccent);
        }
        if (typeof data.branding.whiteLabeling === 'boolean') {
          setWhiteLabeling(data.branding.whiteLabeling);
        }
        if (typeof data.branding.logoUrl === 'string') {
          setPersistedLogoUrl(data.branding.logoUrl);
          setLogoPreview(data.branding.logoUrl || null);
        }
        if (typeof data.branding.customDisclaimer === 'string') {
          setCustomDisclaimer(data.branding.customDisclaimer);
        }
      }
    } catch {
      // Non-fatal: fall back to tenant document branding fields
    }
  }, [profile?.tenantId, resolveIdToken]);

  useEffect(() => {
    isMountedRef.current = true;
    brandingHydratedRef.current = false;
    void loadTenantData();
    void loadApiKeys();
    void loadTenantBranding();

    // Load map diagnostics
    setMapsEvents(MapsDiagnostics.getEvents());
    const unsubscribeDiagnostics = subscribeMapsDiagnostics(() => {
      if (isMountedRef.current) {
        setMapsEvents(MapsDiagnostics.getEvents());
      }
    });
    return () => {
      isMountedRef.current = false;
      unsubscribeDiagnostics();
    };
  }, [loadTenantData, loadTenantBranding, loadApiKeys]);

  const isPersonalWorkspace =
    (tenant?.workspaceType || profile?.workspaceType) === 'personal';

  const scrollToTopSafely = () => {
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      try {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch {
        // Ignore non-browser scrollTo stubs in unit tests.
      }
    }
  };

  const handleSave = async () => {
    if (!profile?.tenantId || loadError) return;
    if (!orgName.trim()) {
      setErrorMsg('Organization Name is required.');
      scrollToTopSafely();
      return;
    }

    const normalizedVatNumber = billingVatNumber.replace(/\s+/g, '').trim();
    if (normalizedVatNumber && !/^\d{10}$/.test(normalizedVatNumber)) {
      setErrorMsg('South African VAT Registration Number must be exactly 10 digits.');
      scrollToTopSafely();
      return;
    }
    
    setSaving(true);
    clearSuccessNotice();
    setErrorMsg(null);
    setProfileSyncWarning(null);
    try {
      const trimmedName = orgName.trim();
      const trimmedDisclaimer = customDisclaimer.trim();
      const trimmedBillingLegalName = billingLegalName.trim();
      const trimmedBillingAddress = billingAddress.trim();
      let effectiveLogoUrl = persistedLogoUrl;

      if (pendingLogoFile) {
        if (pendingLogoFile.type !== 'image/png') {
          throw new Error('Invalid logo file type. Only PNG images (image/png) are supported.');
        }
        if (pendingLogoFile.size > MAX_LOGO_SIZE_BYTES) {
          throw new Error('Logo file exceeds the 200KB maximum size limit.');
        }
        effectiveLogoUrl = await uploadLogo(profile.tenantId, pendingLogoFile);
      }

      const effectiveWhiteLabeling =
        enterpriseEligible === false ? false : whiteLabeling;

      const settingsPatch: Partial<Tenant> = {
        name: trimmedName,
        primaryDomain,
        currency,
        language,
        timezone,
        mfaEnabled,
        passwordExpiration,
        sessionTimeout,
        auditLogEnabled,
        themeAccent,
        whiteLabeling: effectiveWhiteLabeling,
        defaultZoom,
        ...(effectiveLogoUrl || tenant?.logoUrl || logoRemoved ? { logoUrl: effectiveLogoUrl } : {}),
        ...(trimmedDisclaimer || tenant?.customDisclaimer ? { customDisclaimer: trimmedDisclaimer } : {}),
        ...(trimmedBillingLegalName || tenant?.billingLegalName
          ? { billingLegalName: trimmedBillingLegalName }
          : {}),
        ...(normalizedVatNumber || tenant?.billingVatNumber
          ? { billingVatNumber: normalizedVatNumber }
          : {}),
        ...(trimmedBillingAddress || tenant?.billingAddress
          ? { billingAddress: trimmedBillingAddress }
          : {}),
      };

      await saveTenant(profile.tenantId, settingsPatch);

      let idToken: string | null = null;
      try {
        idToken = await resolveIdToken();
      } catch {
        idToken = null;
      }

      if (idToken) {
        const brandingRes = await fetch('/api/tenants/branding', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            agencyName: trimmedName,
            themeAccent,
            primaryColorHex: resolveAccentColorHex(themeAccent),
            logoUrl: effectiveLogoUrl,
            whiteLabeling: effectiveWhiteLabeling,
            customDisclaimer: trimmedDisclaimer,
          }),
        });
        const brandingData = await brandingRes.json().catch(() => ({}));
        if (!brandingRes.ok) {
          throw new Error(brandingData.error || 'Failed to persist workspace branding.');
        }
      }

      setPersistedLogoUrl(effectiveLogoUrl);
      setLogoPreview(effectiveLogoUrl || null);
      setPendingLogoFile(null);
      setLogoRemoved(false);
      setLogoError(null);
      setBillingLegalName(trimmedBillingLegalName);
      setBillingVatNumber(normalizedVatNumber);
      setBillingAddress(trimmedBillingAddress);
      invalidateTenantBrandingCache();
      setTenant((prev) => (prev ? { ...prev, ...settingsPatch } : prev));
      showSuccessNotice('Workspace configurations saved successfully.', 5000);
      try {
        await updateProfile({ tenantName: trimmedName });
      } catch {
        setProfileSyncWarning({
          message:
            'Organization settings were saved, but your header profile could not be synced. Retry syncing your profile to update the header display.',
          payload: { tenantName: trimmedName },
        });
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unexpected error';
      setErrorMsg('Failed to update configurations: ' + message);
    } finally {
      setSaving(false);
      scrollToTopSafely();
    }
  };

  const handleUpgradeToOrganization = async () => {
    if (!profile?.tenantId || loadError) return;
    const trimmedName = orgName.trim();
    if (!trimmedName) {
      setErrorMsg('Enter an organization name before upgrading your workspace.');
      document.getElementById('tenant-org-name')?.focus();
      return;
    }

    setUpgrading(true);
    clearSuccessNotice();
    setErrorMsg(null);
    setProfileSyncWarning(null);
    try {
      const nextMaxUsers = Math.max(tenant?.maxUsers || 1, 50);
      const upgradePatch: Partial<Tenant> = {
        name: trimmedName,
        workspaceType: 'organization',
        maxUsers: nextMaxUsers,
      };
      await saveTenant(profile.tenantId, upgradePatch);
      setTenant((prev) => ({
        ...(prev || {
          id: profile.tenantId!,
          name: trimmedName,
          ownerId: profile.uid,
          createdAt: null,
          maxUsers: nextMaxUsers,
          currentUsers: 1,
          status: 'active',
        }),
        ...upgradePatch,
      }));
      showSuccessNotice(`Workspace upgraded to organization "${trimmedName}". You can now invite team members.`, Infinity);
      try {
        await updateProfile({
          tenantName: trimmedName,
          workspaceType: 'organization',
        });
      } catch {
        setProfileSyncWarning({
          message:
            'Workspace was upgraded to an organization, but your header profile could not be synced. Retry syncing your profile to update the header display.',
          payload: {
            tenantName: trimmedName,
            workspaceType: 'organization',
          },
        });
      }
      scrollToTopSafely();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unexpected error';
      setErrorMsg('Failed to upgrade workspace: ' + message);
    } finally {
      if (isMountedRef.current) {
        setUpgrading(false);
      }
    }
  };

  const handleRetryProfileSync = async () => {
    if (!profileSyncWarning) return;
    setRetryingProfileSync(true);
    setErrorMsg(null);
    try {
      await updateProfile(profileSyncWarning.payload);
      if (!isMountedRef.current) return;
      setProfileSyncWarning(null);
      showSuccessNotice('Header profile synced successfully.', 5000);
    } catch {
      if (!isMountedRef.current) return;
      setProfileSyncWarning((prev) =>
        prev
          ? {
              ...prev,
              message: 'Header profile sync failed again. Please retry in a moment.',
            }
          : prev
      );
    } finally {
      if (isMountedRef.current) {
        setRetryingProfileSync(false);
      }
    }
  };

  const handleCreateApiKey = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmedKeyName = newKeyName.trim();
    if (!trimmedKeyName || loadError) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const idToken = await resolveIdToken();
      if (!idToken) {
        throw new Error('Authentication required to create API keys.');
      }
      const res = await fetch('/api/keys', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ name: trimmedKeyName }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Failed to create API key.');
      }
      const newKey: ApiKey = {
        id: data.key.id,
        name: data.key.name || trimmedKeyName,
        token: data.key.token,
        keyPrefix: data.key.keyPrefix,
        last4: data.key.last4,
        createdAt: data.key.createdAt || new Date().toISOString(),
        isVisible: true,
      };
      setApiKeys((prev) => [newKey, ...prev]);
      setNewKeyName('');
      showSuccessNotice(`Created API token: "${newKey.name}". Copy it now — it will not be shown again.`, Infinity);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error && err.message ? err.message : 'Failed to create API key.');
    } finally {
      if (isMountedRef.current) {
        setSaving(false);
      }
    }
  };

  const handleCopyApiKey = async (key: ApiKey) => {
    if (!key.token) return;
    try {
      await navigator.clipboard?.writeText(key.token);
      setCopiedKeyId(key.id);
      setTimeout(() => {
        if (isMountedRef.current) setCopiedKeyId((prev) => (prev === key.id ? null : prev));
      }, 2500);
    } catch {
      setErrorMsg('Unable to copy token to clipboard. Select and copy it manually.');
    }
  };

  const handleCopyCreatedToken = async () => {
    if (!createdTokenDialog?.token) return;
    try {
      await navigator.clipboard?.writeText(createdTokenDialog.token);
      setCopiedCreatedToken(true);
      setTimeout(() => {
        if (isMountedRef.current) setCopiedCreatedToken(false);
      }, 2500);
    } catch {
      setErrorMsg('Unable to copy token to clipboard. Select and copy it manually.');
    }
  };

  const handleRevokeApiKey = (key: ApiKey) => {
    setKeyToRevoke(key);
  };

  const apiKeyIds = useMemo(() => apiKeys.map((k) => k.id), [apiKeys]);
  const {
    registerItemRef: registerApiKeyRef,
    prepareDeleteFocus: prepareApiKeyDeleteFocus,
    onDialogCloseAutoFocus: handleApiKeyDialogCloseAutoFocus,
  } = useListDeletionFocus<HTMLButtonElement>({
    itemKeys: apiKeyIds,
    fallbackRef: apiKeysFallbackRef,
  });

  const handleRevokeApiKeyConfirm = async () => {
    if (!keyToRevoke || revokingKey) return;
    const target = keyToRevoke;
    setRevokingKey(true);
    setErrorMsg(null);
    try {
      const idToken = await resolveIdToken();
      if (!idToken) {
        throw new Error('Authentication required to revoke API keys.');
      }
      const res = await fetch(`/api/keys/${encodeURIComponent(target.id)}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Failed to revoke API key.');
      }
      prepareApiKeyDeleteFocus(target.id);
      setApiKeys((prev) => prev.filter((k) => k.id !== target.id));
      toast({
        title: "API Token Revoked",
        description: `Permanently revoked API token: "${target.name}"`,
        variant: "success",
      });
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error && err.message ? err.message : 'Failed to revoke API key.');
    } finally {
      setRevokingKey(false);
      setKeyToRevoke(null);
    }
  };

  const toggleKeyVisibility = (id: string) => {
    setApiKeys((prev) => prev.map((k) => (k.id === id ? { ...k, isVisible: !k.isVisible } : k)));
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLogoError(null);
    setErrorMsg(null);

    if (file.type !== 'image/png') {
      const msg = 'Invalid logo file type. Only PNG images (image/png) are supported.';
      setLogoError(msg);
      setErrorMsg(msg);
      e.target.value = '';
      return;
    }

    if (file.size > MAX_LOGO_SIZE_BYTES) {
      const msg = 'Logo file exceeds the 200KB maximum size limit.';
      setLogoError(msg);
      setErrorMsg(msg);
      e.target.value = '';
      return;
    }

    setPendingLogoFile(file);
    setLogoRemoved(false);
    const reader = new FileReader();
    reader.onloadend = () => {
      if (isMountedRef.current && typeof reader.result === 'string') {
        setLogoPreview(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveLogo = () => {
    setPendingLogoFile(null);
    setLogoPreview(null);
    setPersistedLogoUrl('');
    setLogoRemoved(true);
    setLogoError(null);
    if (logoFileInputRef.current) {
      logoFileInputRef.current.value = '';
    }
  };

  const resetChanges = () => {
    setShowResetConfirm(true);
  };

  const handleResetConfirm = () => {
    applyTenantSettingsToForm(tenant);
    setPendingLogoFile(null);
    setLogoRemoved(false);
    setLogoError(null);
    setErrorMsg(null);
    toast({
      title: "Changes Discarded",
      description: "Form reset to saved status.",
      variant: "info",
    });
    setShowResetConfirm(false);
  };

  if (loading) {
    return (
      <PageLoadingState
        heading="Loading organization settings"
        message="Retrieving secure organization context..."
        className="p-8 max-w-4xl mx-auto py-20 font-sans"
        contentClassName="space-y-4"
        messageClassName="text-sm text-fg-secondary mt-0"
      />
    );
  }

  return (
    <div className="p-8 max-w-6xl mx-auto space-y-8 font-sans pb-32 relative">
      
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border-default pb-6">
        <div>
          <h1 className="text-3xl font-extrabold text-fg-primary tracking-tight font-display">
            Organization Control Center
          </h1>
          <p className="text-sm text-fg-secondary mt-1">
            Review spatial boundaries, administrative access policies, API profiles, and tenant alignments.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start md:self-center">
          <div className="px-3 py-1.5 bg-surface-100 text-surface-700 rounded-xl text-xs font-semibold border border-border-default">
            {isPersonalWorkspace ? 'Personal Workspace' : 'Organization Workspace'}
          </div>
          <div className="px-3.5 py-1.5 bg-primary-tint text-fg-primary-tint rounded-xl text-xs font-semibold border border-primary-tint">
            Workspace: {formatWorkspaceLabel({ tenantName: tenant?.name || profile?.tenantName, tenantId: tenant?.id || profile?.tenantId, fallback: 'Unassigned workspace' })}
          </div>
        </div>
      </div>

      {/* Visual Feedback Alerts */}
      {loadError && (
        <ErrorState
          headingLevel={2}
          title="Failed to load organization settings"
          error={loadError}
          onRetry={() => { void loadTenantData(); }}
        />
      )}

      {successNotice && (
        <InlineAlert
          variant="success"
          onDismiss={successDismiss.dismiss}
          dismissLabel="Dismiss confirmation notice"
          keepOpen={successDismiss.keepOpen}
          onToggleKeepOpen={
            Number.isFinite(successNotice.durationMs)
              ? successDismiss.toggleKeepOpen
              : undefined
          }
          className="p-4 rounded-xl items-center gap-3 text-sm motion-enter-fade shadow-xs"
          {...successDismiss.containerProps}
        >
          <span className="font-medium">{successNotice.message}</span>
        </InlineAlert>
      )}

      {profileSyncWarning && (
        <div
          role="alert"
          aria-live="assertive"
          data-testid="profile-sync-warning"
          className="bg-state-warning-bg border border-state-warning-border text-state-warning p-4 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm motion-enter-fade shadow-xs"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle aria-hidden="true" className="w-5 h-5 text-state-warning shrink-0 mt-0.5" />
            <span className="font-medium">{profileSyncWarning.message}</span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => { void handleRetryProfileSync(); }}
            disabled={retryingProfileSync}
            data-testid="retry-profile-sync-btn"
            className="shrink-0 min-h-[36px] text-xs font-semibold border-state-warning-border text-state-warning hover:bg-state-warning/10"
          >
            {retryingProfileSync ? 'Retrying...' : 'Retry Profile Sync'}
          </Button>
        </div>
      )}

      {errorMsg && (
        <div role="alert" aria-live="assertive" className="bg-state-error-bg border border-state-error-border text-state-error p-4 rounded-xl flex items-center gap-3 text-sm motion-enter-fade shadow-xs">
          <AlertTriangle aria-hidden="true" className="w-5 h-5 text-state-error shrink-0" />
          <span className="font-medium">{errorMsg}</span>
        </div>
      )}

      {/* Main Structural Settings Layout */}
      <Tabs
        orientation="vertical"
        value={activeTab}
        onValueChange={selectTab}
        className="grid grid-cols-1 lg:grid-cols-4 gap-8"
      >
        
        {/* Navigation Sidebar/Tabs Trigger */}
        <div className="lg:col-span-1 space-y-4">
          <HeadingSection>
            <div className="bg-surface-50 rounded-2xl border border-border-default p-4 shadow-sm">
              <SectionHeading className="text-[10px] font-bold text-fg-secondary uppercase tracking-widest px-3 mb-3">Settings Navigation</SectionHeading>
            <TabsList
              aria-label="Tenant settings sections"
              className="flex flex-col items-stretch gap-1 bg-transparent border-0 p-0 h-auto w-full"
            >
              <TabsTrigger
                value="general"
                className="w-full justify-start text-left px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2.5 text-fg-secondary hover:bg-muted data-[state=active]:bg-primary-tint data-[state=active]:text-fg-primary-tint data-[state=active]:shadow-xs"
              >
                <Building2 aria-hidden="true" className="w-4 h-4" />
                General Identity
              </TabsTrigger>
              <TabsTrigger
                value="security"
                className="w-full justify-start text-left px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2.5 text-fg-secondary hover:bg-muted data-[state=active]:bg-primary-tint data-[state=active]:text-fg-primary-tint data-[state=active]:shadow-xs"
              >
                <Shield aria-hidden="true" className="w-4 h-4" />
                Security Policies
              </TabsTrigger>
              <TabsTrigger
                value="privacy"
                className="w-full justify-start text-left px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2.5 text-fg-secondary hover:bg-muted data-[state=active]:bg-primary-tint data-[state=active]:text-fg-primary-tint data-[state=active]:shadow-xs"
              >
                <BarChart3 aria-hidden="true" className="w-4 h-4" />
                Privacy & Analytics
              </TabsTrigger>
              <TabsTrigger
                value="api"
                className="w-full justify-start text-left px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2.5 text-fg-secondary hover:bg-muted data-[state=active]:bg-primary-tint data-[state=active]:text-fg-primary-tint data-[state=active]:shadow-xs"
              >
                <Key aria-hidden="true" className="w-4 h-4" />
                API & Developer
              </TabsTrigger>
              <TabsTrigger
                value="customization"
                className="w-full justify-start text-left px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2.5 text-fg-secondary hover:bg-muted data-[state=active]:bg-primary-tint data-[state=active]:text-fg-primary-tint data-[state=active]:shadow-xs"
              >
                <Palette aria-hidden="true" className="w-4 h-4" />
                Visual Theme
              </TabsTrigger>
              <TabsTrigger
                value="billing"
                data-testid="settings-tab-billing"
                className="w-full justify-start text-left px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2.5 text-fg-secondary hover:bg-muted data-[state=active]:bg-primary-tint data-[state=active]:text-fg-primary-tint data-[state=active]:shadow-xs"
              >
                <CreditCard aria-hidden="true" className="w-4 h-4" />
                Billing &amp; Plans
              </TabsTrigger>
            </TabsList>
          </div>
          </HeadingSection>

          {/* Quick Metrics Widget - persistent underneath tab navigation */}
          {tenant && (
            <div className="bg-elevated text-fg-primary rounded-2xl shadow-sm p-5 border border-border-default space-y-4">
              <div className="flex items-center gap-2 text-primary-600 dark:text-primary-400">
                <CreditCard className="w-4 h-4" />
                <span className="text-[10px] font-bold uppercase tracking-wider">Workspace Seats</span>
              </div>
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <div className="flex justify-between text-[10px] font-mono text-fg-secondary">
                    <span>Active Seats</span>
                    <span>{tenant.currentUsers || 1} / {tenant.maxUsers || 50}</span>
                  </div>
                  <div className="h-1.5 w-full bg-muted rounded-full overflow-hidden">
                    <div 
                      className="h-full bg-state-success transition-all duration-500" 
                      style={{ width: `${((tenant.currentUsers || 1) / (tenant.maxUsers || 50)) * 100}%` }} 
                    />
                  </div>
                </div>
                {tenant.tier && (
                  <div className="flex justify-between text-[10px] font-mono opacity-80">
                    <span>Workspace Tier</span>
                    <span className="uppercase">{tenant.tier}</span>
                  </div>
                )}
              </div>
              {hasBillingAccess ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => selectTab('billing')}
                  data-testid="upgrade-workspace-btn"
                  className="w-full min-h-[44px] text-xs font-semibold bg-surface-50/10 hover:bg-surface-50/15 border border-surface-50/10 text-surface-50 shadow-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Upgrade Workspace
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    setActiveTab('general');
                    setTimeout(() => document.getElementById('tenant-org-name')?.focus(), 0);
                  }}
                  className="w-full min-h-[44px] text-xs font-semibold bg-surface-50/10 hover:bg-surface-50/15 border border-surface-50/10 text-surface-50 shadow-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  {isPersonalWorkspace ? 'Upgrade to Organization' : 'Manage Workspace'}
                </Button>
              )}
            </div>
          )}
        </div>

        {/* Configurations Active Form Panel */}
        <div className="lg:col-span-3">
          <div className="bg-elevated rounded-3xl border border-border-default shadow-sm p-6 md:p-8 min-h-[450px]">
            
            {/* General Settings Tab content */}
            <TabsContent value="general" className="mt-0 space-y-6">
              <HeadingSection>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <SectionHeading className="text-lg font-bold text-fg-primary flex items-center gap-2">
                      <Building2 className="w-5 h-5 text-primary-600" />
                      Workspace Identity & Localization
                    </SectionHeading>
                    <p className="text-xs text-fg-secondary mt-1">
                      Rename your workspace, upgrade to a team organization, and configure municipal defaults.
                    </p>
                  </div>
                  <Button
                    asChild
                    variant="outline"
                    className="min-h-[44px] shrink-0 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <Link to="/app/team/invite" className="inline-flex items-center gap-2">
                      <Users aria-hidden="true" className="w-4 h-4" />
                      Invite Team Members
                    </Link>
                  </Button>
                </div>

                {isPersonalWorkspace && (
                  <HeadingSection>
                    <div className="rounded-2xl border border-primary-tint bg-primary-tint p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <SectionHeading className="text-sm font-bold text-fg-primary">
                          Upgrade Personal Workspace to Organization
                        </SectionHeading>
                      <p className="text-xs text-fg-secondary">
                        Set your company or firm name below and convert this personal workspace into a team tenant with role-based member invites.
                      </p>
                    </div>
                    <Button
                      type="button"
                      onClick={handleUpgradeToOrganization}
                      disabled={upgrading || !orgName.trim() || Boolean(loadError)}
                      className="min-h-[44px] shrink-0 bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary text-xs font-bold px-4 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      {upgrading ? 'Upgrading...' : 'Upgrade to Organization'}
                    </Button>
                  </div>
                  </HeadingSection>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-3">
                  <div className="space-y-1.5">
                    <label htmlFor="tenant-org-name" className="block text-xs font-bold uppercase tracking-wider text-fg-secondary">
                      Organization Name
                    </label>
                    <Input
                      id="tenant-org-name"
                      name="tenantOrgName"
                      type="text"
                      purpose="organization"
                      value={orgName}
                      onChange={(e) => setOrgName(e.target.value)}
                      placeholder="e.g. Cape Town Property Analysts"
                      aria-label="Organization Name"
                      className={`w-full px-3.5 py-2.5 bg-elevated border border-border-control rounded-xl text-sm focus:border-primary-500 focus:ring-1 focus:ring-primary-500 transition-colors ${
                        !orgName.trim() ? 'border-state-error bg-state-error/10' : ''
                      }`}
                    />
                    {!orgName.trim() && (
                       <span className="text-[10px] text-state-error font-semibold block">Organization Name is mandatory.</span>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="tenant-primary-domain" className="block text-xs font-bold uppercase tracking-wider text-fg-secondary">
                      Primary Sub-domain
                    </label>
                    <input 
                      id="tenant-primary-domain"
                      name="tenantPrimaryDomain"
                      type="text" 
                      value={primaryDomain}
                      onChange={(e) => setPrimaryDomain(e.target.value)}
                      placeholder="e.g. cityanalysts.com"
                      aria-label="Primary Sub-domain"
                      className="w-full px-3.5 py-2.5 bg-elevated border border-border-control rounded-xl text-sm focus:border-primary-500 focus:ring-1 focus:ring-primary-500 outline-none transition-colors"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-5 border-t border-border-subtle pt-5">
                  <div className="space-y-1.5">
                    <label htmlFor="tenant-primary-currency" className="block text-xs font-bold uppercase tracking-wider text-fg-secondary">
                      Primary Currency
                    </label>
                    <select
                      id="tenant-primary-currency"
                      name="tenantPrimaryCurrency"
                      value={currency}
                      onChange={(e) => setCurrency(e.target.value)}
                      aria-label="Primary Currency"
                      className="w-full px-3.5 py-2.5 bg-elevated border border-border-control rounded-xl text-sm outline-none focus:ring-1 focus:ring-primary-500 transition-all font-semibold"
                    >
                      <option value="ZAR">South African Rand (ZAR - R)</option>
                      <option value="USD">United States Dollar (USD - $)</option>
                      <option value="GBP">British Pound (GBP - £)</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="tenant-platform-language" className="block text-xs font-bold uppercase tracking-wider text-fg-secondary">
                      Platform Language
                    </label>
                    <select
                      id="tenant-platform-language"
                      name="tenantPlatformLanguage"
                      value={language}
                      onChange={(e) => setLanguage(e.target.value)}
                      aria-label="Platform Language"
                      className="w-full px-3.5 py-2.5 bg-elevated border border-border-control rounded-xl text-sm outline-none focus:ring-1 focus:ring-primary-500 transition-all"
                    >
                      <option value="English">English (EN-ZA)</option>
                      <option value="Afrikaans">Afrikaans (AFR)</option>
                      <option value="Xhosa">isiXhosa (XHO)</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="tenant-timezone" className="block text-xs font-bold uppercase tracking-wider text-fg-secondary">
                      Administrative Time Zone
                    </label>
                    <select
                      id="tenant-timezone"
                      name="tenantTimezone"
                      value={timezone}
                      onChange={(e) => setTimezone(e.target.value)}
                      aria-label="Administrative Time Zone"
                      className="w-full px-3.5 py-2.5 bg-elevated border border-border-control rounded-xl text-sm outline-none focus:ring-1 focus:ring-primary-500 transition-all"
                    >
                      <option value="UTC+2 (SAST)">SAST (UTC+02:00) Cape Town</option>
                      <option value="UTC+0 (GMT)">GMT (UTC+00:00) London</option>
                      <option value="UTC-5 (EST)">EST (UTC-05:00) New York</option>
                    </select>
                  </div>
                </div>

                <div className="border-t border-border-subtle pt-5 space-y-4" data-testid="billing-profile-section">
                  <div>
                    <SectionHeading className="text-sm font-bold text-fg-primary flex items-center gap-2">
                      <CreditCard aria-hidden="true" className="w-4 h-4 text-primary-600" />
                      Billing Profile (Tax Invoices)
                    </SectionHeading>
                    <p className="text-xs text-fg-secondary mt-1">
                      Registered legal details printed on your downloadable South African PDF tax invoices for input VAT claims.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    <div className="space-y-1.5">
                      <label htmlFor="tenant-billing-legal-name" className="block text-xs font-bold uppercase tracking-wider text-fg-secondary">
                        Legal Entity Name
                      </label>
                      <input
                        id="tenant-billing-legal-name"
                        name="tenantBillingLegalName"
                        type="text"
                        value={billingLegalName}
                        onChange={(e) => setBillingLegalName(e.target.value)}
                        placeholder="e.g. Table Bay Property Advisory (Pty) Ltd"
                        aria-label="Legal Entity Name"
                        className="w-full px-3.5 py-2.5 bg-elevated border border-border-control rounded-xl text-sm focus:border-primary-500 focus:ring-1 focus:ring-primary-500 outline-none transition-colors"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="tenant-billing-vat-number" className="block text-xs font-bold uppercase tracking-wider text-fg-secondary">
                        VAT Registration Number (10 digits)
                      </label>
                      <input
                        id="tenant-billing-vat-number"
                        name="tenantBillingVatNumber"
                        type="text"
                        inputMode="numeric"
                        maxLength={14}
                        value={billingVatNumber}
                        onChange={(e) => setBillingVatNumber(e.target.value)}
                        placeholder="e.g. 4123456789"
                        aria-label="VAT Registration Number"
                        className="w-full px-3.5 py-2.5 bg-elevated border border-border-control rounded-xl text-sm font-mono focus:border-primary-500 focus:ring-1 focus:ring-primary-500 outline-none transition-colors"
                      />
                      <span className="text-[11px] text-fg-secondary block">
                        Optional. Enter your 10-digit South African VAT number to include it on subscription tax invoices.
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="tenant-billing-address" className="block text-xs font-bold uppercase tracking-wider text-fg-secondary">
                      Billing Physical / Postal Address
                    </label>
                    <textarea
                      id="tenant-billing-address"
                      name="tenantBillingAddress"
                      rows={3}
                      value={billingAddress}
                      onChange={(e) => setBillingAddress(e.target.value)}
                      placeholder="e.g. 14 Long Street, Cape Town City Centre, 8001, South Africa"
                      aria-label="Billing Address"
                      className="w-full px-3.5 py-2.5 bg-elevated border border-border-control rounded-xl text-sm focus:border-primary-500 focus:ring-1 focus:ring-primary-500 outline-none transition-colors resize-y"
                    />
                  </div>
                </div>

                <div className="border-t border-border-subtle pt-5 space-y-2">
                  <label htmlFor="tenant-geo-region" className="block text-xs font-bold uppercase tracking-wider text-fg-secondary">
                    Geographic Region
                  </label>
                  <input 
                    id="tenant-geo-region"
                    name="tenantGeoRegion"
                    type="text" 
                    readOnly 
                    value="City of Cape Town & Western Cape (Municipal Standard)"
                    aria-label="Geographic Region"
                    className="w-full px-3.5 py-2.5 bg-muted border border-border-control rounded-xl text-xs text-fg-secondary cursor-not-allowed"
                  />
                  <span className="text-[11px] text-fg-secondary block leading-relaxed">
                    This workspace is anchored to City of Cape Town municipal property records and standard geographic coordinates.
                  </span>
                  <details className="rounded-xl border border-border-default bg-muted/70 px-3.5 py-2.5 text-xs text-fg-secondary">
                    <summary className="cursor-pointer font-semibold text-fg-primary select-none">
                      Technical workspace details
                    </summary>
                    <dl className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono text-[11px]">
                      <div>
                        <dt className="text-fg-secondary">Workspace ID</dt>
                        <dd className="text-fg-primary break-all">{tenant?.id || profile?.tenantId || 'unassigned'}</dd>
                      </div>
                      <div>
                        <dt className="text-fg-secondary">Coordinate Reference System</dt>
                        <dd className="text-fg-primary">EPSG:4326 (WGS84)</dd>
                      </div>
                    </dl>
                  </details>
                </div>
              </HeadingSection>
            </TabsContent>

            {/* Security Policies Tab content */}
            <TabsContent value="security" className="mt-0 space-y-6">
              <HeadingSection>
                <div>
                  <SectionHeading className="text-lg font-bold text-fg-primary flex items-center gap-2">
                    <Shield className="w-5 h-5 text-primary-600" />
                    Organization Security Mandates
                  </SectionHeading>
                  <p className="text-xs text-fg-secondary mt-1">
                    Enforce multi-factor authentication, access token life cycles, session timeouts, and spatial boundaries.
                  </p>
                </div>

                <div className="space-y-4 pt-3">
                  
                  {/* Dynamic security cards */}
                  <HeadingSection>
                    <div className="flex items-start gap-4 p-4 bg-state-success-bg border border-state-success-border rounded-xl shadow-xs">
                      <div className="p-1.5 bg-state-success/10 border border-state-success/20 rounded-lg">
                        <Lock className="w-4 h-4 text-state-success" />
                      </div>
                      <div>
                        <SectionHeading className="text-xs font-bold text-state-success">Workspace Data Isolation</SectionHeading>
                        <p className="text-[11px] text-state-success leading-relaxed mt-0.5">
                          Organization boundaries are enforced at the server level so members can only view and manage records belonging to their workspace.
                        </p>
                      </div>
                    </div>
                  </HeadingSection>

                  <div className="border border-border-default rounded-2xl divide-y divide-border-subtle overflow-hidden bg-elevated/45">
                    
                    {/* MFA Row */}
                    <div className="flex items-center justify-between p-4 bg-elevated">
                      <div>
                        <span className="text-xs font-bold text-fg-primary block">Enforce Multi-Factor Authentication (MFA)</span>
                        <span className="text-[11px] text-fg-secondary leading-relaxed block mt-0.5">
                          Require team analysts to coordinate login with external authenticator apps.
                        </span>
                      </div>
                      <Switch
                        id="security-mfa-toggle"
                        checked={mfaEnabled}
                        onCheckedChange={setMfaEnabled}
                        aria-label="Enforce Multi-Factor Authentication (MFA)"
                      />
                    </div>

                    {/* Audit Logs Row */}
                    <div className="flex items-center justify-between p-4 bg-elevated">
                      <div>
                        <span className="text-xs font-bold text-fg-primary block">Impersonation & Access Logs</span>
                        <span className="text-[11px] text-fg-secondary leading-relaxed block mt-0.5">
                          Publish continuous user behavior metrics to the central system registry.
                        </span>
                      </div>
                      <Switch
                        id="security-audit-log-toggle"
                        checked={auditLogEnabled}
                        onCheckedChange={setAuditLogEnabled}
                        aria-label="Impersonation & Access Logs"
                      />
                    </div>

                    {/* Password Expiration Options */}
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 p-4 bg-elevated">
                      <div>
                        <span className="text-xs font-bold text-fg-primary block">Password Expiration Policy</span>
                        <span className="text-[11px] text-fg-secondary leading-relaxed block mt-0.5">
                          Periodically force user credential invalidation in local accounts.
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Clock className="w-4 h-4 text-fg-secondary" />
                        <select
                          id="security-password-expiration"
                          name="securityPasswordExpiration"
                          value={passwordExpiration}
                          onChange={(e) => setPasswordExpiration(e.target.value)}
                          aria-label="Password Expiration Policy"
                          className="px-3 py-1.5 min-h-[44px] bg-elevated border border-border-control rounded-lg text-xs outline-none focus-visible:ring-2 focus-visible:ring-focus-ring font-semibold"
                        >
                          <option value="30">Every 30 days</option>
                          <option value="90">Every 90 days</option>
                          <option value="180">Every 180 days</option>
                          <option value="never">Never expire</option>
                        </select>
                      </div>
                    </div>

                    {/* Session Timeout Settings */}
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 p-4 bg-elevated">
                      <div>
                        <span className="text-xs font-bold text-fg-primary block">Inactivity Browser Timeout</span>
                        <span className="text-[11px] text-fg-secondary leading-relaxed block mt-0.5">
                          Disconnect idling frames to secure physical workspaces and prevent credential theft.
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Clock className="w-4 h-4 text-fg-secondary" />
                        <select
                          id="security-session-timeout"
                          name="securitySessionTimeout"
                          value={sessionTimeout}
                          onChange={(e) => setSessionTimeout(e.target.value)}
                          aria-label="Inactivity Browser Timeout"
                          className="px-3 py-1.5 min-h-[44px] bg-elevated border border-border-control rounded-lg text-xs outline-none focus-visible:ring-2 focus-visible:ring-focus-ring font-semibold"
                        >
                          <option value="15">15 minutes</option>
                          <option value="30">30 minutes</option>
                          <option value="60">1 hour</option>
                          <option value="120">2 hours</option>
                        </select>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Live Diagnostics Log Panel */}
                <HeadingSection>
                  <div className="border-t border-border-subtle pt-5 space-y-4">
                    <div className="flex justify-between items-center">
                      <div>
                        <SectionHeading className="text-xs font-bold text-fg-primary flex items-center gap-2">
                          <Globe className="w-4 h-4 text-primary-500" />
                          Maps Ingress Live Engine Diagnostic logs
                        </SectionHeading>
                      <p className="text-[10px] text-fg-secondary">Live monitoring of municipal geocoding layer activities.</p>
                    </div>
                    <div className="flex gap-2 shrink-0">
                      <IconButton
                        type="button"
                        size="compact"
                        icon={RefreshCw}
                        label="Refresh maps diagnostic logs"
                        onClick={() => setMapsEvents(MapsDiagnostics.getEvents())}
                        className="hover:bg-muted rounded text-fg-secondary hover:text-fg-primary"
                      />
                      <button
                        type="button"
                        onClick={() => { MapsDiagnostics.clearEvents(); setMapsEvents([]); }}
                        className="min-h-6 p-1 px-2.5 bg-state-error-bg text-state-error hover:bg-state-error/15 rounded text-[10px] font-bold transition flex items-center gap-1.5"
                      >
                        <Trash2 className="w-3" /> Clear
                      </button>
                    </div>
                  </div>

                  {mapsEvents.length === 0 ? (
                    <div className="text-center py-6 bg-muted/50 border border-dashed border-border-default rounded-xl">
                      <p className="text-[10px] text-fg-secondary font-medium">No diagnostic anomalies or network failures reported.</p>
                    </div>
                  ) : (
                    <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                      {mapsEvents.map((event) => (
                        <div 
                          key={event.id}
                          className="bg-muted/50 border border-border-subtle p-2 text-[11px] rounded-lg flex flex-col gap-1 font-mono"
                        >
                          <div className="flex justify-between items-center text-[10px] font-bold uppercase text-fg-secondary">
                            <span>Code: {event.code}</span>
                            <span>{new Date(event.timestamp).toLocaleTimeString()}</span>
                          </div>
                          <span className="text-fg-secondary font-sans">{event.message}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  </div>
                </HeadingSection>
              </HeadingSection>
            </TabsContent>

            {/* Privacy & Analytics Tab content */}
            <TabsContent value="privacy" className="mt-0 space-y-6">
              <HeadingSection>
                <div>
                  <SectionHeading className="text-lg font-bold text-fg-primary flex items-center gap-2">
                    <BarChart3 className="w-5 h-5 text-primary-600" />
                    Privacy & Analytics
                  </SectionHeading>
                  <p className="text-xs text-fg-secondary mt-1">
                    Control Google Analytics (GA4) data collection for this workspace. Consent is denied by default.
                  </p>
                </div>

                <div className="bg-muted/50 border border-border-subtle rounded-xl p-4 flex items-center justify-between gap-4">
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-fg-primary">Google Analytics</span>
                      <span
                        className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${
                          analyticsStatus.tone === 'success'
                            ? 'border-state-success/30 bg-state-success/20 text-state-success'
                            : analyticsStatus.tone === 'warning'
                              ? 'border-state-warning/30 bg-state-warning/20 text-state-warning'
                              : 'border-state-info/30 bg-state-info/20 text-state-info'
                        }`}
                      >
                        {analyticsStatus.label}
                      </span>
                    </div>
                    <p className="text-xs text-fg-secondary">
                      {analyticsStatus.tone === 'success'
                        ? 'Usage analytics are currently being collected for this tenant.'
                        : analyticsStatus.tone === 'warning'
                          ? 'Consent is denied. Analytics stay off until this toggle is enabled.'
                          : 'No GA4 measurement ID is configured in this environment.'}
                    </p>
                  </div>
                  <Switch
                    id="ga4-consent"
                    checked={analyticsConsent === 'granted'}
                    onCheckedChange={(checked) => {
                      setAnalyticsConsentState(checked ? 'granted' : 'denied');
                      setAnalyticsConsent(checked);
                    }}
                    aria-label="Toggle Google Analytics consent"
                  />
                </div>

                <div className="border border-state-info/20 bg-state-info/10 rounded-xl p-4 flex gap-3">
                  <AlertTriangle className="w-4 h-4 text-state-info shrink-0 mt-0.5" />
                  <div className="flex flex-col gap-1">
                    <span className="text-xs font-semibold text-fg-primary">POPIA — consent denied by default</span>
                    <p className="text-[11px] text-fg-secondary">
                      Analytics features remain off until you explicitly enable them. No personally identifiable
                      information or property coordinates are sent to analytics providers.
                    </p>
                  </div>
                </div>
              </HeadingSection>
            </TabsContent>

            {/* API Keys Tab content */}
            <TabsContent value="api" className="mt-0 space-y-6">
              <HeadingSection>
                <div>
                  <SectionHeading className="text-lg font-bold text-fg-primary flex items-center gap-2">
                    <Key className="w-5 h-5 text-primary-600" />
                    Developer Tokens & API Authorization
                  </SectionHeading>
                  <p className="text-xs text-fg-secondary mt-1">
                    Manage service account access tokens for the CapeWise Geospatial MCP server (<code className="font-mono">/api/mcp</code>).
                  </p>
                </div>

                {/* Monthly MCP Quota Summary */}
                {mcpUsage && (
                  <div
                    data-testid="mcp-quota-card"
                    className="mt-4 p-4 rounded-2xl border border-border-default bg-muted/40 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-bold text-fg-primary">Monthly MCP API Quota</span>
                          <span className="text-caption px-2 py-0.5 rounded-full bg-primary-500/10 text-primary-600 font-semibold">
                            {mcpUsage.planName}
                          </span>
                          <span className="text-caption px-2 py-0.5 rounded-full bg-elevated border border-border-subtle text-fg-secondary font-mono uppercase">
                            Tier: {mcpUsage.mcpToolTier}
                          </span>
                        </div>
                        <p className="text-[11px] text-fg-secondary">
                          {mcpUsage.month ? `Billing cycle ${mcpUsage.month} · ` : ''}
                          {mcpUsage.remaining.toLocaleString('en-ZA')} calls remaining this month
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Link
                          to="/developers"
                          className="inline-flex min-h-[32px] items-center rounded-lg border border-border-control bg-elevated px-3 py-1 text-xs font-semibold text-fg-primary hover:bg-muted transition-colors"
                        >
                          MCP Docs
                        </Link>
                        {mcpUsage.planId !== 'enterprise' && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => selectTab('billing')}
                            className="text-xs font-semibold"
                          >
                            Upgrade Plan
                          </Button>
                        )}
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-xs font-mono">
                        <span className="text-fg-secondary">Tool calls used</span>
                        <span className="font-bold text-fg-primary">
                          {mcpUsage.used.toLocaleString('en-ZA')} / {mcpUsage.limit.toLocaleString('en-ZA')}
                        </span>
                      </div>
                      <div
                        role="progressbar"
                        aria-label="Monthly MCP API quota usage"
                        aria-valuenow={mcpUsage.used}
                        aria-valuemin={0}
                        aria-valuemax={mcpUsage.limit}
                        className="h-2 w-full rounded-full bg-elevated border border-border-subtle overflow-hidden"
                      >
                        <div
                          className={`h-full rounded-full transition-all ${
                            mcpUsage.used >= mcpUsage.limit
                              ? 'bg-state-error'
                              : mcpUsage.limit > 0 && mcpUsage.used / mcpUsage.limit >= 0.8
                                ? 'bg-state-warning'
                                : 'bg-primary-500'
                          }`}
                          style={{
                            width: `${Math.min(100, mcpUsage.limit > 0 ? Math.round((mcpUsage.used / mcpUsage.limit) * 100) : 0)}%`,
                          }}
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* API Key Creation Form */}
                <form onSubmit={handleCreateApiKey} className="flex gap-2 pt-3 border-b border-border-subtle pb-5">
                  <label htmlFor="new-api-key-name" className="sr-only">New API token name</label>
                  <input
                    id="new-api-key-name"
                    name="newApiKeyName"
                    type="text"
                    value={newKeyName}
                    onChange={(e) => setNewKeyName(e.target.value)}
                    placeholder="E.g., GIS Portal Webhook"
                    aria-label="New API token name"
                    className="flex-1 px-3.5 py-2 bg-elevated border border-border-control rounded-xl text-xs focus:ring-1 focus:ring-primary-500 outline-none"
                  />
                  <Button type="submit" size="sm" disabled={saving || Boolean(loadError)} className="bg-primary-600 hover:bg-primary-700 text-white shrink-0 text-xs font-bold leading-relaxed px-4">
                    Create Token
                  </Button>
                </form>

                {/* Tokens List */}
                <div className="space-y-3 pt-3">
                  {apiKeysError && (
                    <div role="alert" className="p-3 rounded-xl border border-state-error-border bg-state-error-bg text-state-error text-xs flex items-center justify-between gap-2">
                      <span>{apiKeysError}</span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => { void loadApiKeys(); }}
                        className="text-xs border-state-error-border text-state-error"
                      >
                        Retry
                      </Button>
                    </div>
                  )}
                  {apiKeysLoading ? (
                    <div className="text-center py-10 bg-muted/50 border border-dashed border-border-default rounded-2xl">
                      <p className="text-xs text-fg-secondary font-medium">Loading organization API tokens...</p>
                    </div>
                  ) : apiKeys.length === 0 ? (
                    <div
                      ref={apiKeysFallbackRef}
                      tabIndex={-1}
                      className="text-center py-10 bg-muted/50 border border-dashed border-border-default rounded-2xl focus:outline-none"
                    >
                      <p className="text-xs text-fg-secondary font-medium">No custom service account tokens active currently.</p>
                    </div>
                  ) : (
                    apiKeys.map((key) => {
                      const issuedDate = key.createdAt ? key.createdAt.split('T')[0] : 'Unknown';
                      const maskedDisplay = `${key.keyPrefix || 'cw_live_'}••••••••${key.last4 || ''}`;
                      return (
                      <div key={key.id} className="p-4 border border-border-default rounded-2xl flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 hover:bg-muted/50 transition">
                        <div className="space-y-1 w-full max-w-md">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-bold text-fg-primary shrink-0">{key.name}</span>
                            <span className="text-caption px-1.5 py-0.5 bg-muted rounded text-fg-secondary font-mono">Issued {issuedDate}</span>
                          </div>
                          
                          {key.token ? (
                            <>
                              <p className="text-[11px] font-medium text-state-warning">
                                Shown once — copy and store this token securely now.
                              </p>
                              <div className="flex items-center gap-2 mt-2 bg-muted p-2 rounded-lg border border-border-default w-full">
                                <label htmlFor={`api-token-${key.id}`} className="sr-only">{`API Token value for ${key.name}`}</label>
                                <input
                                  id={`api-token-${key.id}`}
                                  name={`apiToken_${key.id}`}
                                  type={key.isVisible ? "text" : "password"}
                                  readOnly
                                  value={key.token}
                                  aria-label={`API Token value for ${key.name}`}
                                  className="bg-transparent text-xs font-mono text-fg-primary w-full border-none leading-relaxed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded px-1 select-all"
                                />
                                <IconButton
                                  type="button"
                                  size="compact"
                                  variant="ghost"
                                  icon={copiedKeyId === key.id ? Check : Copy}
                                  iconClassName={copiedKeyId === key.id ? "text-state-success" : undefined}
                                  onClick={() => { void handleCopyApiKey(key); }}
                                  label={`Copy API Key ${key.name}`}
                                  title="Copy API Key"
                                  className="text-fg-secondary hover:text-primary-600"
                                />
                                <IconButton
                                  type="button"
                                  size="compact"
                                  variant="ghost"
                                  icon={key.isVisible ? EyeOff : Eye}
                                  onClick={() => toggleKeyVisibility(key.id)}
                                  label={key.isVisible ? `Hide API Key ${key.name}` : `Reveal API Key ${key.name}`}
                                  aria-pressed={Boolean(key.isVisible)}
                                  title={key.isVisible ? "Hide API Key" : "Reveal API Key"}
                                  className="text-fg-secondary hover:text-primary-600"
                                />
                              </div>
                            </>
                          ) : (
                            <div className="flex items-center justify-between gap-2 mt-2 bg-muted px-2.5 py-2 rounded-lg border border-border-default w-full">
                              <span className="text-xs font-mono text-fg-secondary">{maskedDisplay}</span>
                              <span className="text-[10px] text-fg-secondary">Secret hidden after creation</span>
                            </div>
                          )}
                        </div>

                        <button
                          ref={registerApiKeyRef(key.id)}
                          type="button"
                          disabled={revokingKey}
                          onClick={() => handleRevokeApiKey(key)}
                          aria-label={`Revoke API token ${key.name}`}
                          className="flex items-center gap-1.5 text-[10px] font-bold text-state-error px-3 py-1.5 hover:bg-state-error/15 border border-transparent hover:border-state-error-border rounded-xl transition cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3" />
                          Revoke
                        </button>
                      </div>
                    );})
                  )}
                </div>
              </HeadingSection>
            </TabsContent>

            {/* Customization Tab content */}
            <TabsContent value="customization" className="mt-0 space-y-6">
              <HeadingSection>
                <div>
                  <SectionHeading className="text-lg font-bold text-fg-primary flex items-center gap-2">
                    <Palette className="w-5 h-5 text-primary-600" />
                    Custom Branding & Themes
                  </SectionHeading>
                  <p className="text-xs text-fg-secondary mt-1">
                    Fine-tune spatial interface configurations, presets, and organization icons.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-3">
                  
                  {/* Theme Presets */}
                  <div className="space-y-3">
                    <p id="tenant-accent-theme-label" className="block text-xs font-bold uppercase tracking-wider text-fg-secondary">
                      Accent Theme Preset
                    </p>
                    <div className="grid grid-cols-4 gap-2">
                      {[
                        { id: 'indigo', name: 'Indigo Core', class: 'bg-primary-600 border-primary-200' },
                        { id: 'teal', name: 'Teal Lagoon', class: 'bg-layer-environment border-border-default' },
                        { id: 'emerald', name: 'Bio Emerald', class: 'bg-state-success-solid border-state-success-border' },
                        { id: 'slate', name: 'Raw Slate', class: 'bg-surface-800 border-border-default' }
                      ].map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => setThemeAccent(preset.id)}
                          className={`
                            p-3 rounded-xl border text-center flex flex-col items-center justify-center gap-1.5 transition duration-150 hover:bg-muted/50
                            ${themeAccent === preset.id ? 'border-primary-600 ring-2 ring-primary-600/10 bg-primary-tint' : 'border-border-control'}
                          `}
                        >
                          <div className={`w-5 h-5 rounded-full ${preset.class}`} />
                          <span className="text-[10px] font-bold text-fg-primary leading-relaxed truncate max-w-full">{preset.name}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Organization Brand Logo Upload */}
                  <div className="space-y-3">
                    <span className="block text-xs font-bold uppercase tracking-wider text-fg-secondary">
                      Organization Brand Icon
                    </span>
                    <div className="flex items-center gap-4 p-4 border border-border-default rounded-2xl bg-muted/50">
                      <div className="w-14 h-14 bg-elevated border border-border-default rounded-xl flex items-center justify-center text-fg-muted font-mono text-xs overflow-hidden shrink-0">
                        {logoPreview ? (
                          <img src={logoPreview} alt="Organization brand logo" className="w-full h-full object-cover" />
                        ) : (
                          <div className="text-center flex flex-col items-center gap-0.5">
                            <Upload className="w-4 h-4 text-fg-secondary" />
                            <span className="text-[11px] font-semibold text-fg-secondary">1:1 ratio</span>
                          </div>
                        )}
                      </div>
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex items-center px-3 py-1.5 text-[11px] font-bold text-fg-primary-tint bg-primary-tint rounded-lg cursor-pointer hover:bg-primary-tint-strong transition shadow-xs border border-primary-tint">
                            <Upload className="w-3 h-3 mr-1.5" />
                            Upload PNG
                            <input 
                              ref={logoFileInputRef}
                              type="file" 
                              accept="image/png" 
                              onChange={handleLogoUpload} 
                              aria-label="Upload PNG Brand Icon"
                              className="hidden" 
                            />
                          </label>
                          {(logoPreview || persistedLogoUrl || pendingLogoFile) && (
                            <button
                              type="button"
                              onClick={handleRemoveLogo}
                              className="inline-flex items-center px-3 py-1.5 text-[11px] font-bold text-state-error bg-state-error-bg rounded-lg cursor-pointer hover:bg-state-error/15 transition border border-state-error-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                            >
                              <Trash2 aria-hidden="true" className="w-3 h-3 mr-1.5" />
                              Remove logo
                            </button>
                          )}
                        </div>
                        <p className="text-[11px] text-fg-secondary max-w-xs leading-normal">
                          PNG only, max size 200KB. Saved to workspace storage when you click Save Configurations.
                        </p>
                        {pendingLogoFile && (
                          <p className="text-[11px] font-semibold text-primary-700">
                            Ready to upload: {pendingLogoFile.name}
                          </p>
                        )}
                        {logoError && (
                          <p role="alert" className="text-[11px] font-semibold text-state-error">
                            {logoError}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-5 border-t border-border-subtle pt-5">
                  
                  {/* Map Zoom Presets */}
                  <div className="space-y-1.5">
                    <label htmlFor="tenant-default-zoom" className="block text-xs font-bold uppercase tracking-wider text-fg-secondary">
                      Default Launch Zoom Level
                    </label>
                    <select
                      id="tenant-default-zoom"
                      value={defaultZoom}
                      onChange={(e) => setDefaultZoom(e.target.value)}
                      aria-label="Default Launch Zoom Level"
                      className="w-full px-3.5 py-2.5 bg-elevated border border-border-control rounded-xl text-xs font-bold text-fg-primary outline-none focus:ring-1 focus:ring-primary-500"
                    >
                      <option value="9">Zoom 9 (Cape Peninsula wide view)</option>
                      <option value="11">Zoom 11 (Standard Metropoles context)</option>
                      <option value="14">Zoom 14 (High suburban density zoom)</option>
                      <option value="17">Zoom 17 (Erf level detailed boundary)</option>
                    </select>
                  </div>

                  {/* Custom labeling Toggle */}
                  <div className="flex items-center justify-between p-4 bg-muted/50 border border-border-default rounded-2xl">
                    <div className="pr-3">
                      <span className="text-xs font-bold text-fg-primary block">Remove CapeWise Branding</span>
                      <span className="text-[10px] text-fg-secondary leading-relaxed block mt-0.5">
                        {enterpriseEligible === false
                          ? 'Requires an active Enterprise plan to replace CapeWise headers on exported PDFs.'
                          : 'Replace platform assets with custom organization banners on exported PDFs. Statutory notices remain intact.'}
                      </span>
                    </div>
                    <Switch
                      checked={enterpriseEligible === false ? false : whiteLabeling}
                      onCheckedChange={(checked) => {
                        if (enterpriseEligible === false && checked) {
                          setErrorMsg('White-label branding removal requires an active Enterprise plan.');
                          return;
                        }
                        setWhiteLabeling(checked);
                      }}
                      disabled={enterpriseEligible === false}
                      aria-label="Remove CapeWise Branding"
                    />
                  </div>
                </div>

                {/* Custom PDF Report Disclaimer */}
                <div className="space-y-1.5 border-t border-border-subtle pt-5">
                  <label htmlFor="tenant-custom-disclaimer" className="block text-xs font-bold uppercase tracking-wider text-fg-secondary">
                    Custom Report Disclaimer (Optional)
                  </label>
                  <textarea
                    id="tenant-custom-disclaimer"
                    rows={3}
                    maxLength={500}
                    value={customDisclaimer}
                    onChange={(e) => setCustomDisclaimer(e.target.value)}
                    disabled={enterpriseEligible === false || !whiteLabeling}
                    placeholder="Optional agency confidentiality or advisory notice appended to white-label PDF reports."
                    className="w-full px-3.5 py-2.5 bg-elevated border border-border-control rounded-xl text-xs text-fg-primary outline-none focus:ring-1 focus:ring-primary-500 disabled:opacity-60 disabled:cursor-not-allowed"
                  />
                  <p className="text-[11px] text-fg-secondary">
                    {enterpriseEligible === false
                      ? 'Requires an active Enterprise plan to add a custom disclaimer on exported PDFs.'
                      : !whiteLabeling
                        ? 'Enable Remove CapeWise Branding above to add a custom disclaimer on exported PDFs.'
                        : 'Displayed alongside mandatory municipal and statutory compliance notices on Enterprise white-label exports.'}
                  </p>
                </div>
              </HeadingSection>
            </TabsContent>

            {/* Billing and Plans Tab content */}
            <TabsContent value="billing" className="mt-0">
              <BillingPlansTab
                tenantId={tenant?.id || profile?.tenantId || ''}
                tenantName={tenant?.name || orgName}
                canManageBilling={hasBillingAccess}
                billingReturnStatus={billingReturnStatus}
                highlightedPlanId={highlightedPlanId}
                highlightedPackId={highlightedPackId}
                initialBillingCycle={initialBillingCycle}
                upgradeContextErf={upgradeContextErf}
                upgradeContextSource={upgradeContextSource}
                onSubscriptionChanged={async () => {
                  if (profile?.tenantId) {
                    const refreshed = await loadTenant(profile.tenantId);
                    if (refreshed) setTenant(refreshed);
                  }
                }}
              />
            </TabsContent>
          </div>
        </div>
      </Tabs>

      {/* Sticky Bottom Action Banner (Jakob's Law compliant) */}
      {activeTab !== 'billing' && (
      <div
        ref={bottomActionBarRef}
        data-fixed-bottom-bar="true"
        className="fixed bottom-0 left-0 right-0 bg-elevated/90 backdrop-blur-md border-t border-border-default shadow-2xl py-4 px-8 z-dock flex justify-between items-center max-w-full"
      >
        <div className="max-w-6xl w-full mx-auto flex justify-between items-center gap-4">
          <div className="hidden sm:flex flex-col text-left">
            <span className="text-xs font-bold text-fg-primary leading-none">Unsaved Panel Configurations</span>
            <span className="text-[10px] text-fg-secondary mt-1 leading-none">Discarding changes will reset the entire form state.</span>
          </div>
          <div className="flex gap-3 justify-end w-full sm:w-auto">
            <Button
              type="button"
              variant="outline"
              onClick={resetChanges}
              disabled={saving || Boolean(loadError)}
              className="text-xs font-bold cursor-pointer hover:bg-muted"
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleSave}
              disabled={saving || Boolean(loadError)}
              className="bg-primary-600 text-white hover:bg-primary-700 text-xs font-semibold tracking-wide shadow-lg shadow-primary-600/20 cursor-pointer"
            >
              {saving ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin mr-2" />
                  Saving...
                </>
              ) : (
                <>
                  <Save className="w-3.5 h-3.5 mr-2" />
                  Save Configurations
                </>
              )}
            </Button>
          </div>
        </div>
      </div>
      )}

      <Dialog
        open={!!createdTokenDialog}
        onOpenChange={(open) => {
          if (!open) {
            setCreatedTokenDialog(null);
            setCopiedCreatedToken(false);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Copy Your New API Token</DialogTitle>
            <DialogDescription>
              This token for &ldquo;{createdTokenDialog?.name}&rdquo; is shown only once. Copy and store it in a secure secrets manager before closing this dialog.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="flex items-center gap-2 rounded-xl border border-border-default bg-muted p-3">
              <input
                type="text"
                readOnly
                value={createdTokenDialog?.token ?? ''}
                aria-label="Newly created API token secret"
                data-testid="one-time-api-token-value"
                className="w-full bg-transparent font-mono text-xs text-fg-primary outline-none select-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:ring-offset-1 focus-visible:ring-offset-canvas"
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => { void handleCopyCreatedToken(); }}
                data-testid="copy-api-token-btn"
                className="shrink-0 min-h-[36px] text-xs font-semibold"
              >
                {copiedCreatedToken ? (
                  <>
                    <Check aria-hidden="true" className="w-3.5 h-3.5 mr-1.5 text-state-success" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy aria-hidden="true" className="w-3.5 h-3.5 mr-1.5" />
                    Copy
                  </>
                )}
              </Button>
            </div>
            <div className="rounded-xl border border-state-warning-border bg-state-warning-bg p-3 text-xs text-state-warning">
              For your security, only a SHA-256 hash of this token is stored on the server. Once you close this dialog, the full token cannot be retrieved again.
            </div>
          </div>
          <DialogFooter>
            <Button
              type="button"
              onClick={() => {
                setCreatedTokenDialog(null);
                setCopiedCreatedToken(false);
              }}
              className="bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary text-xs font-semibold"
            >
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!keyToRevoke}
        onOpenChange={(o) => !o && !revokingKey && setKeyToRevoke(null)}
        onConfirm={handleRevokeApiKeyConfirm}
        isLoading={revokingKey}
        onCloseAutoFocus={handleApiKeyDialogCloseAutoFocus}
        fallbackFocusRef={apiKeysFallbackRef}
        title="Revoke API Token"
        description={`Are you sure you want to permanently revoke organization API token "${keyToRevoke?.name}"?`}
        confirmText="Revoke"
        variant="destructive"
      />

      <ConfirmDialog
        open={showResetConfirm}
        onOpenChange={setShowResetConfirm}
        onConfirm={handleResetConfirm}
        title="Discard Changes"
        description="Are you sure you want to discard all unsaved changes in settings pages?"
        confirmText="Discard"
        variant="destructive"
      />
    </div>
  );
};
