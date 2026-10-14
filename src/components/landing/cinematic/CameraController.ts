/**
 * ============================================================
 * FILE: src/components/landing/cinematic/CameraController.ts
 * PURPOSE:
 *   High-performance camera interpolator and MapLibre driver for
 *   the CapeWise Cinematic Geospatial Transformation.
 *
 * RESPONSIBILITIES:
 *   - Calculate lerped camera coordinates from normalized progress t in [0, 1]
 *   - Handle shortest-angular-path interpolation for camera bearing
 *   - Apply cubic smoothstep easing to avoid velocity jerks at keyframe nodes
 *   - Mutate MapLibre camera directly via jumpTo() for 60 FPS performance
 *   - Resolve active layer visibility set based on timeline progress
 *
 * ARCHITECTURE ROLE:
 *   Consumed by ScrollDirector (driven by GSAP ScrollTrigger ticks) and
 *   CinematicMapCanvas. Operates outside React render lifecycle.
 *
 * INVARIANTS:
 *   - Bearing angular delta wrapped to [-180, 180] degrees
 *   - Pitch clamped between 0 and 60 degrees
 *   - Coordinates guarded against NaN and Null-Island
 * ============================================================
 */

import type * as maplibregl from 'maplibre-gl';
import type { CinematicCameraPose, CinematicKeyframe, CinematicLayerState } from './cinematicTypes';
import { CINEMATIC_KEYFRAMES } from './cinematicKeyframes';

/**
 * Shortest angular path lerp for camera bearing (handles wrap-around at +-180 deg)
 */
function lerpAngle(fromDeg: number, toDeg: number, t: number): number {
  let diff = (toDeg - fromDeg) % 360;
  if (diff > 180) diff -= 360;
  if (diff < -180) diff += 360;
  return fromDeg + diff * t;
}

/**
 * Cubic smoothstep easing
 */
function smoothstep(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return clamped * clamped * (3 - 2 * clamped);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export interface InterpolatedTimelineState {
  pose: CinematicCameraPose;
  layers: Partial<CinematicLayerState>;
  activeKeyframe: CinematicKeyframe;
  progress: number;
}

export class CameraController {
  private keyframes: readonly CinematicKeyframe[];

  constructor(customKeyframes?: readonly CinematicKeyframe[]) {
    this.keyframes = customKeyframes ?? CINEMATIC_KEYFRAMES;
  }

  /**
   * Calculate interpolated camera pose and layer states for progress t in [0, 1]
   */
  public interpolate(progress: number): InterpolatedTimelineState {
    const p = Math.max(0, Math.min(1, progress));
    const kfs = this.keyframes;

    if (p <= kfs[0].progress) {
      return {
        pose: { ...kfs[0].camera },
        layers: { ...kfs[0].layers },
        activeKeyframe: kfs[0],
        progress: p,
      };
    }

    if (p >= kfs[kfs.length - 1].progress) {
      const last = kfs[kfs.length - 1];
      return {
        pose: { ...last.camera },
        layers: { ...last.layers },
        activeKeyframe: last,
        progress: p,
      };
    }

    // Find bounding keyframe interval
    let idx = 0;
    while (idx < kfs.length - 1 && kfs[idx + 1].progress < p) {
      idx++;
    }

    const kA = kfs[idx];
    const kB = kfs[idx + 1];
    const span = kB.progress - kA.progress;
    const rawU = span > 0 ? (p - kA.progress) / span : 0;
    const u = smoothstep(rawU);

    const pose: CinematicCameraPose = {
      lng: lerp(kA.camera.lng, kB.camera.lng, u),
      lat: lerp(kA.camera.lat, kB.camera.lat, u),
      zoom: lerp(kA.camera.zoom, kB.camera.zoom, u),
      pitch: Math.min(60, Math.max(0, lerp(kA.camera.pitch, kB.camera.pitch, u))),
      bearing: lerpAngle(kA.camera.bearing, kB.camera.bearing, u),
      exaggeration: lerp(
        kA.camera.exaggeration ?? 1.25,
        kB.camera.exaggeration ?? 1.25,
        u
      ),
    };

    // Layer states: transition threshold at midpoint u >= 0.5
    const layers = u >= 0.5 ? { ...kB.layers } : { ...kA.layers };

    return {
      pose,
      layers,
      activeKeyframe: u >= 0.5 ? kB : kA,
      progress: p,
    };
  }

  /**
   * Directly mutate MapLibre map camera without triggering React reconciliation
   */
  public applyPose(map: maplibregl.Map, pose: CinematicCameraPose): void {
    if (!map || typeof map.jumpTo !== 'function') return;

    // Validate coordinates
    if (
      isNaN(pose.lng) ||
      isNaN(pose.lat) ||
      (pose.lng === 0 && pose.lat === 0)
    ) {
      return;
    }

    map.jumpTo({
      center: [pose.lng, pose.lat],
      zoom: pose.zoom,
      pitch: Math.min(60, Math.max(0, pose.pitch)),
      bearing: pose.bearing,
    });
  }
}
