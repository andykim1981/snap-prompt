const KEYS = {
  PIN: 'snap_prompt_app_pin',
  AUTO_CONVERT: 'snap_prompt_auto_convert_on_share',
  MODELS_CONFIG: 'snap_prompt_models_cfg_v1',
  MODEL_HEALTH: 'snap_prompt_model_health_v1',
  RUN_LOGS: 'snap_prompt_run_logs_v1',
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
