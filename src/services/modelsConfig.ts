import type {
  FallbackTraceItem,
  ModelConfigItem,
  ModelExecutionEvent,
  ModelsConfig,
  ThinkingLevelName,
} from '../types';
import { storageService } from './storage';

export const MODELS_CONFIG_KEY = storageService.KEYS.MODELS_CONFIG;
export const MODEL_HEALTH_KEY = storageService.KEYS.MODEL_HEALTH;

export const CONFIG_TTL_MS = 24 * 60 * 60 * 1000;
export const REMOTE_FETCH_TIMEOUT_MS = 3_000;
export const QUARANTINE_404_MS = 7 * 24 * 60 * 60 * 1000;
export const COOLDOWN_429_RPM_MS = 60 * 1000;
export const COOLDOWN_TRANSIENT_MS = 180 * 1000;

const MIN_TIMEOUT_SEC = 5;
const MAX_TIMEOUT_SEC = 120;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

const VALID_THINKING_VALUES = new Set<ThinkingLevelName>([
  'MINIMAL',
  'LOW',
  'MEDIUM',
  'HIGH',
  null,
]);

export const BUILTIN_MODELS_CONFIG: ModelsConfig = {
  schemaVersion: 1,
  updatedAt: '2026-12-22',
  deprecated: [],
  fallbackThinking: ['LOW', null],
  defaultOrder: [
    {
      id: 'gemini-helium',
      thinking: 'MINIMAL',
      timeoutSec: 25,
      role: '최고 정밀도·최소 지연',
    },
    {
      id: 'gemini-3.8-flash',
      thinking: 'LOW',
      timeoutSec: 35,
      role: '고속·고정밀 주력 Flash',
    },
    {
      id: 'gemini-3.6-flash',
      thinking: 'LOW',
      timeoutSec: 45,
      role: '여러 장·긴 텍스트 안정 완주',
    },
    {
      id: 'gemini-3.5-flash-lite',
      thinking: 'MEDIUM',
      timeoutSec: 60,
      role: '초고속·정확도 균형 보강',
    },
  ],
};

interface CachedModelsEntry {
  fetchedAt: number;
  config: ModelsConfig;
}

export type HealthKind = '404' | '429-rpm' | '429-rpd' | 'transient';

export interface ModelHealthEntry {
  until: number;
  reason: string;
  kind: HealthKind;
  configUpdatedAt?: string;
}

export type ModelHealthMap = Record<string, ModelHealthEntry>;

export interface StorageAdapter {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

export interface ExecutionPlan {
  activeModels: ModelConfigItem[];
  skippedFallbacks: FallbackTraceItem[];
  fallbackThinking: ThinkingLevelName[];
  configUpdatedAt: string;
}

function isValidThinking(value: unknown): value is ThinkingLevelName {
  return value === null || (typeof value === 'string' && VALID_THINKING_VALUES.has(value as ThinkingLevelName));
}

function clampTimeoutSec(value: number): number {
  return Math.min(MAX_TIMEOUT_SEC, Math.max(MIN_TIMEOUT_SEC, Math.round(value)));
}

export function validateModelsConfig(raw: unknown): ModelsConfig | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }

  const record = raw as Record<string, unknown>;
  if (record.schemaVersion !== 1) {
    return null;
  }

  if (!Array.isArray(record.defaultOrder) || record.defaultOrder.length === 0) {
    return null;
  }

  const seenIds = new Set<string>();
  const defaultOrder: ModelConfigItem[] = [];

  for (const item of record.defaultOrder) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return null;
    }
    const candidate = item as Record<string, unknown>;
    if (typeof candidate.id !== 'string') {
      return null;
    }
    const id = candidate.id.trim();
    if (!id || id.length > 100 || !/^[a-zA-Z0-9._-]+$/.test(id)) {
      return null;
    }
    if (typeof candidate.timeoutSec !== 'number' || !Number.isFinite(candidate.timeoutSec)) {
      return null;
    }
    if (!isValidThinking(candidate.thinking)) {
      return null;
    }

    if (seenIds.has(id)) {
      continue;
    }
    seenIds.add(id);

    defaultOrder.push({
      id,
      thinking: candidate.thinking,
      timeoutSec: clampTimeoutSec(candidate.timeoutSec),
      role: typeof candidate.role === 'string' ? candidate.role.trim().slice(0, 80) : undefined,
    });
  }

  if (defaultOrder.length === 0) {
    return null;
  }

  let deprecated: string[] = [];
  if (record.deprecated !== undefined) {
    if (!Array.isArray(record.deprecated)) {
      return null;
    }
    const depSet = new Set<string>();
    for (const item of record.deprecated) {
      if (typeof item !== 'string') {
        return null;
      }
      const trimmed = item.trim();
      if (trimmed) depSet.add(trimmed);
    }
    deprecated = Array.from(depSet);
  }

  let fallbackThinking: ThinkingLevelName[] = ['LOW', null];
  if (record.fallbackThinking !== undefined) {
    if (!Array.isArray(record.fallbackThinking)) {
      return null;
    }
    const deduped: ThinkingLevelName[] = [];
    for (const item of record.fallbackThinking) {
      if (!isValidThinking(item)) {
        return null;
      }
      if (!deduped.includes(item)) {
        deduped.push(item);
      }
    }
    fallbackThinking = deduped;
  }

  const updatedAt =
    typeof record.updatedAt === 'string' ? record.updatedAt.trim().slice(0, 40) : '';

  return {
    schemaVersion: 1,
    updatedAt,
    deprecated,
    fallbackThinking,
    defaultOrder,
  };
}

