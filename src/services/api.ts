import type { ConvertErrorResponse, ConvertMode, ConvertSuccessResponse, PreparedImage } from '@/types';

export class ConvertApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'ConvertApiError';
    this.code = code;
    this.status = status;
  }
}

export const convertApiService = {
  async convert(params: {
    mode: ConvertMode;
    images: PreparedImage[];
    extraPrompt?: string;
    pin?: string | null;
    signal?: AbortSignal;
  }): Promise<ConvertSuccessResponse> {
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
        mode: params.mode,
        images: params.images.map((img) => ({
          mimeType: img.mimeType,
          data: img.data,
        })),
        extraPrompt: params.extraPrompt?.trim() || undefined,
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
      throw new ConvertApiError(
        err?.error || 'REQUEST_FAILED',
        err?.message || `요청 처리에 실패했습니다 (${response.status})`,
        response.status,
      );
    }

    return payload as ConvertSuccessResponse;
  },
};
