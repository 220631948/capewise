/**
 * ============================================================
 * FILE: src/components/landing/cinematic/ScrollDirector.ts
 * PURPOSE:
 *   GSAP ScrollTrigger coordinator for the CapeWise Cinematic
 *   Geospatial Landing Page Transformation.
 *
 * RESPONSIBILITIES:
 *   - Orchestrate native window scroll mapping to normalized progress t in [0, 1]
 *   - Manage pin lifecycle for cinematic Acts I–IV (virtual scroll height 350vh)
 *   - Scrub camera pose and layer states via CameraController
 *   - Support smooth release at progress ~0.75 for commercial document flow (Acts V–VI)
 *   - Allow pausing/resuming during inline user exploration mode
 *   - Clean up ScrollTrigger instances on component disposal
 *
 * ARCHITECTURE ROLE:
 *   Instantiated by Landing.tsx or CinematicSectionWrapper to drive
 *   CinematicMapCanvas outside React's render loop.
 *
 * INVARIANTS:
 *   - Native scrolling is NEVER hijacked (no wheel.preventDefault)
 *   - Progress mapping is strictly reversible and monotonic
 *   - All ScrollTriggers safely killed on destroy()
 * ============================================================
 */

import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import type { CameraController, InterpolatedTimelineState } from './CameraController';
import type { CinematicCanvasBridge, CinematicKeyframe } from './cinematicTypes';

gsap.registerPlugin(ScrollTrigger);

export interface ScrollDirectorOptions {
  pinnedContainer: HTMLElement;
  unpinnedContainer?: HTMLElement;
  cameraController: CameraController;
  canvasBridge: CinematicCanvasBridge;
  onProgress?: (progress: number, state: InterpolatedTimelineState) => void;
  onActChange?: (actId: string, keyframe: CinematicKeyframe) => void;
}

export class ScrollDirector {
  private pinnedTrigger: ScrollTrigger | null = null;
  private unpinnedTrigger: ScrollTrigger | null = null;
  private activeActId: string = '';
  private isPaused: boolean = false;
  private options: ScrollDirectorOptions;

  constructor(options: ScrollDirectorOptions) {
    this.options = options;
    this.init();
  }

  private init(): void {
    const {
      pinnedContainer,
      unpinnedContainer,
      cameraController,
      canvasBridge,
      onProgress,
      onActChange,
    } = this.options;

    if (typeof window === 'undefined') return;

    // ── 1. Pinned Cinematic Section (Acts I–IV, progress 0.00 to 0.75) ─────
    this.pinnedTrigger = ScrollTrigger.create({
      trigger: pinnedContainer,
      start: 'top top',
      end: '+=350%',
      pin: true,
      pinSpacing: true,
      scrub: 1.0, // 1s smooth damping
      invalidateOnRefresh: true,
      onUpdate: (self) => {
        if (this.isPaused) return;

        // Maps pinned range [0, 1] to timeline [0.00, 0.75]
        const timelineProgress = self.progress * 0.75;
        const state = cameraController.interpolate(timelineProgress);

        canvasBridge.jumpToPose(state.pose);
        canvasBridge.setLayerState(state.layers);
        onProgress?.(timelineProgress, state);

        if (state.activeKeyframe.actId !== this.activeActId) {
          this.activeActId = state.activeKeyframe.actId;
          onActChange?.(this.activeActId, state.activeKeyframe);
        }
      },
    });

    // ── 2. Unpinned Commercial Section (Acts V–VI, progress 0.75 to 1.00) ───
    if (unpinnedContainer) {
      this.unpinnedTrigger = ScrollTrigger.create({
        trigger: unpinnedContainer,
        start: 'top bottom',
        end: 'bottom bottom',
        scrub: 1.0,
        invalidateOnRefresh: true,
        onUpdate: (self) => {
          if (this.isPaused) return;

          // Maps unpinned range [0, 1] to timeline [0.75, 1.00]
          const timelineProgress = 0.75 + self.progress * 0.25;
          const state = cameraController.interpolate(timelineProgress);

          canvasBridge.jumpToPose(state.pose);
          canvasBridge.setLayerState(state.layers);
          onProgress?.(timelineProgress, state);

          if (state.activeKeyframe.actId !== this.activeActId) {
            this.activeActId = state.activeKeyframe.actId;
            onActChange?.(this.activeActId, state.activeKeyframe);
          }
        },
      });
    }
  }

  /**
   * Temporarily pause ScrollTrigger scrubbing during user free exploration
   */
  public pause(): void {
    this.isPaused = true;
  }

  /**
   * Resume ScrollTrigger scrubbing after user exploration
   */
  public resume(): void {
    this.isPaused = false;
    this.pinnedTrigger?.refresh();
    this.unpinnedTrigger?.refresh();
  }

  /**
   * Recompute trigger positions on viewport resize
   */
  public refresh(): void {
    ScrollTrigger.refresh();
  }

  /**
   * Cleanup all GSAP ScrollTrigger instances
   */
  public destroy(): void {
    this.pinnedTrigger?.kill();
    this.unpinnedTrigger?.kill();
    this.pinnedTrigger = null;
    this.unpinnedTrigger = null;
  }
}
