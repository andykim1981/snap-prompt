import { useRef, useState } from 'react';
import { Camera, ImagePlus, Plus, X } from 'lucide-react';
import type { PreparedImage } from '@/types';

interface ImageTrayProps {
  images: PreparedImage[];
  maxImages: number;
  isPreparing: boolean;
  disabled?: boolean;
  onAddFiles: (files: FileList | File[]) => void;
  onRemoveImage: (id: string) => void;
}

function formatSizeKb(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))}KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

export function ImageTray({
  images,
  maxImages,
  isPreparing,
  disabled = false,
  onAddFiles,
  onRemoveImage,
}: ImageTrayProps) {
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  const canAddMore = images.length < maxImages && !disabled && !isPreparing;

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (event.target.files && event.target.files.length > 0) {
      onAddFiles(event.target.files);
    }
    event.target.value = '';
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    if (!canAddMore) return;
    if (event.dataTransfer.files && event.dataTransfer.files.length > 0) {
      onAddFiles(event.dataTransfer.files);
    }
  };

  return (
    <section
      aria-label="이미지 입력"
      onDragOver={(e) => {
        e.preventDefault();
        if (canAddMore) setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
      className={`rounded-2xl border bg-bg-surface p-3 transition-colors duration-150 motion-reduce:transition-none ${
        isDragging ? 'border-accent' : 'border-border-subtle'
      }`}
    >
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={handleFileChange}
        className="sr-only"
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFileChange}
        className="sr-only"
      />

      {images.length === 0 ? (
        <div className="flex flex-col gap-2">
          <button
            type="button"
            disabled={!canAddMore}
            onClick={() => galleryInputRef.current?.click()}
            className="flex min-h-[120px] w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border-strong bg-bg-base px-4 py-5 text-center transition-colors duration-150 hover:border-accent active:scale-[0.99] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
          >
            <ImagePlus size={22} strokeWidth={1.5} className="text-accent" />
            <div className="space-y-1">
              <p className="text-[15px] font-semibold text-text-primary">
                {isPreparing ? '이미지 최적화 중...' : '사진 선택 또는 붙여넣기'}
              </p>
              <p className="text-[13px] leading-relaxed text-text-secondary">
                다중 선택 · 갤러리 공유 · PC Ctrl+V 지원 (최대 {maxImages}장)
              </p>
            </div>
          </button>

          <button
            type="button"
            disabled={!canAddMore}
            onClick={() => cameraInputRef.current?.click()}
            className="flex min-h-11 w-full items-center justify-center gap-2 rounded-[10px] border border-border-subtle bg-bg-elevated px-4 text-[14px] font-medium text-text-primary transition-colors duration-150 hover:border-border-strong active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
          >
            <Camera size={16} strokeWidth={1.5} className="text-text-secondary" />
            <span>카메라로 바로 촬영</span>
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-text-secondary tabular-nums">
              선택된 이미지 {images.length}/{maxImages}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!canAddMore}
                onClick={() => cameraInputRef.current?.click()}
                className="flex min-h-9 items-center gap-1.5 rounded-[8px] border border-border-subtle bg-bg-elevated px-2.5 text-[13px] font-medium text-text-primary transition-colors duration-150 hover:border-border-strong active:scale-[0.98] motion-reduce:transition-none disabled:opacity-40"
              >
                <Camera size={15} strokeWidth={1.5} />
                <span>촬영</span>
              </button>
              <button
                type="button"
                disabled={!canAddMore}
                onClick={() => galleryInputRef.current?.click()}
                className="flex min-h-9 items-center gap-1 rounded-[8px] border border-border-subtle bg-bg-elevated px-2.5 text-[13px] font-medium text-text-primary transition-colors duration-150 hover:border-border-strong active:scale-[0.98] motion-reduce:transition-none disabled:opacity-40"
              >
                <Plus size={15} strokeWidth={1.5} />
                <span>추가</span>
              </button>
            </div>
          </div>

          <div className="flex gap-2.5 overflow-x-auto pb-1">
            {images.map((img, index) => (
              <div
                key={img.id}
                className="relative w-[108px] shrink-0 overflow-hidden rounded-[10px] border border-border-subtle bg-bg-base"
              >
                <img
                  src={img.previewUrl}
                  alt={`첨부 이미지 ${index + 1}`}
                  className="h-[84px] w-full object-cover"
                />
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onRemoveImage(img.id)}
                  aria-label={`이미지 ${index + 1} 삭제`}
                  className="absolute right-0.5 top-0.5 flex h-9 w-9 items-center justify-center rounded-[8px] bg-bg-base/80 text-text-primary transition-colors duration-150 hover:bg-bg-base active:scale-[0.95] motion-reduce:transition-none disabled:opacity-40"
                >
                  <X size={16} strokeWidth={1.5} />
                </button>
                <div className="flex items-center justify-between px-2 py-1 text-[11px] text-text-muted tabular-nums">
                  <span>#{index + 1}</span>
                  <span>{formatSizeKb(img.sizeBytes)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
