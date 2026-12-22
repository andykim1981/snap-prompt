import { AlertCircle, AlertTriangle, Check, Loader2, RotateCw } from 'lucide-react';
import type { FallbackTraceItem } from '@/types';

interface ResultPanelProps {
  result: string;
  modelUsed: string | null;
  truncated: boolean;
  loopDetected: boolean;
  loopPattern: string | null;
  durationMs: number | null;
  totalDurationMs: number | null;
  outputTokens: number | null;
  thoughtsTokens: number | null;
  fallbacks: FallbackTraceItem[];
  autoCopied: boolean | null;
  isConverting: boolean;
  errorMessage: string | null;
  hasImages: boolean;
  onRetry: () => void;
}

function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}초`;
}

export function ResultPanel({
  result,
  modelUsed,
  truncated,
  loopDetected,
  loopPattern,
  durationMs,
  totalDurationMs,
  outputTokens,
  thoughtsTokens,
  fallbacks,
  autoCopied,
  isConverting,
  errorMessage,
  hasImages,
  onRetry,
}: ResultPanelProps) {
  if (isConverting) {
    return (
      <section
        aria-live="polite"
        aria-busy="true"
        className="rounded-2xl border border-border-subtle bg-bg-surface p-4"
      >
        <div className="flex items-center gap-2.5 text-[14px] font-medium text-text-primary">
          <Loader2 size={18} strokeWidth={1.5} className="animate-spin text-accent" />
          <span>원문 전사 중...</span>
        </div>
        <div className="mt-4 space-y-2.5" aria-hidden="true">
          <div className="h-3.5 w-2/5 rounded bg-bg-elevated" />
          <div className="h-3 w-full rounded bg-bg-elevated" />
          <div className="h-3 w-11/12 rounded bg-bg-elevated" />
          <div className="h-3 w-3/4 rounded bg-bg-elevated" />
        </div>
      </section>
    );
  }

  if (errorMessage) {
    return (
      <section
        role="alert"
        className="rounded-2xl border border-danger/35 bg-bg-surface p-4"
      >
        <div className="flex items-start gap-2.5">
          <AlertCircle size={18} strokeWidth={1.5} className="mt-0.5 shrink-0 text-danger" />
          <div className="min-w-0 flex-1 space-y-3">
            <p className="text-[14px] leading-relaxed text-text-primary">{errorMessage}</p>
            {hasImages && (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-[10px] border border-border-strong bg-bg-elevated px-3.5 text-[14px] font-medium text-text-primary transition-colors duration-150 hover:border-accent active:scale-[0.98] motion-reduce:transition-none"
              >
                <RotateCw size={15} strokeWidth={1.5} />
                <span>다시 시도</span>
              </button>
            )}
          </div>
        </div>
      </section>
    );
  }

  if (!result) {
    return (
      <section className="rounded-2xl border border-border-subtle bg-bg-surface p-4">
        <p className="text-[14px] leading-relaxed text-text-secondary">
          코드, 터미널, 오류 로그, 문서, 표, 설정 화면을 올리면 요약·생략 없이 보이는 글자를 100% 그대로 전사합니다.
        </p>
      </section>
    );
  }

  const seconds = durationMs && durationMs > 0 ? durationMs / 1000 : null;
  const charsPerSec = seconds ? Math.round(result.length / seconds) : null;
  const totalGenTokens =
    outputTokens !== null ? outputTokens + (thoughtsTokens ?? 0) : null;
  const tokensPerSec =
    seconds && totalGenTokens !== null ? Math.round(totalGenTokens / seconds) : null;

  return (
    <section
      aria-label="전사 결과"
      className="rounded-2xl border border-border-subtle bg-bg-surface"
    >
      <div className="border-b border-border-subtle px-4 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[13px] font-medium">
            {autoCopied === true ? (
              <span className="inline-flex items-center gap-1 text-success">
                <Check size={15} strokeWidth={1.75} />
                <span>클립보드 자동 복사 완료</span>
              </span>
            ) : autoCopied === false ? (
              <span className="text-accent">하단 [결과 복사] 버튼으로 바로 복사하세요</span>
            ) : (
              <span className="text-text-secondary">전사 완료</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-text-muted tabular-nums">
            {modelUsed && <span className="font-mono text-text-secondary">{modelUsed}</span>}
            <span>{result.length.toLocaleString('ko-KR')}자</span>
            {durationMs !== null && <span>{formatSeconds(durationMs)}</span>}
            {charsPerSec !== null && <span>{charsPerSec.toLocaleString('ko-KR')}자/초</span>}
          </div>
        </div>

        {(outputTokens !== null || thoughtsTokens !== null) && (
          <p className="mt-1 font-mono text-[11px] leading-snug text-text-muted tabular-nums">
            토큰: 출력 {(outputTokens ?? 0).toLocaleString('ko-KR')}
            {thoughtsTokens !== null ? ` · 추론 ${thoughtsTokens.toLocaleString('ko-KR')}` : ''}
            {tokensPerSec !== null ? ` · ${tokensPerSec.toLocaleString('ko-KR')} tok/s` : ''}
          </p>
        )}

        {fallbacks.length > 0 && (
          <p className="mt-1 font-mono text-[11px] leading-snug text-text-muted tabular-nums">
            폴백:{' '}
            {fallbacks
              .map((item) =>
                item.durationMs !== undefined
                  ? `${item.model}(${item.reason}, ${formatSeconds(item.durationMs)})`
                  : `${item.model}(${item.reason})`,
              )
              .join(' → ')}
            {totalDurationMs !== null ? ` · 총 ${formatSeconds(totalDurationMs)}` : ''}
          </p>
        )}
      </div>

      {loopDetected && (
        <div
          role="alert"
          className="flex items-start gap-2 border-b border-danger/35 bg-danger/10 px-4 py-2.5 text-[13px] font-medium text-danger"
        >
          <AlertTriangle size={16} strokeWidth={1.75} className="mt-0.5 shrink-0" />
          <span>
            반복 출력 루프가 감지되어 자동 중단하고 반복 구간을 제거했습니다(자동 복사 차단).
            {loopPattern ? ` 감지 패턴: "${loopPattern}"` : ''} 내용을 확인하거나 확대 분할 촬영해 주세요.
          </span>
        </div>
      )}

      {truncated && (
        <div
          role="alert"
          className="flex items-start gap-2 border-b border-danger/35 bg-danger/10 px-4 py-2.5 text-[13px] font-medium text-danger"
        >
          <AlertTriangle size={16} strokeWidth={1.75} className="mt-0.5 shrink-0" />
          <span>
            출력이 최대 토큰 한도(16,384)에 도달해 뒷부분이 잘렸습니다(자동 복사 차단). 화면을 나눠서 다시 찍어 주세요.
          </span>
        </div>
      )}

      <pre className="max-h-[48dvh] overflow-y-auto whitespace-pre-wrap break-words px-4 py-3.5 font-sans text-[14px] leading-[1.65] text-text-primary select-text">
        {result}
      </pre>
    </section>
  );
}
