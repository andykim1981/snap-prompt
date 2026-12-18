import type { ToastMessage } from '@/types';

interface ToastBannerProps {
  toast: ToastMessage | null;
}

export function ToastBanner({ toast }: ToastBannerProps) {
  if (!toast) return null;

  const borderTone =
    toast.tone === 'success'
      ? 'border-success/40 text-text-primary'
      : toast.tone === 'error'
        ? 'border-danger/45 text-text-primary'
        : 'border-border-strong text-text-primary';

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-[calc(84px+env(safe-area-inset-bottom))] z-30 flex justify-center px-4"
    >
      <div
        className={`max-w-[460px] rounded-[10px] border bg-bg-elevated px-4 py-2.5 text-[14px] font-medium shadow-lg ${borderTone}`}
      >
        {toast.text}
      </div>
    </div>
  );
}
