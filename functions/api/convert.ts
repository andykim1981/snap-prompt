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
}

const DEFAULT_MODEL_CHAIN: readonly ModelCandidate[] = [
  { model: 'gemini-helium', thinkingLevel: ThinkingLevel.MINIMAL },
  { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
  { model: 'gemini-3.8-flash', thinkingLevel: ThinkingLevel.LOW },
  { model: 'gemini-3.6-flash', thinkingLevel: ThinkingLevel.LOW },
  { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MEDIUM },
];
const REQUEST_TIMEOUT_MS = 60_000;
const MAX_RETRIES = 2;
const MAX_IMAGES = 10;
const MAX_BASE64_LENGTH = 8 * 1024 * 1024; // ~6MB per resized image safety cap

const SYSTEM_INSTRUCTION = [
  '당신은 업로드된 이미지(UI 화면, 문서, 표, 영수증, 사진, 코드, 터미널, 설정창, 다중 스크롤 캡처 등)를 채팅창에 이미지를 쌓지 않고도 그대로 전달할 수 있는 중립적 플레인 텍스트 프롬프트로 정리하는 변환기입니다.',
  '여러 장의 이미지에 겹치는 영역이 있으면 중복을 제거해 하나의 연속된 문맥으로 통합하십시오.',
  '주관적 해석, 평가, 조언, 추측, 인사말, 서론, 맺음말, 마크다운 코드펜스(```)를 절대 출력하지 말고 아래 5개 섹션 제목과 본문만 플레인 텍스트로 출력하십시오.',
  '',
  '[화면 요약]',
  '[환경 및 주변 단서]',
  '[화면 원문 / 구성]',
  '[핵심 관찰 포인트]',
  '[요청 사항]',
  '',
  '엄격한 중립 전사 규칙:',
  '- 화면에 보이는 사실만 객관적으로 정리하십시오. 보이지 않는 맥락이나 원인을 추측하거나 보정하지 마십시오.',
  '- 고유명사, 숫자, 금액, 날짜, 경로, 파일명, 영숫자 ID, 해시, IP, 포트, 코드·오류 문구는 보이는 그대로 전사하십시오.',
  '- 흐리거나 가려져 읽을 수 없는 부분은 [판독 불가], 화면 밖으로 잘린 부분은 [화면 잘림]으로 표기하십시오.',
  '- [핵심 관찰 포인트]에는 평가나 해결책 대신 화면에서 객관적으로 눈에 띄는 상태, 강조 표시, 경고·오류 문구, 수치 변화, 항목 구성만 사실 위주로 정리하십시오.',
  '- [요청 사항]에는 사용자가 추가 요청을 제공한 경우 그대로 반영하고, 제공하지 않은 경우 이 텍스트를 이어받는 AI가 바로 작업할 수 있도록 중립적인 확인 요청 1줄만 적으십시오.',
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

async function generateWithTimeout(
  ai: GoogleGenAI,
  model: string,
  parts: Part[],
  systemInstruction: string,
  thinkingLevel?: ThinkingLevel,
): Promise<string> {
  const controller = new AbortController();
  let timerId: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timerId = setTimeout(() => {
      controller.abort();
      reject(new Error('REQUEST_TIMEOUT'));
    }, REQUEST_TIMEOUT_MS);
  });

  try {
    const response = await Promise.race([
      ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts }],
        config: {
          systemInstruction,
          temperature: 0.1,
          maxOutputTokens: 4096,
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
    return stripWrappingCodeFence(rawText);
  } finally {
    if (timerId !== undefined) {
      clearTimeout(timerId);
    }
  }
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
  // Redact any accidental API key fragment
  const redacted = raw.replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED]');
  return redacted.replace(/\s+/g, ' ').trim().slice(0, 180);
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
      ? `첨부된 이미지 ${images.length}장을 순서대로 분석하고 중복 영역을 통합해 지정된 섹션 형식으로만 출력하십시오.`
      : '첨부된 이미지를 분석해 지정된 섹션 형식으로만 출력하십시오.';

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
            : /^gemini-(helium|3\.1)/i.test(configuredModel)
              ? ThinkingLevel.MINIMAL
              : /^gemini-(4|3)/i.test(configuredModel)
                ? ThinkingLevel.LOW
                : undefined,
        },
      ]
    : [...DEFAULT_MODEL_CHAIN];
  const ai = new GoogleGenAI({ apiKey });

  let lastError: unknown = null;
  let lastModel: string = candidateModels[0].model;
  const fallbacks: Array<{ model: string; reason: string; durationMs: number }> = [];
  const requestStartedAt = Date.now();

  for (let idx = 0; idx < candidateModels.length; idx += 1) {
    const { model, thinkingLevel } = candidateModels[idx];
    const hasNextFallback = idx < candidateModels.length - 1;
    const retriesForModel = hasNextFallback ? 1 : MAX_RETRIES;
    lastModel = model;
    let shouldTryNextModel = false;
    let skipReason = 'error';
    const modelStartedAt = Date.now();

    for (let attempt = 0; attempt <= retriesForModel; attempt += 1) {
      const attemptStartedAt = Date.now();
      try {
        const text = await generateWithTimeout(
          ai,
          model,
          parts,
          SYSTEM_INSTRUCTION,
          thinkingLevel,
        );
        const now = Date.now();
        return jsonResponse({
          text,
          model,
          durationMs: Math.max(1, now - attemptStartedAt),
          totalDurationMs: Math.max(1, now - requestStartedAt),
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
            { error: 'TIMEOUT', message: '변환 시간이 60초를 초과했습니다. 잠시 후 다시 시도해 주세요.' },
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
