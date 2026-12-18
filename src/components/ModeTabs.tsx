import { Code2, LayoutList } from 'lucide-react';
import type { ConvertMode } from '@/types';

interface ModeTabsProps {
  mode: ConvertMode;
  onChange: (mode: ConvertMode) => void;
  disabled?: boolean;
}

const MODES: Array<{
  id: ConvertMode;
  label: string;
  sublabel: string;
  Icon: typeof Code2;
}> = [
  {
    id: 'img-to-prompt',
    label: '코드·오류',
    sublabel: 'img-to-prompt',
    Icon: Code2,
  },
  {
    id: 'callcenter-manual',
    label: '매뉴얼 UI 감사',
    sublabel: 'callcenter-manual',
    Icon: LayoutList,
  },
];

export function ModeTabs({ mode, onChange, disabled = false }: ModeTabsProps) {
  return (
    <div
      role="tablist"
      aria-label="변환 모드 선택"
      className="grid grid-cols-2 gap-1 rounded-xl border border-border-subtle bg-bg-surface p-1"
    >
      {MODES.map(({ id, label, sublabel, Icon }) => {
        const active = mode === id;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={disabled}
            onClick={() => onChange(id)}
            className={`relative flex min-h-12 flex-col items-start justify-center rounded-[8px] px-3 py-2 text-left transition-colors duration-150 active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50 ${
              active
                ? 'bg-bg-elevated text-text-primary'
                : 'bg-transparent text-text-secondary hover:text-text-primary'
            }`}
          >
            <span className="flex items-center gap-1.5 text-[14px] font-semibold leading-snug">
              <Icon
                size={16}
                strokeWidth={1.5}
                className={active ? 'text-accent' : 'text-text-muted'}
              />
              <span>{label}</span>
            </span>
            <span className="mt-0.5 font-mono text-[11px] text-text-muted">
              {sublabel}
            </span>
            {active && (
              <span
                className="absolute inset-x-3 bottom-0 h-[2px] rounded-full bg-accent"
                aria-hidden="true"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