export function getNextKst17Timestamp(nowMs: number = Date.now()): number {
  const kstNow = new Date(nowMs + KST_OFFSET_MS);
  const targetKst = Date.UTC(
    kstNow.getUTCFullYear(),
    kstNow.getUTCMonth(),
    kstNow.getUTCDate(),
    17,
    0,
    0,
    0,
  );
  const nextTargetKst = targetKst <= nowMs + KST_OFFSET_MS ? targetKst + 24 * 60 * 60 * 1000 : targetKst;
  return nextTargetKst - KST_OFFSET_MS;
}

function readCachedConfigEntry(storage: StorageAdapter): CachedModelsEntry | null {
  const raw = storage.get(MODELS_CONFIG_KEY);
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as Partial<CachedModelsEntry>;
    if (typeof parsed.fetchedAt !== 'number' || !Number.isFinite(parsed.fetchedAt)) {
      return null;
    }
    const validConfig = validateModelsConfig(parsed.config);
    if (!validConfig) {
      return null;
    }
    return { fetchedAt: parsed.fetchedAt, config: validConfig };
  } catch {
    return null;
  }
}

export function readModelHealth(
  storage: StorageAdapter = storageService,
  nowMs: number = Date.now(),
  configUpdatedAt?: string,
): ModelHealthMap {
  const raw = storage.get(MODEL_HEALTH_KEY);
  if (!raw) return {};

  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }

    const active: ModelHealthMap = {};
    let mutated = false;

    for (const [modelId, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        mutated = true;
        continue;
      }
      const entry = value as Partial<ModelHealthEntry>;
      if (
        typeof entry.until !== 'number' ||
        !Number.isFinite(entry.until) ||
        typeof entry.reason !== 'string' ||
        (entry.kind !== '404' &&
          entry.kind !== '429-rpm' &&
          entry.kind !== '429-rpd' &&
          entry.kind !== 'transient')
      ) {
        mutated = true;
        continue;
      }

      if (entry.until <= nowMs) {
        mutated = true;
        continue;
      }

      if (
        entry.kind === '404' &&
        configUpdatedAt &&
        entry.configUpdatedAt &&
        entry.configUpdatedAt !== configUpdatedAt
      ) {
        mutated = true;
        continue;
      }

      active[modelId] = {
        until: entry.until,
        reason: entry.reason.slice(0, 32),
        kind: entry.kind,
        ...(entry.configUpdatedAt ? { configUpdatedAt: entry.configUpdatedAt } : {}),
      };
    }

    if (mutated) {
      writeModelHealth(active, storage);
    }

    return active;
  } catch {
    return {};
  }
}

function writeModelHealth(health: ModelHealthMap, storage: StorageAdapter = storageService): void {
  const keys = Object.keys(health);
  if (keys.length === 0) {
    storage.remove(MODEL_HEALTH_KEY);
    return;
  }
  storage.set(MODEL_HEALTH_KEY, JSON.stringify(health));
}

async function fetchRemoteModelsConfig(
  fetchFn: typeof fetch,
  timeoutMs: number,
): Promise<ModelsConfig | null> {
  const controller = new AbortController();
  let timerId: ReturnType<typeof setTimeout> | undefined;

  try {
    timerId = setTimeout(() => controller.abort(), timeoutMs);
    const response = await fetchFn('/models.json', {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });

    if (!response.ok) {
      return null;
    }

    const parsed: unknown = await response.json();
    return validateModelsConfig(parsed);
  } catch {
    return null;
  } finally {
    if (timerId !== undefined) {
      clearTimeout(timerId);
    }
  }
}

let inFlightConfigLoad: Promise<ModelsConfig> | null = null;
let pending404Refresh = false;

