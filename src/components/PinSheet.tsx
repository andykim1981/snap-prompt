import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

interface PinSheetProps {
  open: boolean;
  initialPin: string;
  reasonMessage?: string | null;
  onSave: (pin: string) => void;
  onClear: () => void;
  onClose: () => void;
}

export function PinSheet({
  open,
  initialPin,
  reasonMessage,
  onSave,
  onClear,
  onClose,
}: PinSheetProps) {
  const [pinInput, setPinInput] = useState(initialPin);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setPinInput(initialPin);
      const timer = setTimeout(() => inputRef.current?.focus(), 60);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [open, initialPin]);

  if (!open) return null;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = pinInput.trim();
    if (!trimmed) {
      onClear();
      return;
    }
    onSave(trimmed);
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/75 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pin-sheet-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[520px] rounded-t-[20px] border-t border-border-subtle bg-bg-surface px-4 pb-[calc(20px+env(safe-area-inset-bottom))] pt-4">
        <div className="flex items-center justify-between gap-2">
          <h2 id="pin-sheet-title" className="text-[16px] font-semibold text-text-primary">
            접근 PIN 설정
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="닫기"
            className="flex h-11 w-11 items-center justify-center rounded-[10px] text-text-secondary hover:bg-bg-elevated hover:text-text-primary"
          >
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>

        <p className="mt-1 text-[13px] leading-relaxed text-text-secondary">
          {reasonMessage ||
            '서버에 APP_PIN이 설정된 경우 최초 1회 입력하면 이 기기에 저장됩니다.'}
        </p>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <input
            ref={inputRef}
            type="password"
            inputMode="text"
            autoComplete="off"
            value={pinInput}
            onChange={(e) => setPinInput(e.target.value)}
            placeholder="PIN 입력"
            aria-label="접근 PIN"
            className="min-h-12 w-full rounded-[10px] border border-border-strong bg-bg-base px-3.5 text-base text-text-primary placeholder:text-text-muted focus:border-accent focus:outline-none"
          />

          <div className="flex items-center gap-2">
            {initialPin && (
              <button
                type="button"
                onClick={onClear}
                className="min-h-12 rounded-[10px] border border-border-subtle bg-bg-elevated px-4 text-[14px] font-medium text-text-secondary transition-colors duration-150 hover:text-text-primary active:scale-[0.98] motion-reduce:transition-none"
              >
                저장 삭제
              </button>
            )}
            <button
              type="submit"
              className="min-h-12 flex-1 rounded-[10px] bg-accent px-4 text-[15px] font-semibold text-accent-fg transition-colors duration-150 hover:bg-accent-hover active:scale-[0.98] motion-reduce:transition-none"
            >
              저장 후 계속
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
