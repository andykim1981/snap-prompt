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

interface ConvertRequestBody {
  images?: unknown;
  extraPrompt?: unknown;
}

interface ModelCandidate {
  model: string;
  thinkingLevel?: ThinkingLevel;
  timeoutMs: number;
}

interface GenerateOutput {
  text: string;
  truncated: boolean;
  outputTokens: number | null;
  thoughtsTokens: number | null;
}

const DEFAULT_MODEL_CHAIN: readonly ModelCandidate[] = [
  { model: 'gemini-helium', thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 25_000 },
  { model: 'gemini-3.8-flash', thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 35_000 },
  { model: 'gemini-3.6-flash', thinkingLevel: ThinkingLevel.LOW, timeoutMs: 45_000 },
  { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MEDIUM, timeoutMs: 60_000 },
];

const FALLBACK_FINAL_RETRIES = 2;
const MAX_OUTPUT_TOKENS = 8192;
const MAX_IMAGES = 10;
const MAX_BASE64_LENGTH = 10 * 1024 * 1024; // ~7.5MB per resized image safety cap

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
  if (/\b429\b|RESOURCE_EXHAUSTED|RATE_LIMIT/i.test(message)) return 429;
  if (/\b503\b|UNAVAILABLE|OVERLOADED/i.test(message)) return 503;
  return null;
}

