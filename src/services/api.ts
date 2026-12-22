import type {
  ConvertErrorResponse,
  ConvertSuccessResponse,
  FallbackTraceItem,
  PreparedImage,
} from '@/types';
import { modelsConfigService } from './modelsConfig';

export class ConvertApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly fallbacks: FallbackTraceItem[];

  constructor(code: string, message: string, status: number, fallbacks: FallbackTraceItem[] = []) {
    super(message);
    this.name = 'ConvertApiError';
    this.code = code;
    this.status = status;
    this.fallbacks = fallbacks;
  }
}

export const convertApiService = {
  async convert(params: {
    images: PreparedImage[];
    extraPrompt?: string;
    pin?: string | null;
    signal?: AbortSignal;
  }): Promise<ConvertSuccessResponse> {
    const config = await modelsConfigService.warmup();
    const plan = modelsConfigService.buildExecutionPlan(config);

    if (plan.activeModels.length === 0) {
      modelsConfigService.refreshInBackground();
      throw new ConvertApiError(
        'NO_ACTIVE_MODELS',
        '현재 사용 가능한 모델이 없습니다. 잠시 후 다시 시도해 주세요.',
        503,
      );
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    const trimmedPin = params.pin?.trim();
    if (trimmedPin) {
      headers['x-app-pin'] = trimmedPin;
    }

    const response = await fetch('/api/convert', {
      method: 'POST',
      headers,
      signal: params.signal,
      body: JSON.stringify({
        images: params.images.map((img) => ({
          mimeType: img.mimeType,
          data: img.data,
        })),
        extraPrompt: params.extraPrompt?.trim() || undefined,
        models: plan.activeModels.map((item) => ({
          id: item.id,
          thinking: item.thinking,
          timeoutSec: item.timeoutSec,
        })),
        fallbackThinking: plan.fallbackThinking,
      }),
    });

    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const err = payload as Partial<ConvertErrorResponse> | null;
      if (Array.isArray(err?.modelEvents) && err.modelEvents.length > 0) {
        const { needsConfigRefresh } = modelsConfigService.recordModelEvents(
          err.modelEvents,
          plan.configUpdatedAt,
        );
        if (needsConfigRefresh) {
          modelsConfigService.refreshInBackground();
        }
      }

      throw new ConvertApiError(
        err?.error || 'REQUEST_FAILED',
        err?.message || `요청 처리에 실패했습니다 (${response.status})`,
        response.status,
        [...plan.skippedFallbacks, ...(err?.fallbacks ?? [])],
      );
    }

    const success = payload as ConvertSuccessResponse;
    if (Array.isArray(success.modelEvents) && success.modelEvents.length > 0) {
      const { needsConfigRefresh } = modelsConfigService.recordModelEvents(
        success.modelEvents,
        plan.configUpdatedAt,
      );
      if (needsConfigRefresh) {
        modelsConfigService.refreshInBackground();
      }
    }

    return {
      ...success,
      fallbacks: [...plan.skippedFallbacks, ...(success.fallbacks ?? [])],
    };
  },
};
