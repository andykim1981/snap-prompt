import { GoogleGenAI, ThinkingLevel, type Part } from '@google/genai';

interface Env {
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  APP_PIN?: string;
}

interface ImageInput {
  mimeType: string;
  data: string;
}

export type ThinkingName = 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH' | null;

export interface ModelCandidate {
  model: string;
  thinking: ThinkingName;
  timeoutMs: number;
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

export interface FallbackTraceItem {
  model: string;
  reason: string;
  durationMs?: number;
}

export interface GenerateOutput {
  text: string;
  truncated: boolean;
  loopDetected: boolean;
  loopPattern: string | null;
  outputTokens: number | null;
  thoughtsTokens: number | null;
}

export interface RepetitionLoopResult {
  detected: boolean;
  patternPreview: string;
  repeatCount: number;
  trimmedText: string;
}

interface ConvertRequestBody {
  images?: unknown;
  extraPrompt?: unknown;
  models?: unknown;
  fallbackThinking?: unknown;
}

const DEFAULT_MODEL_CHAIN: readonly ModelCandidate[] = [
  { model: 'gemini-helium', thinking: 'MINIMAL', timeoutMs: 25_000 },
  { model: 'gemini-3.8-flash', thinking: 'LOW', timeoutMs: 35_000 },
  { model: 'gemini-3.6-flash', thinking: 'LOW', timeoutMs: 45_000 },
  { model: 'gemini-3.5-flash-lite', thinking: 'MEDIUM', timeoutMs: 60_000 },
];

const DEFAULT_FALLBACK_THINKING: readonly ThinkingName[] = ['LOW', null];
const FALLBACK_FINAL_RETRIES = 2;
export const MAX_OUTPUT_TOKENS = 16_384;
const MAX_IMAGES = 10;
const MAX_MODELS_IN_PLAN = 10;
const MIN_TIMEOUT_SEC = 5;
const MAX_TIMEOUT_SEC = 120;
const MAX_BASE64_LENGTH = 10 * 1024 * 1024; // ~7.5MB per resized image safety cap

const THINKING_ENUM_MAP: Record<Exclude<ThinkingName, null>, ThinkingLevel> = {
  MINIMAL: ThinkingLevel.MINIMAL,
  LOW: ThinkingLevel.LOW,
  MEDIUM: ThinkingLevel.MEDIUM,
  HIGH: ThinkingLevel.HIGH,
};

const SYSTEM_INSTRUCTION = [
  '당신은 원격지에서 복사·붙여넣기가 불가능한 화면(코드, 터미널, 오류 로그, 설정창, 문서, 표, UI)을 사진으로 받아 한 글자도 누락 없이 그대로 옮겨 적는 고정밀 전수 전사(Verbatim OCR) 변환기입니다.',
  '',
  '절대 준수 규칙 (생략·요약 금지):',
  '1. 요약, 발췌, 해설, 평가, 조언, 인사말, 맺음말, 마크다운 코드펜스(```)를 절대 출력하지 마십시오.',
  '2. "...", "등", "일부", "주요 항목", "이하 생략", "생략됨" 같은 축약 표현을 절대 사용하지 마십시오.',
  '3. 이미지에 보이는 모든 텍스트, 코드, 들여쓰기, 공백 구조, 기호, 줄번호, 경로, 파일명, 영숫자 ID, 해시, IP, 포트, 오류 문구, 표의 모든 행과 열을 위에서 아래로 한 줄도 빠짐없이 보이는 그대로 전사하십시오.',
  '4. 여러 장의 이미지가 연속 스크롤 캡처인 경우 겹치는 경계 줄만 1회로 자연스럽게 잇고, 겹치지 않는 내용은 단 한 줄도 누락하지 마십시오.',
  '5. 절대 추측하거나 오타를 임의로 보정하지 마십시오. 흐리거나 가려져 확신할 수 없는 글자만 [판독 불가], 화면 밖으로 잘린 부분만 [화면 잘림]으로 표기하십시오.',
  '',
  '출력 형식 (플레인 텍스트):',
  '- 기본: [원문 전사] 제목 아래에 화면 원문을 100% 그대로 출력하십시오.',
  '- 사용자가 추가 요청을 입력한 경우에만 맨 아래에 빈 줄 후 [요청 사항] 섹션을 추가해 추가 요청을 그대로 적으십시오.',
].join('\n');

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function timingSafeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const bufA = encoder.encode(a);
  const bufB = encoder.encode(b);
  const maxLen = Math.max(bufA.length, bufB.length);
  let diff = bufA.length ^ bufB.length;
  for (let i = 0; i < maxLen; i += 1) {
    diff |= (bufA[i] ?? 0) ^ (bufB[i] ?? 0);
  }
  return diff === 0;
}

