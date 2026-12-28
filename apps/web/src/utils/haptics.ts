/**
 * Lightweight haptic feedback helper.
 * Uses `navigator.vibrate` (safe no-op when unsupported or blocked).
 * Works cleanly in modern Android browsers and Capacitor WebView.
 */

type HapticPattern = 'tap' | 'dice' | 'success' | 'warning' | 'error';

const PATTERNS: Record<HapticPattern, number | number[]> = {
  tap: 12,
  dice: [18, 28, 22, 24, 30],
  success: [16, 40, 24],
  warning: [35, 30, 35],
  error: [50, 40, 50],
};

export function triggerHaptic(pattern: HapticPattern = 'tap'): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(PATTERNS[pattern]);
    }
  } catch {
    // Safely ignore if blocked by browser policy or unsupported runtime
  }
}
