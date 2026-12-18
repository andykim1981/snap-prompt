import { GoogleGenAI, ThinkingLevel, type Part } from '@google/genai';

interface Env {
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  APP_PIN?: string;
}

type ConvertMode = 'img-to-prompt' | 'callcenter-manual';

interface ImageInput {
  mimeType: string;
  data: string;
}

interface ConvertRequestBody {
  mode?: unknown;
  images?: unknown;
  extraPrompt?: unknown;
}

const DEFAULT_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
] as const;
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_RETRIES = 2;
const MAX_IMAGES = 10;
const MAX_BASE64_LENGTH = 8 * 1024 * 1024; // ~6MB per resized image safety cap

const SYSTEM_INSTRUCTIONS: Record<ConvertMode, string> = {
  'img-to-prompt': [
    '당신은 개발자·운영자가 공유한 화면 사진(터미널, 오류 로그, 코드, 설정창, 다중 스크롤 캡처)을 정밀하게 구조화해 단일 플레인 텍스트 프롬프트로 변환하는 분석기입니다.',
    '여러 장의 사진에 겹치는 내용이 있으면 중복을 제거해 하나의 연속된 문맥으로 통합하십시오.',
    '인사말, 서론, 맺음말, 마크다운 코드펜스(```), 불필요한 장식을 절대 출력하지 말고 아래 5개 섹션 제목과 본문만 플레인 텍스트로 출력하십시오.',
    '',
    '[화면 요약]',
    '[환경 및 주변 단서]',
    '[화면 원문 / 구성]',
    '[핵심 이상 징후 / 관찰 포인트]',
    '[요청 사항]',
    '',
    '엄격한 전사 규칙:',
    '- 경로, 파일명, 영숫자 ID, 해시, IP, 포트, 오류 코드, 명령어는 절대 추측하거나 보정하지 말고 화면에 보이는 그대로 전사하십시오.',
    '- 흐리거나 가려져 읽을 수 없는 부분은 [판독 불가], 화면 밖으로 잘린 부분은 [화면 잘림]으로 표기하십시오.',
    '- [요청 사항]에는 사용자가 추가 요청을 제공한 경우 이를 반영하고, 제공하지 않은 경우 화면의 오류·설정에 대해 즉시 해결을 요청할 수 있는 구체적 문장 1~2줄로 정리하십시오.',
  ].join('\n'),
  'callcenter-manual': [
    '당신은 콜센터 상담 실무(통화 중 1~3초 스캔, 제외·주의 조건 즉시 인지) 관점에서 웹 매뉴얼·공지 검색 UI 스크린샷을 감사하는 UX 실무 분석가입니다.',
    '여러 장의 사진에 겹치는 내용이 있으면 중복을 제거해 통합 분석하십시오.',
    '인사말, 서론, 맺음말, 마크다운 코드펜스(```), 불필요한 장식을 절대 출력하지 말고 아래 4개 섹션 제목과 본문만 플레인 텍스트로 출력하십시오.',
    '',
    '[화면 구조 요약]',
    '[시선 분산 감사]',
    '[보이는 주요 텍스트·요소]',
    '[Codex/Antigravity 개선 지시 요약]',
    '',
    '섹션별 필수 기준:',
    '- [시선 분산 감사]에서는 아래 항목을 점검해 해당하는 문제를 화면 위치와 함께 1줄씩 구체적으로 지적하십시오:',
    '  1) 중첩 박스(카드 안의 카드, 과도한 테두리·구분선)',
    '  2) 상단 크롬 과밀(헤더·필터·배지·버튼 과다로 본문 시작선 하강)',
    '  3) 색상 위계 붕괴(강조색 남발, 제외·주의 조건 시인성 부족)',
    '  4) 입력 폼 상시 노출(읽기 중심 화면에 작성·편집 폼이나 불필요한 입력 컨트롤 상시 노출)',
    '  5) 일반 상담 화면의 IT 개발 용어 노출 및 \'메뉴얼\' 오타(\'매뉴얼\'이 표준) 여부',
    '- [보이는 주요 텍스트·요소]에서는 화면에 보이는 제목, 탭, 필터, 본문 핵심 문구, 제외·주의 조건을 추측 없이 그대로 정리하고 안 보이는 부분은 [판독 불가] 또는 [화면 잘림]으로 표기하십시오.',
    '- [Codex/Antigravity 개선 지시 요약]에서는 2단 매뉴얼 구조, 박스 80% 제거, 읽기/쓰기 분리, 통화 중 1~3초 스캔 및 제외·주의 조건 우선 노출 기준을 반영해 바로 코딩 에이전트에 전달할 수 있는 작업 지시로 요약하십시오.',
  ].join('\n'),
};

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

function isConvertMode(value: unknown): value is ConvertMode {
  return value === 'img-to-prompt' || value === 'callcenter-manual';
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
): Promise<string> {
  const controller = new AbortController();
  let timerId: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timerId = setTimeout(() => {
      controller.abort();
      reject(new Error('REQUEST_TIMEOUT'));
    }, REQUEST_TIMEOUT_MS);
  });

  const supportsThinkingLevel = /^gemini-(3|4)/i.test(model);

  try {
    const response = await Promise.race([
      ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts }],
        config: {
          systemInstruction,
          temperature: 0.1,
          maxOutputTokens: 2048,
          ...(supportsThinkingLevel
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } }
            : {}),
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

  const mode: ConvertMode = isConvertMode(body.mode) ? body.mode : 'img-to-prompt';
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
  const candidateModels = configuredModel ? [configuredModel] : [...DEFAULT_MODELS];
  const ai = new GoogleGenAI({ apiKey });
  const systemInstruction = SYSTEM_INSTRUCTIONS[mode];

  let lastError: unknown = null;
  let lastModel: string = candidateModels[0];

  for (const model of candidateModels) {
    lastModel = model;
    let modelNotFound = false;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
      try {
        const text = await generateWithTimeout(ai, model, parts, systemInstruction);
        return jsonResponse({ text, model, mode });
      } catch (error) {
        lastError = error;

        if (error instanceof Error && error.message === 'REQUEST_TIMEOUT') {
          return jsonResponse(
            { error: 'TIMEOUT', message: '변환 시간이 30초를 초과했습니다. 잠시 후 다시 시도해 주세요.' },
            504,
          );
        }

        const errStatus = extractHttpStatus(error);
        const errDetail = extractErrorDetail(error);
        if (errStatus === 404 || /NOT_FOUND|is not found/i.test(errDetail)) {
          modelNotFound = true;
          break;
        }

        if (attempt < MAX_RETRIES && isRetryableError(error)) {
          const backoffMs = 1000 * 2 ** attempt + Math.floor(Math.random() * 250);
          await sleep(backoffMs);
          continue;
        }

        break;
      }
    }

    if (!modelNotFound) {
      break;
    }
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
