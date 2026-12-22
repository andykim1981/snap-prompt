import { ChevronDown, Copy, Trash2 } from 'lucide-react';
import type { RunLogEntry } from '@/types';

interface RunLogDisclosureProps {
  logs: RunLogEntry[];
  onCopyLogs: () => void;
  onClearLogs: () => void;
}

function formatClock(timestamp: number): string {
  const d = new Date(timestamp);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}초`;
}

export function RunLogDisclosure({
  logs,
  onCopyLogs,
  onClearLogs,
}: RunLogDisclosureProps) {
  return (
    <details className="group rounded-xl border border-border-subtle bg-bg-surface">
      <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 px-3.5 py-2.5 text-[14px] font-medium text-text-secondary select-none transition-colors duration-150 hover:text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
        <span className="flex items-center gap-2 tabular-nums">
          <span>실행 로그</span>
          <span className="text-[12px] text-text-muted">{logs.length}</span>
        </span>
        <ChevronDown
          size={16}
          strokeWidth={1.5}
          className="text-text-muted transition-transform duration-150 ease-snappy group-open:rotate-180 motion-reduce:transition-none"
        />
      </summary>

      <div className="border-t border-border-subtle px-3 pb-3 pt-2.5">
        {logs.length === 0 ? (
          <p className="py-2 text-[13px] text-text-muted">
            아직 기록된 실행 로그가 없습니다. (API 키·이미지·원문은 저장되지 않습니다)
          </p>
        ) : (
          <div className="space-y-2.5">
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={onCopyLogs}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-[8px] border border-border-subtle bg-bg-elevated px-3 text-[13px] font-medium text-text-primary transition-colors duration-150 hover:border-border-strong active:scale-[0.98] motion-reduce:transition-none"
              >
                <Copy size={14} strokeWidth={1.5} />
                <span>로그 복사</span>
              </button>
              <button
                type="button"
                onClick={onClearLogs}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-[8px] border border-border-subtle bg-bg-elevated px-3 text-[13px] font-medium text-text-secondary transition-colors duration-150 hover:border-border-strong hover:text-text-primary active:scale-[0.98] motion-reduce:transition-none"
              >
                <Trash2 size={14} strokeWidth={1.5} />
                <span>지우기</span>
              </button>
            </div>

            <div className="max-h-60 space-y-2 overflow-y-auto pr-0.5">
              {logs.map((item) => {
                const statusTone =
                  item.status === 'ok'
                    ? 'text-success'
                    : item.status === 'warn'
                      ? 'text-accent'
                      : 'text-danger';
                const statusLabel =
                  item.status === 'ok'
                    ? '정상'
                    : item.status === 'warn'
                      ? item.loopDetected
                        ? '루프중단'
                        : '잘림경고'
                      : '오류';

                return (
                  <div
                    key={item.id}
                    className="rounded-[10px] border border-border-subtle bg-bg-base px-3 py-2 font-mono text-[11px] leading-relaxed text-text-secondary tabular-nums"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="flex items-center gap-2">
                        <span className="text-text-muted">{formatClock(item.timestamp)}</span>
                        <span className={`font-semibold ${statusTone}`}>{statusLabel}</span>
                        <span>{item.model ?? '-'}</span>
                      </span>
                      <span className="text-text-muted">
                        {item.imageCount}장
                        {item.chars > 0 ? ` · ${item.chars.toLocaleString('ko-KR')}자` : ''}
                        {item.durationMs !== null ? ` · ${formatSeconds(item.durationMs)}` : ''}
                      </span>
                    </div>

                    {item.outputTokens !== null && (
                      <div className="mt-0.5 text-text-muted">
                        토큰: 출력 {item.outputTokens.toLocaleString('ko-KR')}
                        {item.thoughtsTokens !== null
                          ? ` / 추론 ${item.thoughtsTokens.toLocaleString('ko-KR')}`
                          : ''}
                      </div>
                    )}

                    {item.fallbacks.length > 0 && (
                      <div className="mt-0.5 text-text-muted">
                        폴백:{' '}
                        {item.fallbacks
                          .map((f) =>
                            f.durationMs !== undefined
                              ? `${f.model}(${f.reason}, ${formatSeconds(f.durationMs)})`
                              : `${f.model}(${f.reason})`,
                          )
                          .join(' → ')}
                      </div>
                    )}

                    {item.loopDetected && item.loopPattern && (
                      <div className="mt-0.5 text-accent">
                        루프 패턴: &quot;{item.loopPattern}&quot;
                      </div>
                    )}

                    {item.errorMessage && (
                      <div className="mt-0.5 text-danger">
                        {item.errorCode ? `[${item.errorCode}] ` : ''}
                        {item.errorMessage}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </details>
  );
}