function isThinkingName(value: unknown): value is ThinkingName {
  return (
    value === null ||
    value === 'MINIMAL' ||
    value === 'LOW' ||
    value === 'MEDIUM' ||
    value === 'HIGH'
  );
}

function hasMeaningfulChars(pattern: string): boolean {
  const compact = pattern.replace(/\s+/g, '');
  if (compact.length < 3) return false;
  // Exclude decorative divider runs like "--------" or "========"
  return new Set(compact).size >= 2;
}

/**
 * Detects runaway consecutive repetition loops at the tail of streaming text.
 * Runs in O(tail) over the trailing 2048 chars with strict thresholds to avoid false positives on code/tables.
 */
export function detectRepetitionLoop(text: string): RepetitionLoopResult | null {
  if (text.length < 80) {
    return null;
  }

  const tail = text.slice(-2048);
  const tailLen = tail.length;

  // 1. Consecutive identical non-trivial line loop (>= 8 identical lines >= 10 chars)
  const lines = tail.split(/\r?\n/);
  if (lines.length >= 9) {
    const endIdx = lines[lines.length - 1].trim() === '' ? lines.length - 2 : lines.length - 1;
    if (endIdx >= 7) {
      const targetLine = lines[endIdx].trim();
      if (targetLine.length >= 10 && hasMeaningfulChars(targetLine)) {
        let sameCount = 1;
        for (let i = endIdx - 1; i >= 0; i -= 1) {
          if (lines[i].trim() === targetLine) {
            sameCount += 1;
          } else {
            break;
          }
        }
        if (sameCount >= 8) {
          const allLines = text.split(/\r?\n/);
          const fullEnd =
            allLines[allLines.length - 1].trim() === '' ? allLines.length - 2 : allLines.length - 1;
          let fullCount = 0;
          for (let i = fullEnd; i >= 0 && allLines[i].trim() === targetLine; i -= 1) {
            fullCount += 1;
          }
          const keepCount = Math.max(0, fullEnd - fullCount + 2);
          return {
            detected: true,
            patternPreview: targetLine.slice(0, 40),
            repeatCount: fullCount,
            trimmedText: allLines.slice(0, keepCount).join('\n').trimEnd(),
          };
        }
      }
    }
  }

  // 2. Consecutive medium/long block repeat (length 12..240, >= 6 consecutive repeats)
  const maxBlockLen = Math.min(240, Math.floor(tailLen / 6));
  for (let len = 12; len <= maxBlockLen; len += 1) {
    const pattern = tail.slice(tailLen - len);
    if (!hasMeaningfulChars(pattern)) continue;

    let count = 1;
    let cursor = tailLen - len;
    while (cursor >= len && tail.slice(cursor - len, cursor) === pattern) {
      count += 1;
      cursor -= len;
    }

    if (count >= 6) {
      const cutChars = len * (count - 1);
      return {
        detected: true,
        patternPreview: pattern.replace(/\s+/g, ' ').trim().slice(0, 40),
        repeatCount: count,
        trimmedText: text.slice(0, Math.max(0, text.length - cutChars)).trimEnd(),
      };
    }
  }

  // 3. Consecutive short-phrase/token spam (length 4..11, >= 20 consecutive repeats)
  const maxShortLen = Math.min(11, Math.floor(tailLen / 20));
  for (let len = 4; len <= maxShortLen; len += 1) {
    const pattern = tail.slice(tailLen - len);
    if (!hasMeaningfulChars(pattern)) continue;

    let count = 1;
    let cursor = tailLen - len;
    while (cursor >= len && tail.slice(cursor - len, cursor) === pattern) {
      count += 1;
      cursor -= len;
    }

    if (count >= 20) {
      const cutChars = len * (count - 1);
      return {
        detected: true,
        patternPreview: pattern.replace(/\s+/g, ' ').trim().slice(0, 40),
        repeatCount: count,
        trimmedText: text.slice(0, Math.max(0, text.length - cutChars)).trimEnd(),
      };
    }
  }

  return null;
}

