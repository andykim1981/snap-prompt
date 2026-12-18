import { Check, Copy, Loader2, Play, RotateCcw } from 'lucide-react';

interface ActionDockProps {
  hasImages: boolean;
  hasResult: boolean;
  isConverting: boolean;
  isPreparing: boolean;
  justCopied: boolean;
  onConvert: () => void;
  onCopy: () => void;
  onReset: () => void;
}

export function ActionDock({
  hasImages,
  hasResult,
  isConverting,
  isPreparing,
  justCopied,
  onConvert,
  onCopy,
  onReset,
}: ActionDockProps) {
  const canConvert = hasImages && !isConverting && !isPreparing;
  const canReset = (hasImages || hasResult) && !isConverting;

  return (
    <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border-subtle bg-bg-base/90 backdrop-blur-md pb-[calc(12px+env(safe-area-inset-bottom))] pt-3">
      <div className="mx-auto flex w-full max-w-[520px] items-center gap-2 px-4">
        <button
          type="button"
          disabled={!canReset}
          onClick={onReset}
          aria-label="초기화"
          className="flex min-h-12 shrink-0 items-center justify-center gap-1.5 rounded-[10px] border border-border-subtle bg-bg-surface px-3.5 text-[14px] font-medium text-text-secondary transition-colors duration-150 hover:border-border-strong hover:text-text-primary active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-40"
        >
          <RotateCcw size={16} strokeWidth={1.5} />
          <span>초기화</span>
        </button>

        {hasResult ? (
          <>
            <button
              type="button"
              disabled={!canConvert}
              onClick={onConvert}
              className="flex min-h-12 shrink-0 items-center justify-center gap-1.5 rounded-[10px] border border-border-subtle bg-bg-surface px-3.5 text-[14px] font-medium text-text-primary transition-colors duration-150 hover:border-border-strong active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-40"
            >
              {isConverting ? (
                <Loader2 size={16} strokeWidth={1.5} className="animate-spin" />
              ) : (
                <Play size={16} strokeWidth={1.5} />
              )}
              <span>변환 시작</span>
            </button>

            <button
              type="button"
              onClick={onCopy}
              className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-[10px] bg-accent px-4 text-[15px] font-semibold text-accent-fg transition-colors duration-150 hover:bg-accent-hover active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {justCopied ? (
                <>
                  <Check size={18} strokeWidth={2} />
                  <span>복사됨</span>
                </>
              ) : (
                <>
                  <Copy size={18} strokeWidth={1.75} />
                  <span>결과 복사</span>
                </>
              )}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={!canConvert}
              onClick={onConvert}
              className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-[10px] bg-accent px-4 text-[15px] font-semibold text-accent-fg transition-colors duration-150 hover:bg-accent-hover active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:bg-bg-elevated disabled:text-text-muted"
            >
              {isConverting ? (
                <>
                  <Loader2 size={18} strokeWidth={1.75} className="animate-spin" />
                  <span>변환 중...</span>
                </>
              ) : (
                <>
                  <Play size={17} strokeWidth={1.75} />
                  <span>변환 시작</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled
              className="flex min-h-12 shrink-0 items-center justify-center gap-1.5 rounded-[10px] border border-border-subtle bg-bg-surface px-3.5 text-[14px] font-medium text-text-muted opacity-40"
            >
              <Copy size={16} strokeWidth={1.5} />
              <span>결과 복사</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
}