export async function loadModelsConfig(options?: {
  forceRemote?: boolean;
  nowMs?: number;
  storage?: StorageAdapter;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}): Promise<ModelsConfig> {
  const storage = options?.storage ?? storageService;
  const nowMs = options?.nowMs ?? Date.now();
  const forceRemote = options?.forceRemote ?? false;
  const cached = readCachedConfigEntry(storage);

  if (!forceRemote && !pending404Refresh && cached && nowMs - cached.fetchedAt < CONFIG_TTL_MS) {
    return cached.config;
  }

  const fetchFn = options?.fetchFn ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = options?.timeoutMs ?? REMOTE_FETCH_TIMEOUT_MS;
  const remote = await fetchRemoteModelsConfig(fetchFn, timeoutMs);

  if (remote) {
    pending404Refresh = false;
    storage.set(
      MODELS_CONFIG_KEY,
      JSON.stringify({
        fetchedAt: nowMs,
        config: remote,
      } satisfies CachedModelsEntry),
    );
    // Clear 404 quarantines if models.json updatedAt changed
    readModelHealth(storage, nowMs, remote.updatedAt);
    return remote;
  }

  // Never overwrite valid cache on network/schema failure
  return cached?.config ?? BUILTIN_MODELS_CONFIG;
}

export function buildExecutionPlan(
  config: ModelsConfig,
  options?: { nowMs?: number; storage?: StorageAdapter },
): ExecutionPlan {
  const nowMs = options?.nowMs ?? Date.now();
  const storage = options?.storage ?? storageService;
  const deprecatedSet = new Set(config.deprecated);
  const health = readModelHealth(storage, nowMs, config.updatedAt);

  const activeModels: ModelConfigItem[] = [];
  const skippedFallbacks: FallbackTraceItem[] = [];
  const cooledDown: Array<{ item: ModelConfigItem; until: number; reason: string }> = [];

  for (const item of config.defaultOrder) {
    if (deprecatedSet.has(item.id)) {
      skippedFallbacks.push({ model: item.id, reason: '스킵:deprecated' });
      continue;
    }

    const status = health[item.id];
    if (status && status.until > nowMs) {
      if (status.kind === '404') {
        skippedFallbacks.push({ model: item.id, reason: '스킵:404' });
        continue;
      }
      cooledDown.push({ item, until: status.until, reason: status.reason });
      skippedFallbacks.push({ model: item.id, reason: `스킵:${status.reason}` });
      continue;
    }

    activeModels.push(item);
  }

  // Deadlock prevention: if every non-deprecated/non-404 model is cooling down, force-try the earliest-expiring one
  if (activeModels.length === 0 && cooledDown.length > 0) {
    cooledDown.sort((a, b) => a.until - b.until);
    const earliest = cooledDown[0];
    activeModels.push(earliest.item);
    const skipIdx = skippedFallbacks.findIndex((entry) => entry.model === earliest.item.id);
    if (skipIdx >= 0) {
      skippedFallbacks.splice(skipIdx, 1);
    }
  }

  return {
    activeModels,
    skippedFallbacks,
    fallbackThinking: config.fallbackThinking,
    configUpdatedAt: config.updatedAt,
  };
}

export function recordModelEvents(
  events: ModelExecutionEvent[],
  configUpdatedAt: string,
  options?: { nowMs?: number; storage?: StorageAdapter },
): { needsConfigRefresh: boolean } {
  if (events.length === 0) {
    return { needsConfigRefresh: false };
  }

  const nowMs = options?.nowMs ?? Date.now();
  const storage = options?.storage ?? storageService;
  const health = readModelHealth(storage, nowMs, configUpdatedAt);
  let needsConfigRefresh = false;

  for (const event of events) {
    if (!event.model) continue;

    switch (event.outcome) {
      case 'ok':
        delete health[event.model];
        break;
      case '404':
        health[event.model] = {
          until: nowMs + QUARANTINE_404_MS,
          reason: '404',
          kind: '404',
          configUpdatedAt,
        };
        needsConfigRefresh = true;
        pending404Refresh = true;
        break;
      case '429':
        health[event.model] = event.isDailyQuota
          ? {
              until: getNextKst17Timestamp(nowMs),
              reason: '429-rpd',
              kind: '429-rpd',
            }
          : {
              until: nowMs + COOLDOWN_429_RPM_MS,
              reason: '429',
              kind: '429-rpm',
            };
        break;
      case '503':
      case '500':
      case 'timeout':
      case 'network':
        health[event.model] = {
          until: nowMs + COOLDOWN_TRANSIENT_MS,
          reason: event.outcome,
          kind: 'transient',
        };
        break;
      case '401':
      case '403':
      case '400':
      case 'loop':
        // Auth/key errors abort immediately; parameter/loop events do not quarantine the model
        break;
    }
  }

  writeModelHealth(health, storage);
  return { needsConfigRefresh };
}

export const modelsConfigService = {
  warmup(): Promise<ModelsConfig> {
    if (!inFlightConfigLoad) {
      inFlightConfigLoad = loadModelsConfig().finally(() => {
        inFlightConfigLoad = null;
      });
    }
    return inFlightConfigLoad;
  },
  getConfig(forceRemote = false): Promise<ModelsConfig> {
    return loadModelsConfig({ forceRemote });
  },
  refreshInBackground(): void {
    void loadModelsConfig({ forceRemote: true }).catch(() => undefined);
  },
  buildExecutionPlan,
  recordModelEvents,
};
