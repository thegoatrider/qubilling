export type HapticKind = 'tap' | 'success' | 'warning';

const HAPTIC_PATTERNS: Record<HapticKind, number | number[]> = {
  tap: 10,
  success: [15, 30, 18],
  warning: [25, 40, 25],
};

/**
 * Triggers device haptic feedback via the Web Vibration API when supported.
 * Safely no-ops on desktop browsers and iOS Safari where navigator.vibrate is unavailable.
 */
export function triggerHaptic(kind: HapticKind = 'tap'): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(HAPTIC_PATTERNS[kind]);
    }
  } catch {
    // Ignore vibration errors in restricted contexts
  }
}

/**
 * Installs delegated pointerdown + touchstart listeners so every touch/tap
 * anywhere in the app provides immediate tactile feedback.
 */
export function installGlobalClickHaptics(): () => void {
  if (typeof document === 'undefined') return () => {};

  let lastTriggerAt = 0;

  const fireTap = (target: EventTarget | null) => {
    const el = target as HTMLElement | null;
    if (el && (el as HTMLButtonElement).disabled) return;
    const now = Date.now();
    // Deduplicate touchstart + pointerdown firing for the same physical touch
    if (now - lastTriggerAt < 40) return;
    lastTriggerAt = now;
    triggerHaptic('tap');
  };

  const handlePointerDown = (event: PointerEvent) => {
    fireTap(event.target);
  };

  const handleTouchStart = (event: TouchEvent) => {
    fireTap(event.target);
  };

  document.addEventListener('pointerdown', handlePointerDown, { passive: true, capture: true });
  document.addEventListener('touchstart', handleTouchStart, { passive: true, capture: true });
  return () => {
    document.removeEventListener('pointerdown', handlePointerDown, { capture: true });
    document.removeEventListener('touchstart', handleTouchStart, { capture: true });
  };
}
