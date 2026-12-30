/**
 * ============================================================
 * FILE: src/pages/Landing.tsx
 * PURPOSE:
 *   Public landing page for CapeWise Urban Property Intelligence.
 *   Orchestrates the scroll-directed cinematic geospatial product film
 *   (Acts I–IV) over a single persistent WebGL MapLibre canvas with
 *   authentic AWS Terrarium 3D Table Mountain terrain and OpenFreeMap
 *   building extrusions, smoothly settling into unpinned high-conversion
 *   commercial sections (Acts V–VI: Solutions, Features, Pricing, and CTA).
 *
 * ARCHITECTURE ROLE:
 *   Primary public marketing route ('/') composed under PublicLayout.
 *   Maintains single WebGL canvas budget, deterministic GSAP ScrollTrigger
 *   scrubbing, and strict WCAG 2.2 AA accessibility.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Expose anchorId and scroll-mt-20 on unmounted DeferredSection placeholders
 *     and SectionSkeleton fallbacks, force-mount targeted deferred sections on hash navigation,
 *     treat any non-empty landing hash as scroll intent, and re-align hash scroll after lazy
 *     section mount and async ScrollDirector pinSpacing setup.
 *   - 2026-12-29: Added hash-scroll effect so /pricing -> /#pricing redirects scroll to #pricing.
 *   - 2026-11-09: Gate the cinematic canvas on isWebGL2Available() and wrap it in
 *     MapErrorBoundary. Non-WebGL2 environments keep the static SVG instead of
 *     letting `new maplibregl.Map` throw and take down the landing route.
 *   - 2026-12-21: Offset fixed top vignette below mobile header and nav row to preserve nav contrast.
 *   - 2026-12-29: Gate all 10 commercial sections with a one-shot IntersectionObserver
 *     (rootMargin: '400px 0px') and stable minHeight placeholders (with immediate fallback
 *     when IntersectionObserver is unavailable); warm the top two commercial sections
 *     post-idle (respecting isCanvasReady and navigator.connection?.saveData) and on
 *     A11yManager skip-link focus/click.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router";
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useScrollPaddingOffset } from '@/hooks/useScrollPaddingOffset';
import { useMotionPreference } from '@/contexts/MotionPreferenceContext';
import { MotionConfigBridge } from '@/components/MotionConfigBridge';
import { SkeletonBlock } from "@/components/ui/SkeletonBlock";
import { ViewportHudShell } from "@/components/ui/ViewportHudShell";
import { SectionDivider } from "@/components/landing/spatial/SpatialPrimitives";

// ── Cinematic Engine Modules ────────────────────────────────────────────────
import {
  CameraController,
  InteractionHUD,
  SceneOverlays,
  A11yManager,
  CINEMATIC_KEYFRAMES,
} from "@/components/landing/cinematic";

// PERF-landing (2026-10-15): the WebGL canvas module (maplibre-gl, ~291 kB gzip)
// is code-split and only fetched after window load + idle — see canvasMountReady.
const CinematicMapCanvas = lazy(() =>
  import("@/components/landing/cinematic/CinematicMapCanvas").then((m) => ({
    default: m.CinematicMapCanvas,
  }))
);
import type {
  CinematicCameraPose,
  CinematicCanvasBridge,
  InteractionMode,
} from "@/components/landing/cinematic";
import type { ScrollDirector } from "@/components/landing/cinematic/ScrollDirector";
import { ReducedMotionFallback } from "@/components/landing/ReducedMotionFallback";
import { isWebGL2Available } from "@/utils/webgl";
import { MapErrorBoundary } from "@/components/map/MapErrorBoundary";
import {
  COMMERCIAL_SECTION_MIN_HEIGHTS,
  COMMERCIAL_SECTION_OBSERVER_OPTIONS,
  shouldPrefetchCommercialSections,
} from "@/components/landing/commercialSectionGating";

// ── Commercial & Below-the-Fold Sections (Lazy Loaded) ──────────────────────
const loadAppScreensExplorer = () =>
  import("@/components/landing/AppScreensExplorer").then((m) => ({ default: m.AppScreensExplorer }));
const loadCustomerSolutionsSection = () =>
  import("@/components/landing/CustomerSolutionsSection").then((m) => ({
    default: m.CustomerSolutionsSection,
  }));
const loadParcelSchematicPreview = () =>
  import("@/components/landing/ParcelSchematicPreview");

const AppScreensExplorer = lazy(loadAppScreensExplorer);
const CustomerSolutionsSection = lazy(loadCustomerSolutionsSection);
const FeatureCards = lazy(() =>
  import("@/components/landing/FeatureCards").then((m) => ({ default: m.FeatureCards }))
);
const ProductCapabilitiesMatrix = lazy(() =>
  import("@/components/landing/ProductCapabilitiesMatrix").then((m) => ({ default: m.ProductCapabilitiesMatrix }))
);
const ArchitectureEngineeringSection = lazy(() =>
  import("@/components/landing/ArchitectureEngineeringSection").then((m) => ({ default: m.ArchitectureEngineeringSection }))
);
const ProductRoadmapSection = lazy(() =>
  import("@/components/landing/ProductRoadmapSection").then((m) => ({ default: m.ProductRoadmapSection }))
);
const PricingSection = lazy(() =>
  import("@/components/landing/PricingSection").then((m) => ({ default: m.PricingSection }))
);
const SpatialStorySection = lazy(() =>
  import("@/components/landing/SpatialStorySection").then((m) => ({ default: m.SpatialStorySection }))
);
const SpatialWorkflowStrip = lazy(() =>
  import("@/components/landing/SpatialWorkflowStrip").then((m) => ({ default: m.SpatialWorkflowStrip }))
);
const CTASection = lazy(() =>
  import("@/components/landing/CTASection").then((m) => ({ default: m.CTASection }))
);

// ── Per-Section Resilience Boundary ─────────────────────────────────────────
class SectionErrorBoundary extends React.Component<
  { label: string; children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error(`[landing] section chunk failed to load: ${this.props.label}`, error);
  }

  render() {
    if (this.state.failed) {
      return (
        <div className="mx-auto max-w-3xl px-4 py-14 text-center sm:px-6">
          <p className="text-sm leading-relaxed text-surface-300">
            The {this.props.label.toLowerCase()} section could not be loaded. Everything else on this
            page still works —{" "}
            <a
              href="/app/map"
              className="font-semibold text-primary-300 underline decoration-primary-500/40 underline-offset-4 hover:text-primary-200"
            >
              open the live map
            </a>
            .
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}

const DEFERRED_SECTION_PREFETCH_PX = 400;

const ANCHORED_DEFERRED_SECTION_IDS = new Set([
  'app-screens-explorer',
  'product-capabilities-matrix',
  'spatial-story',
  'architecture-engineering',
  'product-roadmap',
  'pricing',
]);

const SCROLL_INTENT_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  ' ',
]);

const SectionSkeleton = ({
  minHeight,
  anchorId,
}: {
  minHeight?: number;
  anchorId?: string;
}) => (
  <div
    id={anchorId}
    aria-hidden="true"
    style={minHeight ? { minHeight } : undefined}
    className={anchorId ? "scroll-mt-20 px-4 py-16 sm:px-6" : "px-4 py-16 sm:px-6"}
  >
    <div className="mx-auto max-w-5xl space-y-4">
      <SkeletonBlock height={28} width="38%" rounded="md" />
      <SkeletonBlock lines={3} rounded="lg" />
      <SkeletonBlock height={200} rounded="lg" />
    </div>
  </div>
);

const MountedSentinel: React.FC<{ onMount?: () => void; children: React.ReactNode }> = ({
  onMount,
  children,
}) => {
  const onMountRef = useRef(onMount);
  onMountRef.current = onMount;

  useEffect(() => {
    onMountRef.current?.();
  }, []);

  return <>{children}</>;
};

export interface DeferredSectionProps {
  label?: string;
  anchorId?: string;
  forceMount?: boolean;
  onContentMount?: () => void;
  minHeight: number;
  allowLookahead?: boolean;
  children: React.ReactNode;
}

export const DeferredSection: React.FC<DeferredSectionProps> = ({
  label,
  anchorId,
  forceMount = false,
  onContentMount,
  minHeight,
  allowLookahead,
  children,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [shouldMount, setShouldMount] = useState<boolean>(
    () => forceMount || typeof IntersectionObserver === 'undefined',
  );

  useEffect(() => {
    if (forceMount && !shouldMount) {
      setShouldMount(true);
    }
  }, [forceMount, shouldMount]);

  useEffect(() => {
    if (shouldMount) return;
    if (typeof IntersectionObserver === 'undefined') {
      setShouldMount(true);
      return;
    }

    const el = containerRef.current;
    if (!el) return;

    let pendingScrollListener = false;
    const mountOnce = () => {
      setShouldMount(true);
      observer.disconnect();
      if (pendingScrollListener) {
        window.removeEventListener('scroll', handleScroll);
        pendingScrollListener = false;
      }
    };

    const handleScroll = () => {
      if (window.scrollY <= 0) return;
      const rect = el.getBoundingClientRect();
      if (rect.top <= window.innerHeight + DEFERRED_SECTION_PREFETCH_PX) {
        mountOnce();
      }
    };

    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        // Before the user scrolls away from y=0, only mount sections that are
        // genuinely inside the viewport so the 400px lookahead margin never
        // fetches off-screen chunks on initial hero render.
        const isInViewport =
          typeof window === 'undefined' || entry.boundingClientRect.top < window.innerHeight;
        const canUseLookahead =
          allowLookahead ?? (typeof window !== 'undefined' && window.scrollY > 0);
        if (canUseLookahead || isInViewport) {
          mountOnce();
          return;
        }
        if (allowLookahead === undefined && !pendingScrollListener) {
          pendingScrollListener = true;
          window.addEventListener('scroll', handleScroll, { passive: true });
        }
        return;
      }
    }, COMMERCIAL_SECTION_OBSERVER_OPTIONS);

    observer.observe(el);
    return () => {
      observer.disconnect();
      if (pendingScrollListener) {
        window.removeEventListener('scroll', handleScroll);
      }
    };
  }, [allowLookahead, shouldMount]);

  const mountedChildren = onContentMount ? (
    <MountedSentinel onMount={onContentMount}>{children}</MountedSentinel>
  ) : (
    children
  );

  return (
    <div ref={containerRef} style={shouldMount ? undefined : { minHeight }}>
      {shouldMount ? (
        label ? (
          <SectionErrorBoundary label={label}>
            <Suspense fallback={<SectionSkeleton minHeight={minHeight} anchorId={anchorId} />}>
              {mountedChildren}
            </Suspense>
          </SectionErrorBoundary>
        ) : (
          mountedChildren
        )
      ) : (
        <div
          id={anchorId}
          aria-hidden="true"
          className={anchorId ? 'scroll-mt-20' : undefined}
          style={{ minHeight }}
        />
      )}
    </div>
  );
};

export const LandingPage: React.FC = () => {
  useRouteMeta({
    title: 'CapeWise GIS — Urban Property Intelligence',
    description:
      'CapeWise maps Cape Town cadastral, zoning and infrastructure layers, computes geodesic buffers and models municipal rates — advisory spatial intelligence for property due diligence.',
  });

  const { isMotionReduced: isReducedMotion } = useMotionPreference();
  const { hash } = useLocation();
  const activeHashTarget = hash.startsWith('#') ? hash.slice(1) : hash;
  const activeHashTargetRef = useRef<string>(activeHashTarget);
  activeHashTargetRef.current = activeHashTarget;
  const userInteractedRef = useRef<boolean>(false);

  const scrollToHashTarget = useCallback(
    (targetId: string, behaviorOverride?: ScrollBehavior) => {
      if (!targetId || typeof document === 'undefined') return;
      const target = document.getElementById(targetId);
      if (target && typeof target.scrollIntoView === 'function') {
        const behavior: ScrollBehavior =
          behaviorOverride ??
          (isReducedMotion || ANCHORED_DEFERRED_SECTION_IDS.has(targetId) ? 'auto' : 'smooth');
        target.scrollIntoView({
          behavior,
          block: 'start',
        });
      }
    },
    [isReducedMotion],
  );

  useEffect(() => {
    if (!activeHashTarget) return;
    userInteractedRef.current = false;
    scrollToHashTarget(activeHashTarget);
  }, [activeHashTarget, scrollToHashTarget]);

  useEffect(() => {
    if (!activeHashTarget || typeof window === 'undefined') return;
    const markUserInteracted = () => {
      userInteractedRef.current = true;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (SCROLL_INTENT_KEYS.has(event.key)) {
        userInteractedRef.current = true;
      }
    };
    window.addEventListener('wheel', markUserInteracted, { passive: true });
    window.addEventListener('touchstart', markUserInteracted, { passive: true });
    window.addEventListener('keydown', onKeyDown, { passive: true });
    return () => {
      window.removeEventListener('wheel', markUserInteracted);
      window.removeEventListener('touchstart', markUserInteracted);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [activeHashTarget]);

  const handleDeferredSectionMounted = useCallback(() => {
    const targetId = activeHashTargetRef.current;
    if (!targetId || userInteractedRef.current) return;
    scrollToHashTarget(targetId, 'auto');
  }, [scrollToHashTarget]);

  // Cinematic State
  const [timelineProgress, setTimelineProgress] = useState<number>(0);
  const [activeActLabel, setActiveActLabel] = useState<string>(CINEMATIC_KEYFRAMES[0].label);
  const [currentPose, setCurrentPose] = useState<CinematicCameraPose>(CINEMATIC_KEYFRAMES[0].camera);
  const [interactionMode, setInteractionMode] = useState<InteractionMode>('CINEMATIC_SCROLL');
  const [isCommercialSectionVisible, setIsCommercialSectionVisible] = useState<boolean>(false);
  const [isCanvasReady, setIsCanvasReady] = useState<boolean>(false);
  // Perf (PERF-landing, 2026-10-15): WebGL canvas must not compete with LCP.
  // Mount only after window load + browser idle so the initial trace reaches
  // network idle and LCP lands on the hero copy, not tile fetches.
  const [canvasMountReady, setCanvasMountReady] = useState<boolean>(false);
  // Capability gate: MapLibre throws without WebGL2, so keep the static SVG.
  const [webglAvailable] = useState<boolean>(
    () => typeof window !== 'undefined' && isWebGL2Available(),
  );
  // Arm the 400px IntersectionObserver lookahead once the visitor scrolls or
  // navigates to any landing section hash so initial / load at y=0 fetches zero
  // off-screen commercial section chunks.
  const [hasScrolled, setHasScrolled] = useState<boolean>(
    () =>
      activeHashTarget.length > 0 ||
      (typeof window !== 'undefined' &&
        (window.scrollY > 0 || window.location.hash.length > 1)),
  );

  // References
  const canvasBridgeRef = useRef<CinematicCanvasBridge | null>(null);
  const cameraControllerRef = useRef<CameraController>(new CameraController());
  const scrollDirectorRef = useRef<ScrollDirector | null>(null);
  const pinnedContainerRef = useRef<HTMLDivElement | null>(null);
  const unpinnedContainerRef = useRef<HTMLDivElement | null>(null);
  const topSectionsPrefetchedRef = useRef<boolean>(false);

  const prefetchTopCommercialSections = useCallback(() => {
    if (topSectionsPrefetchedRef.current) return;
    topSectionsPrefetchedRef.current = true;
    void loadAppScreensExplorer();
    void loadCustomerSolutionsSection();
    void loadParcelSchematicPreview();
  }, []);

  const handleSkipLinkIntent = useCallback(
    (eventKind: 'focus' | 'click') => {
      prefetchTopCommercialSections();
      if (eventKind === 'click') {
        setHasScrolled(true);
      }
    },
    [prefetchTopCommercialSections],
  );

  useEffect(() => {
    if (activeHashTarget.length > 0) {
      setHasScrolled(true);
    }
  }, [activeHashTarget]);

  useEffect(() => {
    if (hasScrolled) return;
    const onScroll = () => {
      if (window.scrollY > 0) {
        setHasScrolled(true);
      }
    };
    const onHashChange = () => {
      if (window.location.hash.length > 1) {
        setHasScrolled(true);
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('hashchange', onHashChange);
    };
  }, [hasScrolled]);

  // ── Deferred Canvas Mount (window load + requestIdleCallback) ─────────────
  useEffect(() => {
    if (isReducedMotion || !webglAvailable) return;

    let idleId: number | null = null;
    const schedule = () => {
      if (typeof window.requestIdleCallback === 'function') {
        idleId = window.requestIdleCallback(() => setCanvasMountReady(true), { timeout: 2000 });
      } else {
        idleId = window.setTimeout(() => setCanvasMountReady(true), 200);
      }
    };
    if (document.readyState === 'complete') {
      schedule();
    } else {
      window.addEventListener('load', schedule, { once: true });
    }
    return () => {
      window.removeEventListener('load', schedule);
      if (idleId !== null) {
        if (typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idleId);
        else window.clearTimeout(idleId);
      }
    };
  }, [isReducedMotion, webglAvailable]);

  // ── Post-Idle Prefetch of Top Two Commercial Sections ─────────────────────
  // Strictly sequenced after CinematicMapCanvas readiness (or after window load
  // + idle when WebGL / motion is disabled) and skipped under saveData mode.
  useEffect(() => {
    if (!shouldPrefetchCommercialSections()) return;

    const webglCanvasEnabled = !isReducedMotion && webglAvailable;
    if (webglCanvasEnabled && !isCanvasReady) return;

    let idleId: number | null = null;
    const schedulePrefetch = () => {
      if (typeof window.requestIdleCallback === 'function') {
        idleId = window.requestIdleCallback(
          () => prefetchTopCommercialSections(),
          { timeout: 2000 },
        );
      } else {
        idleId = window.setTimeout(() => prefetchTopCommercialSections(), 200);
      }
    };

    if (webglCanvasEnabled || document.readyState === 'complete') {
      schedulePrefetch();
    } else {
      window.addEventListener('load', schedulePrefetch, { once: true });
    }

    return () => {
      window.removeEventListener('load', schedulePrefetch);
      if (idleId !== null) {
        if (typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idleId);
        else window.clearTimeout(idleId);
      }
    };
  }, [isCanvasReady, isReducedMotion, webglAvailable, prefetchTopCommercialSections]);

  // ── Scroll Director Setup (gsap loaded async, after canvas ready) ─────────
  useEffect(() => {
    if (isReducedMotion) {
      scrollDirectorRef.current?.destroy();
      scrollDirectorRef.current = null;
      return;
    }

    const pinnedEl = pinnedContainerRef.current;
    const canvasBridge = canvasBridgeRef.current;
    if (!pinnedEl || !canvasBridge || !isCanvasReady) return;

    let cancelled = false;
    let director: ScrollDirector | null = null;
    void import('@/components/landing/cinematic/ScrollDirector').then(({ ScrollDirector: ScrollDirectorImpl }) => {
      if (cancelled) return;
      director = new ScrollDirectorImpl({
        pinnedContainer: pinnedEl,
        unpinnedContainer: unpinnedContainerRef.current ?? undefined,
        cameraController: cameraControllerRef.current,
        canvasBridge,
        onProgress: (p, state) => {
          setTimelineProgress(p);
          setCurrentPose(state.pose);
        },
        onActChange: (_actId, keyframe) => {
          setActiveActLabel(keyframe.label);
        },
      });
      scrollDirectorRef.current = director;

      // Re-align active hash target after ScrollTrigger adds 350% pinSpacing
      // above #commercial-sections so deep anchors do not drift downward.
      const pendingHashTarget = activeHashTargetRef.current;
      if (pendingHashTarget && !userInteractedRef.current) {
        scrollToHashTarget(pendingHashTarget, 'auto');
        if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
          window.requestAnimationFrame(() => {
            if (!cancelled && activeHashTargetRef.current === pendingHashTarget && !userInteractedRef.current) {
              scrollToHashTarget(pendingHashTarget, 'auto');
            }
          });
        }
      }
    });

    return () => {
      cancelled = true;
      director?.destroy();
      scrollDirectorRef.current = null;
    };
  }, [isCanvasReady, isReducedMotion, scrollToHashTarget]);

  // ── Exploration Handoff Handlers ──────────────────────────────────────────
  const handleTakeFlight = useCallback(() => {
    setInteractionMode('USER_EXPLORING');
    scrollDirectorRef.current?.pause();
    canvasBridgeRef.current?.setInteractionMode('USER_EXPLORING');
  }, []);

  const handleResumeFilm = useCallback(() => {
    setInteractionMode('RESUMING');
    canvasBridgeRef.current?.setInteractionMode('CINEMATIC_SCROLL');

    // Smoothly fly back to the active timeline camera pose
    canvasBridgeRef.current?.flyToPose(currentPose, 1200);

    setTimeout(() => {
      setInteractionMode('CINEMATIC_SCROLL');
      scrollDirectorRef.current?.resume();
    }, 1250);
  }, [currentPose]);

  // ── Scope Standard HUD to Cinematic Acts (hide once #commercial-sections enters viewport) ──
  useEffect(() => {
    const target = unpinnedContainerRef.current;
    if (!target) return;

    const updateVisibility = () => {
      const rect = target.getBoundingClientRect();
      setIsCommercialSectionVisible(rect.top <= window.innerHeight);
    };

    updateVisibility();

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (!entry) return;
          setIsCommercialSectionVisible(
            entry.isIntersecting || entry.boundingClientRect.top <= window.innerHeight
          );
        },
        { threshold: 0 }
      );
      observer.observe(target);
    }

    window.addEventListener('scroll', updateVisibility, { passive: true });
    window.addEventListener('resize', updateVisibility, { passive: true });

    return () => {
      observer?.disconnect();
      window.removeEventListener('scroll', updateVisibility);
      window.removeEventListener('resize', updateVisibility);
    };
  }, []);

  const interactionHudRef = useRef<HTMLDivElement | null>(null);
  useScrollPaddingOffset({
    bottom: {
      refs: interactionHudRef,
    },
    enabled: !isReducedMotion,
    deps: [isReducedMotion, interactionMode, isCommercialSectionVisible],
  });

  const handleWaypointSelect = useCallback((pose: CinematicCameraPose) => {
    canvasBridgeRef.current?.flyToPose(pose, 1500);
  }, []);

  return (
    <MotionConfigBridge>
    <div className="relative min-h-screen overflow-x-hidden bg-surface-950 text-white selection:bg-primary-500/30">
      {/* ── 1. Single Persistent Background WebGL Map Canvas ───────────────── */}
      {isReducedMotion || !webglAvailable ? (
        /* eslint-disable-next-line custom-rules/no-raw-fixed-overlay -- Full-bleed z-0 reduced-motion background canvas, not a modal overlay */
        <div className="fixed! inset-0 z-0 h-screen w-screen overflow-hidden opacity-40">
          <ReducedMotionFallback />
        </div>
      ) : canvasMountReady ? (
        <Suspense fallback={null}>
          <MapErrorBoundary fallbackTitle="Interactive map unavailable">
            <CinematicMapCanvas
              ref={canvasBridgeRef}
              onReady={() => setIsCanvasReady(true)}
              interactive={interactionMode === 'USER_EXPLORING'}
              className={isCanvasReady ? 'opacity-100 transition-opacity duration-1000' : 'opacity-0'}
            />
          </MapErrorBoundary>
        </Suspense>
      ) : null}

      {/* ── 2. Cinematic Atmosphere & Vignette Gradient Overlays ────────────── */}
      <div
        className="pointer-events-none fixed inset-0 z-[1]"
        aria-hidden="true"
      >
        {/* Left edge fade for typography legibility */}
        <div className="absolute inset-y-0 left-0 w-full bg-linear-to-r from-surface-950/95 via-surface-950/70 to-transparent sm:w-2/3 lg:w-1/2" />
        {/* Bottom vignette */}
        <div className="absolute inset-x-0 bottom-0 h-44 bg-linear-to-t from-surface-950/90 to-transparent" />
        {/* Top vignette — starts below header + mobile nav via --hud-top-inset */}
        <div
          style={{ top: 'var(--hud-top-inset)' }}
          className="absolute inset-x-0 h-28 bg-linear-to-b from-surface-950/70 to-transparent"
        />
      </div>

      {/* ── 3. Accessibility & Motion Controls ─────────────────────────────── */}
      <A11yManager activeActLabel={activeActLabel} onSkipLinkIntent={handleSkipLinkIntent} />

      {/* ── 4. Spatial Telemetry & Exploration HUD ──────────────────────────── */}
      {!isReducedMotion && (
        <ViewportHudShell positioning="fixed" className="z-20">
          <InteractionHUD
            currentPose={currentPose}
            activeActLabel={activeActLabel}
            progress={timelineProgress}
            mode={interactionMode}
            onTakeFlight={handleTakeFlight}
            onResumeFilm={handleResumeFilm}
            hideStandardHud={isCommercialSectionVisible}
            hudRef={interactionHudRef}
          />
        </ViewportHudShell>
      )}

      {/* ── 5. Pinned Cinematic Storyboard (Acts I–IV) ──────────────────────── */}
      <div
        ref={pinnedContainerRef}
        className="relative z-10 min-h-screen"
        aria-label="CapeWise Spatial Product Film"
      >
        <SceneOverlays
          progress={timelineProgress}
          onWaypointSelect={handleWaypointSelect}
          reduceMotion={isReducedMotion}
        />
      </div>

      {/* ── 6. Unpinned Commercial Conversion Sections (Acts V–VI) ──────────── */}
      <div
        id="commercial-sections"
        tabIndex={-1}
        ref={unpinnedContainerRef}
        className="relative z-10 border-t border-surface-50/10 bg-surface-950 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
      >
        <DeferredSection
          label="App workstations and screens"
          anchorId="app-screens-explorer"
          forceMount={activeHashTarget === 'app-screens-explorer'}
          onContentMount={handleDeferredSectionMounted}
          minHeight={COMMERCIAL_SECTION_MIN_HEIGHTS.appScreensExplorer}
          allowLookahead={hasScrolled}
        >
          <div className="px-4 sm:px-6 py-2">
            <SectionDivider label="Platform Workstations · Core Screens & GIS Suites" />
          </div>
          <AppScreensExplorer />
        </DeferredSection>

        <DeferredSection
          label="Industry solutions"
          onContentMount={handleDeferredSectionMounted}
          minHeight={COMMERCIAL_SECTION_MIN_HEIGHTS.customerSolutions}
          allowLookahead={hasScrolled}
        >
          <div className="px-4 sm:px-6 py-2">
            <SectionDivider label="Industry Solutions · Four Roles · Schematic View" />
          </div>
          <CustomerSolutionsSection />
        </DeferredSection>

        <DeferredSection
          label="Platform capabilities"
          onContentMount={handleDeferredSectionMounted}
          minHeight={COMMERCIAL_SECTION_MIN_HEIGHTS.featureCards}
          allowLookahead={hasScrolled}
        >
          <div className="px-4 sm:px-6 py-2">
            <SectionDivider label="Spatial Analysis · Esri REST + Turf.js" />
          </div>
          <FeatureCards />
        </DeferredSection>

        <DeferredSection
          label="Product capabilities matrix"
          anchorId="product-capabilities-matrix"
          forceMount={activeHashTarget === 'product-capabilities-matrix'}
          onContentMount={handleDeferredSectionMounted}
          minHeight={COMMERCIAL_SECTION_MIN_HEIGHTS.productCapabilitiesMatrix}
          allowLookahead={hasScrolled}
        >
          <div className="px-4 sm:px-6 py-2">
            <SectionDivider label="Product Specifications · CW Feature Matrix" />
          </div>
          <ProductCapabilitiesMatrix />
        </DeferredSection>

        <DeferredSection
          label="Cape Town spatial story"
          anchorId="spatial-story"
          forceMount={activeHashTarget === 'spatial-story'}
          onContentMount={handleDeferredSectionMounted}
          minHeight={COMMERCIAL_SECTION_MIN_HEIGHTS.spatialStory}
          allowLookahead={hasScrolled}
        >
          <div className="px-4 sm:px-6 py-2">
            <SectionDivider label="Cape Town Spatial Fabric · Layer by Layer" />
          </div>
          <SpatialStorySection />
        </DeferredSection>

        <DeferredSection
          label="Architecture and engineering"
          anchorId="architecture-engineering"
          forceMount={activeHashTarget === 'architecture-engineering'}
          onContentMount={handleDeferredSectionMounted}
          minHeight={COMMERCIAL_SECTION_MIN_HEIGHTS.architectureEngineering}
          allowLookahead={hasScrolled}
        >
          <div className="px-4 sm:px-6 py-2">
            <SectionDivider label="System Architecture · Geodetic Invariants & Multi-Tenancy" />
          </div>
          <ArchitectureEngineeringSection />
        </DeferredSection>

        <DeferredSection
          label="Spatial compute chain"
          onContentMount={handleDeferredSectionMounted}
          minHeight={COMMERCIAL_SECTION_MIN_HEIGHTS.spatialWorkflowStrip}
          allowLookahead={hasScrolled}
        >
          <div className="px-4 sm:px-6 py-2">
            <SectionDivider label="Spatial Compute Chain · Five Steps" />
          </div>
          <SpatialWorkflowStrip />
        </DeferredSection>

        <DeferredSection
          label="Product roadmap and backlog"
          anchorId="product-roadmap"
          forceMount={activeHashTarget === 'product-roadmap'}
          onContentMount={handleDeferredSectionMounted}
          minHeight={COMMERCIAL_SECTION_MIN_HEIGHTS.productRoadmap}
          allowLookahead={hasScrolled}
        >
          <div className="px-4 sm:px-6 py-2">
            <SectionDivider label="Release Status · Active Beta & Strategic Backlog" />
          </div>
          <ProductRoadmapSection />
        </DeferredSection>

        <DeferredSection
          label="Workspace & Access Paths"
          anchorId="pricing"
          forceMount={activeHashTarget === 'pricing'}
          onContentMount={handleDeferredSectionMounted}
          minHeight={COMMERCIAL_SECTION_MIN_HEIGHTS.pricing}
          allowLookahead={hasScrolled}
        >
          <div className="px-4 sm:px-6 py-2">
            <SectionDivider label="Workspace Access · Free Self-Service & Guest Map" />
          </div>
          <PricingSection />
        </DeferredSection>

        <DeferredSection
          label="Get started"
          onContentMount={handleDeferredSectionMounted}
          minHeight={COMMERCIAL_SECTION_MIN_HEIGHTS.cta}
          allowLookahead={hasScrolled}
        >
          <CTASection />
        </DeferredSection>
      </div>

      {/* Subtle film-grain noise overlay */}
      <div className="landing-noise" aria-hidden="true" />
    </div>
    </MotionConfigBridge>
  );
};
