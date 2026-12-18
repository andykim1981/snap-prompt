const KEYS = {
  PIN: 'snap_prompt_app_pin',
  AUTO_CONVERT: 'snap_prompt_auto_convert_on_share',
  MODE: 'snap_prompt_last_mode',
} as const;

export const storageService = {
  KEYS,
  get(key: string): string | null {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string): void {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Ignore storage quota or private mode errors
    }
  },
  remove(key: string): void {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // Ignore storage errors
    }
  },
};
