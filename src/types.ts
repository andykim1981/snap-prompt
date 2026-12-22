export type ThinkingLevelName = 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH' | null;

export interface ModelConfigItem {
  id: string;
  thinking: ThinkingLevelName;
  timeoutSec: number;
  role?: string;
}

export interface ModelsConfig {
  schemaVersion: 1;
  updatedAt: string;
  deprecated: string[];
  fallbackThinking: ThinkingLevelName[];
  defaultOrder: ModelConfigItem[];
}

export type ModelEventOutcome =
  | 'ok'
  | '401'
  | '403'
  | '404'
  | '400'
  | '429'
  | '500'
  | '503'
  | 'timeout'
  | 'network'
  | 'loop';

export interface ModelExecutionEvent {
  model: string;
  outcome: ModelEventOutcome;
  isDailyQuota?: boolean;
}

export interface PreparedImage {
  id: string;
  name: string;
  mimeType: 'image/jpeg';
  data: string; // raw base64 without data: prefix
  previewUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
}

export interface FallbackTraceItem {
  model: string;
  reason: string;
  durationMs?: number;
}

export interface ConvertSuccessResponse {
  text: string;
  model: string;
  truncated?: boolean;
  loopDetected?: boolean;
  loopPattern?: string | null;
  durationMs?: number;
  totalDurationMs?: number;
  outputTokens?: number | null;
  thoughtsTokens?: number | null;
  fallbacks?: FallbackTraceItem[];
  modelEvents?: ModelExecutionEvent[];
}

export interface RunLogEntry {
  id: string;
  timestamp: number;
  status: 'ok' | 'warn' | 'error';
  imageCount: number;
  model: string | null;
  chars: number;
  durationMs: number | null;
  totalDurationMs: number | null;
  outputTokens: number | null;
  thoughtsTokens: number | null;
  truncated: boolean;
  loopDetected: boolean;
  loopPattern?: string | null;
  fallbacks: FallbackTraceItem[];
  errorCode?: string | null;
  errorMessage?: string | null;
}

export interface ConvertErrorResponse {
  error: string;
  message: string;
  modelEvents?: ModelExecutionEvent[];
  fallbacks?: FallbackTraceItem[];
}

export type ToastTone = 'default' | 'success' | 'error';

export interface ToastMessage {
  id: number;
  text: string;
  tone: ToastTone;
}
