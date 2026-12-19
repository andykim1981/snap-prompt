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
}

export interface ConvertSuccessResponse {
  text: string;
  model: string;
  fallbacks?: FallbackTraceItem[];
}

export interface ConvertErrorResponse {
  error: string;
  message: string;
}

export type ToastTone = 'default' | 'success' | 'error';

export interface ToastMessage {
  id: number;
  text: string;
  tone: ToastTone;
}
