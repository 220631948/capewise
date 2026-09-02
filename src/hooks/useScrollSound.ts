/**
 * ============================================================
 * FILE: src/hooks/useScrollSound.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's hooks layer, contributing to overall system architecture.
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
 * FILE: src/hooks/useScrollSound.ts
 * PURPOSE:
 *   Plays short oscillator ticks as the user scrolls the page, using the Web
 *   Audio API and Framer Motion's scroll tracking.
 *   Emits a tick roughly every 50px of scroll for subtle scroll feedback.
 *
 * RESPONSIBILITIES:
 *   - Track scroll position via motion's useScroll
 *   - Synthesize and play a short sine tick via AudioContext
 *   - Ignore audio errors and browser autoplay restrictions
 *
 * ARCHITECTURE ROLE:
 *   UI enhancement hook for scroll-sound feedback on marketing/landing pages.
 *
 * KEY ELEMENTS:
 *   - useScrollSound()
 *   - playTick(frequency?, volume?, duration?)
 *
 * DEPENDENCIES:
 *   - react (useRef)
 *   - motion/react (useScroll, useMotionValueEvent)
 *
 * DATA FLOW:
 *   Input:
 *     page scroll position
 *   Output:
 *     Web Audio oscillator ticks; exposes playTick for manual triggering
 *
 * CHANGE NOTES:
 *   - AudioContext is created lazily on first tick
 *   - Audio errors are silently swallowed
 *
 * AI AGENT NOTES:
 *   - Browsers require a user gesture before audio is audible.
 * ============================================================
 */
import { useRef } from 'react';
import { useScroll, useMotionValueEvent } from 'motion/react';

export const useScrollSound = () => {
  const audioContextRef = useRef<AudioContext | null>(null);
  const { scrollY } = useScroll();

  const playTick = (frequency = 800, volume = 0.05, duration = 0.02) => {
    try {
      if (!audioContextRef.current) {
        audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
      }
      
      const ctx = audioContextRef.current;
      if (ctx.state === 'suspended') {
        ctx.resume();
      }

      const osc = ctx.createOscillator();
      const gainNode = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(frequency, ctx.currentTime);

      gainNode.gain.setValueAtTime(volume, ctx.currentTime);
      gainNode.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);

      osc.connect(gainNode);
      gainNode.connect(ctx.destination);

      osc.start();
      osc.stop(ctx.currentTime + duration);
    } catch (e) {
      // Ignore audio errors during scroll
    }
  };

  const lastScrollY = useRef(0);
  
  useMotionValueEvent(scrollY, "change", (latest) => {
    const delta = Math.abs(latest - lastScrollY.current);
    if (delta > 50) { // Play sound every 50px of scroll
      playTick(600, 0.03, 0.015);
      lastScrollY.current = latest;
    }
  });

  return { playTick };
};
