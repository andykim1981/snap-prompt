import type { RunLogEntry } from '../types';
import { storageService } from './storage';

const MAX_LOG_ENTRIES = 20;
const RUN_LOGS_KEY = storageService.KEYS.RUN_LOGS;

function createLogId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function readLogs(): RunLogEntry[] {
  const raw = storageService.get(RUN_LOGS_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, MAX_LOG_ENTRIES) as RunLogEntry[];
  } catch {
    return [];
  }
}

function writeLogs(entries: RunLogEntry[]): void {
  if (entries.length === 0) {
    storageService.remove(RUN_LOGS_KEY);
    return;
  }
  storageService.set(RUN_LOGS_KEY, JSON.stringify(entries.slice(0, MAX_LOG_ENTRIES)));
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export const runLogService = {
  list(): RunLogEntry[] {
    return readLogs();
  },
  append(input: Omit<RunLogEntry, 'id' | 'timestamp'>): RunLogEntry[] {
    const entry: RunLogEntry = {
      ...input,
      id: createLogId(),
      timestamp: Date.now(),
      // Ensure no long raw text or secrets can ever enter diagnostic logs
      loopPattern: input.loopPattern ? input.loopPattern.slice(0, 40) : null,
      errorMessage: input.errorMessage ? input.errorMessage.slice(0, 140) : null,
    };
    const next = [entry, ...readLogs()].slice(0, MAX_LOG_ENTRIES);
    writeLogs(next);
    return next;
  },
  clear(): RunLogEntry[] {
    storageService.remove(RUN_LOGS_KEY);
    return [];
  },
  formatForCopy(entries: RunLogEntry[]): string {
    return entries
      .map((item) => {
        const sec = item.durationMs ? `${(item.durationMs / 1000).toFixed(1)}s` : '-';
        const total = item.totalDurationMs ? `${(item.totalDurationMs / 1000).toFixed(1)}s` : sec;
        const tok =
          item.outputTokens !== null
            ? `out=${item.outputTokens}${item.thoughtsTokens !== null ? `/thk=${item.thoughtsTokens}` : ''}`
            : '-';
        const flags = [
          item.truncated ? 'MAX_TOKENS' : null,
          item.loopDetected ? `LOOP(${item.loopPattern ?? ''})` : null,
          item.errorCode ? `ERR:${item.errorCode}` : null,
        ]
          .filter(Boolean)
          .join(',');
        const fb =
          item.fallbacks.length > 0
            ? ` | fb=${item.fallbacks
                .map((f) =>
                  f.durationMs !== undefined
                    ? `${f.model}(${f.reason},${(f.durationMs / 1000).toFixed(1)}s)`
                    : `${f.model}(${f.reason})`,
                )
                .join('->')}`
            : '';
        return `[${formatTime(item.timestamp)}] ${item.status.toUpperCase()} img=${item.imageCount} model=${item.model ?? '-'} chars=${item.chars} time=${sec}(total=${total}) ${tok}${flags ? ` [${flags}]` : ''}${fb}`;
      })
      .join('\n');
  },
};