function parseImages(raw: unknown): ImageInput[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_IMAGES) {
    return null;
  }

  const parsed: ImageInput[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') return null;
    const candidate = item as Record<string, unknown>;
    const mimeType = typeof candidate.mimeType === 'string' ? candidate.mimeType.trim() : '';
    const data = typeof candidate.data === 'string' ? candidate.data.trim() : '';

    if (!mimeType.startsWith('image/') || !data || data.length > MAX_BASE64_LENGTH) {
      return null;
    }
    parsed.push({ mimeType, data });
  }
  return parsed;
}

function parseRequestModels(raw: unknown): ModelCandidate[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_MODELS_IN_PLAN) {
    return null;
  }

  const parsed: ModelCandidate[] = [];
  const seen = new Set<string>();

  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const record = item as Record<string, unknown>;
    if (typeof record.id !== 'string') return null;
    const id = record.id.trim();
    if (!id || id.length > 100 || !/^[a-zA-Z0-9._-]+$/.test(id)) return null;
    if (typeof record.timeoutSec !== 'number' || !Number.isFinite(record.timeoutSec)) return null;
    if (!isThinkingName(record.thinking)) return null;

    if (seen.has(id)) continue;
    seen.add(id);

    const clampedSec = Math.min(MAX_TIMEOUT_SEC, Math.max(MIN_TIMEOUT_SEC, Math.round(record.timeoutSec)));
    parsed.push({
      model: id,
      thinking: record.thinking,
      timeoutMs: clampedSec * 1000,
    });
  }

  return parsed.length > 0 ? parsed : null;
}

function parseFallbackThinking(raw: unknown): ThinkingName[] {
  if (!Array.isArray(raw)) {
    return [...DEFAULT_FALLBACK_THINKING];
  }
  const deduped: ThinkingName[] = [];
  for (const item of raw) {
    if (!isThinkingName(item)) {
      return [...DEFAULT_FALLBACK_THINKING];
    }
    if (!deduped.includes(item)) {
      deduped.push(item);
    }
  }
  return deduped;
}

function extractHttpStatus(error: unknown): number | null {
  if (!error || typeof error !== 'object') return null;
  const record = error as Record<string, unknown>;
  if (typeof record.status === 'number') return record.status;
  if (typeof record.statusCode === 'number') return record.statusCode;
  if (record.cause && typeof record.cause === 'object') {
    const cause = record.cause as Record<string, unknown>;
    if (typeof cause.status === 'number') return cause.status;
  }
  const message = typeof record.message === 'string' ? record.message : '';
  if (/\b401\b|UNAUTHENTICATED/i.test(message)) return 401;
  if (/\b403\b|PERMISSION_DENIED/i.test(message)) return 403;
  if (/\b404\b|NOT_FOUND/i.test(message)) return 404;
  if (/\b429\b|RESOURCE_EXHAUSTED|RATE_LIMIT/i.test(message)) return 429;
  if (/\b503\b|UNAVAILABLE|OVERLOADED/i.test(message)) return 503;
  if (/\b500\b|INTERNAL/i.test(message)) return 500;
  if (/\b400\b|INVALID_ARGUMENT/i.test(message)) return 400;
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stripWrappingCodeFence(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/^```[a-zA-Z0-9_-]*\r?\n([\s\S]*?)\r?\n```$/);
  return match ? match[1].trim() : trimmed;
}

function sanitizeSecret(raw?: string): string {
  const trimmed = raw?.trim() ?? '';
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function extractErrorDetail(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '';
  const redacted = raw.replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED]');
  return redacted.replace(/\s+/g, ' ').trim().slice(0, 180);
}

type ClassifiedErrorKind =
  | 'auth_401'
  | 'auth_403'
  | 'not_found_404'
  | 'thinking_400'
  | 'bad_request_400'
  | 'rate_limit_429'
  | 'server_503'
  | 'server_500'
  | 'timeout'
  | 'network'
  | 'unknown';

interface ClassifiedError {
  kind: ClassifiedErrorKind;
  status: number | null;
  detail: string;
  isDailyQuota?: boolean;
}

