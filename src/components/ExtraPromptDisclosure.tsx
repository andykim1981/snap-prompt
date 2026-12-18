import { ChevronDown, X } from 'lucide-react';

interface ExtraPromptDisclosureProps {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}

export function ExtraPromptDisclosure({
  value,
  onChange,
  disabled = false,
}: ExtraPromptDisclosureProps) {
  return (
    <details className="group rounded-xl border border-border-subtle bg-bg-surface">
      <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 px-3.5 py-2.5 text-[14px] font-medium text-text-secondary select-none transition-colors duration-150 hover:text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
        <span className="flex items-center gap-2">
          <span>추가 요청 1줄</span>
          {value.trim().length > 0 && (
            <span className="text-[12px] text-accent">입력됨</span>
          )}
        </span>
        <ChevronDown
          size={16}
          strokeWidth={1.5}
          className="text-text-muted transition-transform duration-150 ease-snappy group-open:rotate-180 motion-reduce:transition-none"
        />
      </summary>

      <div className="border-t border-border-subtle px-3 pb-3 pt-2.5">
        <div className="relative flex items-center">
          <input
            type="text"
            value={value}
            disabled={disabled}
            maxLength={500}
            onChange={(e) => onChange(e.target.value)}
            placeholder="예: 원인 후보 2개와 바로 실행할 수정 명령만 정리"
            aria-label="추가 요청 1줄"
            className="min-h-11 w-full rounded-[10px] border border-border-subtle bg-bg-base pl-3 pr-10 text-base text-text-primary placeholder:text-text-muted transition-colors duration-150 focus:border-accent focus:outline-none disabled:opacity-50"
          />
          {value.length > 0 && !disabled && (
            <button
              type="button"
              onClick={() => onChange('')}
              aria-label="추가 요청 지우기"
              className="absolute right-0 flex h-11 w-11 items-center justify-center text-text-muted hover:text-text-primary"
            >
              <X size={16} strokeWidth={1.5} />
            </button>
          )}
        </div>
      </div>
    </details>
  );
}