function isRetryableError(error: unknown): boolean {
  const status = extractHttpStatus(error);
  return status === 429 || status === 503;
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

async function generateWithTimeout(
  ai: GoogleGenAI,
  model: string,
  parts: Part[],
  systemInstruction: string,
  timeoutMs: number,
  thinkingLevel?: ThinkingLevel,
): Promise<GenerateOutput> {
  const controller = new AbortController();
  let timerId: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timerId = setTimeout(() => {
      controller.abort();
      reject(new Error('REQUEST_TIMEOUT'));
    }, timeoutMs);
  });

  try {
    const response = await Promise.race([
      ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts }],
        config: {
          systemInstruction,
          temperature: 0,
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}),
          abortSignal: controller.signal,
        },
      }),
      timeoutPromise,
    ]);

    const rawText = response.text?.trim() ?? '';
    if (!rawText) {
      throw new Error('EMPTY_RESPONSE');
    }

    const finishReason = response.candidates?.[0]?.finishReason;
    const usage = response.usageMetadata;

    return {
      text: stripWrappingCodeFence(rawText),
      truncated: finishReason === 'MAX_TOKENS',
      outputTokens: typeof usage?.candidatesTokenCount === 'number' ? usage.candidatesTokenCount : null,
      thoughtsTokens: typeof usage?.thoughtsTokenCount === 'number' ? usage.thoughtsTokenCount : null,
    };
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
  const candidateModels: ModelCandidate[] = configuredModel
    ? [
        {
          model: configuredModel,
          thinkingLevel: /^gemini-3\.5-flash-lite/i.test(configuredModel)
            ? ThinkingLevel.MEDIUM
            : /^gemini-(helium|3\.8|3\.1)/i.test(configuredModel)
              ? ThinkingLevel.MINIMAL
              : /^gemini-(4|3)/i.test(configuredModel)
                ? ThinkingLevel.LOW
                : undefined,
          timeoutMs: 60_000,
        },
      ]
    : [...DEFAULT_MODEL_CHAIN];
  const ai = new GoogleGenAI({ apiKey });

  let lastError: unknown = null;
  let lastModel: string = candidateModels[0].model;
  const fallbacks: Array<{ model: string; reason: string; durationMs: number }> = [];
  const requestStartedAt = Date.now();

  for (let idx = 0; idx < candidateModels.length; idx += 1) {
    const { model, thinkingLevel, timeoutMs } = candidateModels[idx];
    const hasNextFallback = idx < candidateModels.length - 1;
    // Do not waste time retrying 503/429 on earlier models when faster fallback models exist
    const retriesForModel = hasNextFallback ? 0 : FALLBACK_FINAL_RETRIES;
    lastModel = model;
    let shouldTryNextModel = false;
    let skipReason = 'error';
    const modelStartedAt = Date.now();

    for (let attempt = 0; attempt <= retriesForModel; attempt += 1) {
      const attemptStartedAt = Date.now();
      try {
        const output = await generateWithTimeout(
          ai,
          model,
          parts,
          SYSTEM_INSTRUCTION,
          timeoutMs,
          thinkingLevel,
        );
        const now = Date.now();
        return jsonResponse({
          text: output.text,
          model,
          truncated: output.truncated,
          durationMs: Math.max(1, now - attemptStartedAt),
          totalDurationMs: Math.max(1, now - requestStartedAt),
          outputTokens: output.outputTokens,
          thoughtsTokens: output.thoughtsTokens,
          fallbacks,
        });
      } catch (error) {
        lastError = error;

        if (error instanceof Error && error.message === 'REQUEST_TIMEOUT') {
          if (hasNextFallback) {
            shouldTryNextModel = true;
            skipReason = 'timeout';
            break;
          }
          return jsonResponse(
            {
              error: 'TIMEOUT',
              message: `변환 시간이 ${Math.round(timeoutMs / 1000)}초를 초과했습니다. 사진을 나눠서 다시 시도해 주세요.`,
            },
            504,
          );
        }

        const errStatus = extractHttpStatus(error);
        const errDetail = extractErrorDetail(error);
        if (errStatus === 404 || /NOT_FOUND|is not found/i.test(errDetail)) {
          shouldTryNextModel = true;
          skipReason = '404';
          break;
        }
        if (errStatus === 400 && /thinking/i.test(errDetail) && hasNextFallback) {
          shouldTryNextModel = true;
          skipReason = '400-thinking';
          break;
        }

        if (isRetryableError(error)) {
          if (attempt < retriesForModel) {
            const backoffMs = 1000 * 2 ** attempt + Math.floor(Math.random() * 250);
            await sleep(backoffMs);
            continue;
          }
          if (hasNextFallback) {
            shouldTryNextModel = true;
            skipReason = String(errStatus ?? 'retry-exhausted');
            break;
          }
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
      durationMs: Math.max(1, Date.now() - modelStartedAt),
    });
  }

  const status = extractHttpStatus(lastError);
  const detail = extractErrorDetail(lastError);
  console.error('[api/convert] failed', { status, model: lastModel, detail });

  if (status === 429) {
    return jsonResponse(
      { error: 'RATE_LIMITED', message: '요청 한도 초과(429)입니다. 잠시 후 다시 시도해 주세요.' },
      429,
    );
  }
  if (status === 503) {
    return jsonResponse(
      { error: 'SERVICE_UNAVAILABLE', message: '모델 응답이 지연되고 있습니다(503). 잠시 후 다시 시도해 주세요.' },
      503,
    );
  }
  if (status === 400 || /API_KEY_INVALID|API key not valid/i.test(detail)) {
    return jsonResponse(
      {
        error: 'INVALID_API_KEY_OR_REQUEST',
        message: `요청이 거부되었습니다(400). GEMINI_API_KEY 값 또는 이미지 형식을 확인해 주세요. (${detail || 'BAD_REQUEST'})`,
      },
      400,
    );
  }
  if (status === 403 || /PERMISSION_DENIED/i.test(detail)) {
    return jsonResponse(
      {
        error: 'PERMISSION_DENIED',
        message: `Gemini API 권한 오류입니다(403). API 키 활성화 상태와 결제/지역 설정을 확인해 주세요. (${detail || 'FORBIDDEN'})`,
      },
      403,
    );
  }
  if (status === 404 || /NOT_FOUND|is not found/i.test(detail)) {
    return jsonResponse(
      {
        error: 'MODEL_NOT_FOUND',
        message: `모델(${lastModel})을 찾을 수 없습니다(404). GEMINI_MODEL 환경변수를 확인해 주세요.`,
      },
      404,
    );
  }

  return jsonResponse(
    {
      error: 'CONVERSION_FAILED',
      message: detail
        ? `이미지 변환 오류(${status ?? '502'}): ${detail}`
        : '이미지 변환 중 오류가 발생했습니다. 다시 시도해 주세요.',
    },
    502,
  );
};