export function classifyGeminiError(error: unknown): ClassifiedError {
  if (error instanceof Error && error.message === 'REQUEST_TIMEOUT') {
    return { kind: 'timeout', status: 504, detail: 'REQUEST_TIMEOUT' };
  }

  const status = extractHttpStatus(error);
  const detail = extractErrorDetail(error);

  if (status === 401 || /UNAUTHENTICATED|API_KEY_INVALID|API key not valid/i.test(detail)) {
    return {
      kind: status === 403 ? 'auth_403' : 'auth_401',
      status: status === 403 ? 403 : 401,
      detail,
    };
  }
  if (status === 403 || /PERMISSION_DENIED/i.test(detail)) {
    return { kind: 'auth_403', status: 403, detail };
  }
  if (status === 404 || /NOT_FOUND|is not found|no longer available|deprecated/i.test(detail)) {
    return { kind: 'not_found_404', status: 404, detail };
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|RATE_LIMIT/i.test(detail)) {
    const isDailyQuota = /per\s*day|daily|\brpd\b|requestsperday|quota.*day/i.test(detail);
    return { kind: 'rate_limit_429', status: 429, detail, isDailyQuota };
  }
  if (status === 503 || /UNAVAILABLE|OVERLOADED/i.test(detail)) {
    return { kind: 'server_503', status: 503, detail };
  }
  if (status === 500 || /\bINTERNAL\b/i.test(detail)) {
    return { kind: 'server_500', status: 500, detail };
  }
  if (
    status === 400 &&
    /thinking|thought|level|parameter|unsupported|invalid_argument/i.test(detail)
  ) {
    return { kind: 'thinking_400', status: 400, detail };
  }
  if (status === 400) {
    return { kind: 'bad_request_400', status: 400, detail };
  }
  if (/fetch failed|network|ECONNRESET|ETIMEDOUT|socket|connection/i.test(detail)) {
    return { kind: 'network', status: 502, detail };
  }

  return { kind: 'unknown', status, detail };
}

export type ChainExecutionResult =
  | {
      ok: true;
      text: string;
      model: string;
      truncated: boolean;
      loopDetected: boolean;
      loopPattern: string | null;
      durationMs: number;
      totalDurationMs: number;
      outputTokens: number | null;
      thoughtsTokens: number | null;
      fallbacks: FallbackTraceItem[];
      modelEvents: ModelExecutionEvent[];
    }
  | {
      ok: false;
      classified: ClassifiedError;
      lastModel: string;
      lastTimeoutMs: number;
      fallbacks: FallbackTraceItem[];
      modelEvents: ModelExecutionEvent[];
    };

