import { KeyRound } from 'lucide-react';

interface HeaderBarProps {
  autoConvertOnShare: boolean;
  onToggleAutoConvert: () => void;
  hasPin: boolean;
  onOpenPinSheet: () => void;
}

export function HeaderBar({
  autoConvertOnShare,
  onToggleAutoConvert,
  hasPin,
  onOpenPinSheet,
}: HeaderBarProps) {
  return (
    <header className="sticky top-0 z-20 border-b border-border-subtle bg-bg-base/90 backdrop-blur-md pt-[env(safe-area-inset-top)]">
      <div className="mx-auto flex h-14 w-full max-w-[520px] items-center justify-between gap-3 px-4">
        <div className="flex items-center gap-2">
          <span className="inline-block h-2 w-2 rounded-[2px] bg-accent" aria-hidden="true" />
          <h1 className="text-[16px] font-semibold tracking-tight text-text-primary">
            Snap Prompt
          </h1>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            role="switch"
            aria-checked={autoConvertOnShare}
            onClick={onToggleAutoConvert}
            className="flex min-h-11 items-center gap-2 rounded-[10px] px-2.5 text-[13px] font-medium text-text-secondary transition-colors duration-150 hover:text-text-primary active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <span>공유 시 자동 변환</span>
            <span
              className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors duration-150 motion-reduce:transition-none ${
                autoConvertOnShare
                  ? 'border-accent bg-accent'
                  : 'border-border-strong bg-bg-elevated'
              }`}
              aria-hidden="true"
            >
              <span
                className={`inline-block h-3.5 w-3.5 rounded-full transition-transform duration-150 ease-snappy motion-reduce:transition-none ${
                  autoConvertOnShare
                    ? 'translate-x-[18px] bg-accent-fg'
                    : 'translate-x-[2px] bg-text-secondary'
                }`}
              />
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenPinSheet}
            aria-label={hasPin ? 'PIN 설정 변경' : 'PIN 설정'}
            title={hasPin ? 'PIN 저장됨' : 'PIN 설정'}
            className={`flex h-11 w-11 items-center justify-center rounded-[10px] border transition-colors duration-150 active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
              hasPin
                ? 'border-accent/40 bg-bg-surface text-accent'
                : 'border-transparent bg-transparent text-text-secondary hover:bg-bg-surface hover:text-text-primary'
            }`}
          >
            <KeyRound size={18} strokeWidth={1.5} />
          </button>
        </div>
      </div>
    </header>
  );
}
