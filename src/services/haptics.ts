function vibrate(pattern: number | number[]): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore unsupported environments
  }
}

export const hapticsService = {
  tap(): void {
    vibrate(10);
  },
  confirm(): void {
    vibrate([12, 30, 18]);
  },
  error(): void {
    vibrate([24, 36, 24]);
  },
};