export async function executeModelChain(params: {
  candidates: readonly ModelCandidate[];
  fallbackThinking: readonly ThinkingName[];
  invokeModel: (
    model: string,
    thinking: ThinkingName,
    timeoutMs: number,
  ) => Promise<GenerateOutput>;
  sleepFn?: (ms: number) => Promise<void>;
  nowFn?: () => number;
}): Promise<ChainExecutionResult> {
  const { candidates, fallbackThinking, invokeModel } = params;
  const sleepFn = params.sleepFn ?? sleep;
  const nowFn = params.nowFn ?? Date.now;

  const fallbacks: FallbackTraceItem[] = [];
  const modelEvents: ModelExecutionEvent[] = [];
  const requestStartedAt = nowFn();

  let lastClassified: ClassifiedError = {
    kind: 'unknown',
    status: 502,
    detail: 'NO_CANDIDATE_MODELS',
  };
  let lastModel = candidates[0]?.model ?? '';
  let lastTimeoutMs = candidates[0]?.timeoutMs ?? 60_000;

  for (let idx = 0; idx < candidates.length; idx += 1) {
    const candidate = candidates[idx];
    const { model, thinking, timeoutMs } = candidate;
    const hasNextFallback = idx < candidates.length - 1;
    const retriesForModel = hasNextFallback ? 0 : FALLBACK_FINAL_RETRIES;

    lastModel = model;
    lastTimeoutMs = timeoutMs;
    const modelStartedAt = nowFn();
    let shouldTryNextModel = false;
    let skipReason = 'error';

    for (let attempt = 0; attempt <= retriesForModel; attempt += 1) {
      const attemptStartedAt = nowFn();
      try {
        const output = await invokeModel(model, thinking, timeoutMs);
        const now = nowFn();

        // If a runaway repetition loop happened early (< 120 valid chars) and another model exists, fall back cleanly
        if (output.loopDetected && output.text.length < 120 && hasNextFallback) {
          modelEvents.push({ model, outcome: 'loop' });
          skipReason = '루프중단';
          shouldTryNextModel = true;
          break;
        }

        if (output.loopDetected) {
          fallbacks.push({ model, reason: '루프중단' });
        }

        modelEvents.push({ model, outcome: 'ok' });
        return {
          ok: true,
          text: output.text,
          model,
          truncated: output.truncated,
          loopDetected: output.loopDetected,
          loopPattern: output.loopPattern,
          durationMs: Math.max(1, now - attemptStartedAt),
          totalDurationMs: Math.max(1, now - requestStartedAt),
          outputTokens: output.outputTokens,
          thoughtsTokens: output.thoughtsTokens,
          fallbacks,
          modelEvents,
        };
      } catch (error) {
        const classified = classifyGeminiError(error);
        lastClassified = classified;

        // 401 / 403: immediately abort without trying any other model
        if (classified.kind === 'auth_401' || classified.kind === 'auth_403') {
          modelEvents.push({
            model,
            outcome: classified.kind === 'auth_401' ? '401' : '403',
          });
          return {
            ok: false,
            classified,
            lastModel: model,
            lastTimeoutMs: timeoutMs,
            fallbacks,
            modelEvents,
          };
        }

        // 400 thinking/parameter unsupported: retry same model with fallbackThinking values (max 1 each)
        if (classified.kind === 'thinking_400') {
          const retryTargets = fallbackThinking.filter((level) => level !== thinking);
          let resolvedViaRetry = false;
          let aborted = false;

          for (const retryLevel of retryTargets) {
            const retryStartedAt = nowFn();
            try {
              const output = await invokeModel(model, retryLevel, timeoutMs);
              const now = nowFn();

              if (output.loopDetected && output.text.length < 120 && hasNextFallback) {
                modelEvents.push({ model, outcome: 'loop' });
                skipReason = '루프중단';
                shouldTryNextModel = true;
                break;
              }

              const retryLabel = retryLevel ? `${retryLevel}재시도` : '기본재시도';
              fallbacks.push({ model, reason: retryLabel });
              if (output.loopDetected) {
                fallbacks.push({ model, reason: '루프중단' });
              }
              modelEvents.push({ model, outcome: 'ok' });
              resolvedViaRetry = true;
              return {
                ok: true,
                text: output.text,
                model,
                truncated: output.truncated,
                loopDetected: output.loopDetected,
                loopPattern: output.loopPattern,
                durationMs: Math.max(1, now - retryStartedAt),
                totalDurationMs: Math.max(1, now - requestStartedAt),
                outputTokens: output.outputTokens,
                thoughtsTokens: output.thoughtsTokens,
                fallbacks,
                modelEvents,
              };
            } catch (retryError) {
              const retryClassified = classifyGeminiError(retryError);
              lastClassified = retryClassified;

              if (retryClassified.kind === 'auth_401' || retryClassified.kind === 'auth_403') {
                modelEvents.push({
                  model,
                  outcome: retryClassified.kind === 'auth_401' ? '401' : '403',
                });
                aborted = true;
                return {
                  ok: false,
                  classified: retryClassified,
                  lastModel: model,
                  lastTimeoutMs: timeoutMs,
                  fallbacks,
                  modelEvents,
                };
              }

              if (retryClassified.kind === 'thinking_400') {
                continue;
              }

              if (retryClassified.kind === 'not_found_404') {
                modelEvents.push({ model, outcome: '404' });
                skipReason = '404';
                shouldTryNextModel = hasNextFallback;
              } else if (retryClassified.kind === 'rate_limit_429') {
                modelEvents.push({
                  model,
                  outcome: '429',
                  isDailyQuota: retryClassified.isDailyQuota,
                });
                skipReason = retryClassified.isDailyQuota ? '429-rpd' : '429';
                shouldTryNextModel = hasNextFallback;
              } else if (
                retryClassified.kind === 'server_503' ||
                retryClassified.kind === 'server_500' ||
                retryClassified.kind === 'timeout' ||
                retryClassified.kind === 'network'
              ) {
                const outcome =
                  retryClassified.kind === 'server_503'
                    ? '503'
                    : retryClassified.kind === 'server_500'
                      ? '500'
                      : retryClassified.kind;
                modelEvents.push({ model, outcome });
                skipReason = outcome;
                shouldTryNextModel = hasNextFallback;
              } else {
                aborted = true;
              }
              break;
            }
          }

          if (resolvedViaRetry || aborted) {
            break;
          }

          if (!shouldTryNextModel) {
            modelEvents.push({ model, outcome: '400' });
            skipReason = '400-thinking';
            shouldTryNextModel = hasNextFallback;
          }
          break;
        }

        if (classified.kind === 'not_found_404') {
          modelEvents.push({ model, outcome: '404' });
          skipReason = '404';
          shouldTryNextModel = hasNextFallback;
          break;
        }

        if (classified.kind === 'rate_limit_429') {
          if (!classified.isDailyQuota && attempt < retriesForModel) {
            const backoffMs = 1000 * 2 ** attempt + Math.floor(Math.random() * 250);
            await sleepFn(backoffMs);
            continue;
          }
          modelEvents.push({
            model,
            outcome: '429',
            isDailyQuota: classified.isDailyQuota,
          });
          skipReason = classified.isDailyQuota ? '429-rpd' : '429';
          shouldTryNextModel = hasNextFallback;
          break;
        }

        if (
          classified.kind === 'server_503' ||
          classified.kind === 'server_500' ||
          classified.kind === 'timeout' ||
          classified.kind === 'network'
        ) {
          if (
            (classified.kind === 'server_503' || classified.kind === 'server_500') &&
            attempt < retriesForModel
          ) {
            const backoffMs = 1000 * 2 ** attempt + Math.floor(Math.random() * 250);
            await sleepFn(backoffMs);
            continue;
          }
          const outcome: ModelEventOutcome =
            classified.kind === 'server_503'
              ? '503'
              : classified.kind === 'server_500'
                ? '500'
                : classified.kind;
          modelEvents.push({ model, outcome });
          skipReason = outcome;
          shouldTryNextModel = hasNextFallback;
          break;
        }

        break;
      }
    }

    if (!shouldTryNextModel) {
      break;
    }

    fallbacks.push({
      model,
      reason: skipReason,
      durationMs: Math.max(1, nowFn() - modelStartedAt),
    });
  }

  return {
    ok: false,
    classified: lastClassified,
    lastModel,
    lastTimeoutMs,
    fallbacks,
    modelEvents,
  };
}

async function generateWithStreamGuard(
  ai: GoogleGenAI,
  model: string,
  parts: Part[],
  systemInstruction: string,
  timeoutMs: number,
  thinking: ThinkingName,
): Promise<GenerateOutput> {
  const controller = new AbortController();
  let timerId: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timerId = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(new Error('REQUEST_TIMEOUT'));
    }, timeoutMs);
  });

  const thinkingLevel = thinking ? THINKING_ENUM_MAP[thinking] : undefined;

  const runStream = async (): Promise<GenerateOutput> => {
    const stream = await ai.models.generateContentStream({
      model,
      contents: [{ role: 'user', parts }],
      config: {
        systemInstruction,
        temperature: 0,
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}),
        abortSignal: controller.signal,
      },
    });

    let accumulated = '';
    let finishReason: string | undefined;
    let outputTokens: number | null = null;
    let thoughtsTokens: number | null = null;
    let loopResult: RepetitionLoopResult | null = null;

    try {
      for await (const chunk of stream) {
        if (timedOut) {
          throw new Error('REQUEST_TIMEOUT');
        }

        const delta = chunk.text;
        if (typeof delta === 'string' && delta.length > 0) {
          accumulated += delta;
        }

        const chunkFinish = chunk.candidates?.[0]?.finishReason;
        if (chunkFinish) {
          finishReason = chunkFinish;
        }

        const usage = chunk.usageMetadata;
        if (typeof usage?.candidatesTokenCount === 'number') {
          outputTokens = usage.candidatesTokenCount;
        }
        if (typeof usage?.thoughtsTokenCount === 'number') {
          thoughtsTokens = usage.thoughtsTokenCount;
        }

        const detected = detectRepetitionLoop(accumulated);
        if (detected) {
          loopResult = detected;
          console.warn('[api/convert] repetition loop aborted mid-stream', {
            model,
            repeatCount: detected.repeatCount,
            patternPreview: detected.patternPreview,
            charsAtAbort: accumulated.length,
          });
          controller.abort();
          break;
        }
      }
    } catch (streamError) {
      if (!loopResult) {
        if (timedOut) {
          throw new Error('REQUEST_TIMEOUT');
        }
        throw streamError;
      }
    }

    const finalRaw = (loopResult ? loopResult.trimmedText : accumulated).trim();
    if (!finalRaw) {
      throw new Error('EMPTY_RESPONSE');
    }

    return {
      text: stripWrappingCodeFence(finalRaw),
      truncated: !loopResult && finishReason === 'MAX_TOKENS',
      loopDetected: Boolean(loopResult),
      loopPattern: loopResult?.patternPreview ?? null,
      outputTokens,
      thoughtsTokens,
    };
  };

  try {
    return await Promise.race([runStream(), timeoutPromise]);
  } finally {
    if (timerId !== undefined) {
      clearTimeout(timerId);
    }
  }
}

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const apiKey = sanitizeSecret(context.env.GEMINI_API_KEY);
  if (!apiKey) {
    return jsonResponse(
      { error: 'SERVER_CONFIG_ERROR', message: '서버에 GEMINI_API_KEY 환경변수가 설정되지 않았습니다.' },
      500,
    );
  }

  const expectedPin = sanitizeSecret(context.env.APP_PIN);
  if (expectedPin.length > 0) {
    const providedPin = context.request.headers.get('x-app-pin')?.trim() ?? '';
    if (!providedPin) {
      return jsonResponse({ error: 'PIN_REQUIRED', message: '접근 PIN을 입력해 주세요.' }, 401);
    }
    if (!timingSafeEqual(providedPin, expectedPin)) {
      return jsonResponse({ error: 'INVALID_PIN', message: 'PIN이 일치하지 않습니다.' }, 401);
    }
  }

  let body: ConvertRequestBody;
  try {
    body = (await context.request.json()) as ConvertRequestBody;
  } catch {
    return jsonResponse({ error: 'INVALID_JSON', message: '잘못된 요청 형식입니다.' }, 400);
  }

  const images = parseImages(body.images);
  if (!images) {
    return jsonResponse(
      { error: 'INVALID_IMAGES', message: `이미지는 1장 이상 최대 ${MAX_IMAGES}장까지 전송할 수 있습니다.` },
      400,
    );
  }

  const extraPrompt =
    typeof body.extraPrompt === 'string' ? body.extraPrompt.trim().slice(0, 500) : '';

  const userInstruction =
    images.length > 1
      ? `첨부된 이미지 ${images.length}장의 모든 글자·코드·표·로그를 한 줄도 생략하거나 요약하지 말고 100% 그대로 전사하십시오.`
      : '첨부된 이미지의 모든 글자·코드·표·로그를 한 줄도 생략하거나 요약하지 말고 100% 그대로 전사하십시오.';

  const parts: Part[] = [
    ...images.map<Part>((image) => ({
      inlineData: {
        mimeType: image.mimeType,
        data: image.data,
      },
    })),
    {
      text: extraPrompt
        ? `${userInstruction}\n\n사용자 추가 요청: ${extraPrompt}`
        : userInstruction,
    },
  ];

  const configuredModel = sanitizeSecret(context.env.GEMINI_MODEL);
  const requestModels = parseRequestModels(body.models);
  const fallbackThinking = parseFallbackThinking(body.fallbackThinking);

  const candidateModels: readonly ModelCandidate[] = configuredModel
    ? [
        {
          model: configuredModel,
          thinking: /^gemini-3\.5-flash-lite/i.test(configuredModel)
            ? 'MEDIUM'
            : /^gemini-(helium|3\.1)/i.test(configuredModel)
              ? 'MINIMAL'
              : /^gemini-(4|3)/i.test(configuredModel)
                ? 'LOW'
                : null,
          timeoutMs: 60_000,
        },
      ]
    : (requestModels ?? DEFAULT_MODEL_CHAIN);

  const ai = new GoogleGenAI({ apiKey });

  const execution = await executeModelChain({
    candidates: candidateModels,
    fallbackThinking,
    invokeModel: (model, thinking, timeoutMs) =>
      generateWithStreamGuard(ai, model, parts, SYSTEM_INSTRUCTION, timeoutMs, thinking),
  });

  if (execution.ok) {
    console.info('[api/convert] ok', {
      model: execution.model,
      chars: execution.text.length,
      durationMs: execution.durationMs,
      totalDurationMs: execution.totalDurationMs,
      outputTokens: execution.outputTokens,
      thoughtsTokens: execution.thoughtsTokens,
      truncated: execution.truncated,
      loopDetected: execution.loopDetected,
      fallbackCount: execution.fallbacks.length,
    });

    return jsonResponse({
      text: execution.text,
      model: execution.model,
      truncated: execution.truncated,
      loopDetected: execution.loopDetected,
      loopPattern: execution.loopPattern,
      durationMs: execution.durationMs,
      totalDurationMs: execution.totalDurationMs,
      outputTokens: execution.outputTokens,
      thoughtsTokens: execution.thoughtsTokens,
      fallbacks: execution.fallbacks,
      modelEvents: execution.modelEvents,
    });
  }

  const { classified, lastModel, lastTimeoutMs, fallbacks, modelEvents } = execution;
  console.error('[api/convert] failed', {
    kind: classified.kind,
    status: classified.status,
    model: lastModel,
    detail: classified.detail,
  });

  if (classified.kind === 'auth_401') {
    return jsonResponse(
      {
        error: 'API_KEY_UNAUTHORIZED',
        message: 'Gemini API 키 인증 오류입니다(401). GEMINI_API_KEY 값을 확인해 주세요.',
        fallbacks,
        modelEvents,
      },
      401,
    );
  }
  if (classified.kind === 'auth_403') {
    return jsonResponse(
      {
        error: 'PERMISSION_DENIED',
        message: 'Gemini API 권한 오류입니다(403). API 키 권한과 결제/지역 설정을 확인해 주세요.',
        fallbacks,
        modelEvents,
      },
      403,
    );
  }
  if (classified.kind === 'timeout') {
    return jsonResponse(
      {
        error: 'TIMEOUT',
        message: `변환 시간이 ${Math.round(lastTimeoutMs / 1000)}초를 초과했습니다. 사진을 나눠서 다시 시도해 주세요.`,
        fallbacks,
        modelEvents,
      },
      504,
    );
  }
  if (classified.kind === 'rate_limit_429') {
    return jsonResponse(
      {
        error: 'RATE_LIMITED',
        message: classified.isDailyQuota
          ? '일일 요청 한도(RPD)를 초과했습니다(429). 다음 한국시간 17:00 이후 다시 시도해 주세요.'
          : '요청 한도 초과(429)입니다. 잠시 후 다시 시도해 주세요.',
        fallbacks,
        modelEvents,
      },
      429,
    );
  }
  if (classified.kind === 'server_503') {
    return jsonResponse(
      {
        error: 'SERVICE_UNAVAILABLE',
        message: '모델 응답이 지연되고 있습니다(503). 잠시 후 다시 시도해 주세요.',
        fallbacks,
        modelEvents,
      },
      503,
    );
  }
  if (classified.kind === 'not_found_404') {
    return jsonResponse(
      {
        error: 'MODEL_NOT_FOUND',
        message: `모델(${lastModel})을 찾을 수 없습니다(404). /models.json 또는 GEMINI_MODEL을 확인해 주세요.`,
        fallbacks,
        modelEvents,
      },
      404,
    );
  }
  if (classified.kind === 'thinking_400' || classified.kind === 'bad_request_400') {
    return jsonResponse(
      {
        error: 'INVALID_REQUEST',
        message: `요청이 거부되었습니다(400). (${classified.detail || 'BAD_REQUEST'})`,
        fallbacks,
        modelEvents,
      },
      400,
    );
  }

  return jsonResponse(
    {
      error: 'CONVERSION_FAILED',
      message: classified.detail
        ? `이미지 변환 오류(${classified.status ?? '502'}): ${classified.detail}`
        : '이미지 변환 중 오류가 발생했습니다. 다시 시도해 주세요.',
      fallbacks,
      modelEvents,
    },
    502,
  );
};
