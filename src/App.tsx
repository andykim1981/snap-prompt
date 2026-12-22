import { useCallback, useEffect, useRef, useState } from 'react';
import { ActionDock } from '@/components/ActionDock';
import { ExtraPromptDisclosure } from '@/components/ExtraPromptDisclosure';
import { HeaderBar } from '@/components/HeaderBar';
import { ImageTray } from '@/components/ImageTray';
import { PinSheet } from '@/components/PinSheet';
import { ResultPanel } from '@/components/ResultPanel';
import { RunLogDisclosure } from '@/components/RunLogDisclosure';
import { ToastBanner } from '@/components/ToastBanner';
import {
  clipboardService,
  ConvertApiError,
  convertApiService,
  hapticsService,
  mediaService,
  modelsConfigService,
  runLogService,
  shareTargetService,
  storageService,
} from '@/services';
import type { FallbackTraceItem, PreparedImage, RunLogEntry, ToastMessage, ToastTone } from '@/types';

function loadInitialAutoConvert(): boolean {
  const saved = storageService.get(storageService.KEYS.AUTO_CONVERT);
  if (saved === null) return true;
  return saved !== 'false';
}

export function App() {
  const [autoConvertOnShare, setAutoConvertOnShare] = useState<boolean>(loadInitialAutoConvert);
  const [pin, setPin] = useState<string>(() => storageService.get(storageService.KEYS.PIN) ?? '');

  const [images, setImages] = useState<PreparedImage[]>([]);
  const [extraPrompt, setExtraPrompt] = useState<string>('');
  const [result, setResult] = useState<string>('');
  const [modelUsed, setModelUsed] = useState<string | null>(null);
  const [truncated, setTruncated] = useState<boolean>(false);
  const [loopDetected, setLoopDetected] = useState<boolean>(false);
  const [loopPattern, setLoopPattern] = useState<string | null>(null);
  const [durationMs, setDurationMs] = useState<number | null>(null);
  const [totalDurationMs, setTotalDurationMs] = useState<number | null>(null);
  const [outputTokens, setOutputTokens] = useState<number | null>(null);
  const [thoughtsTokens, setThoughtsTokens] = useState<number | null>(null);
  const [fallbacks, setFallbacks] = useState<FallbackTraceItem[]>([]);
  const [runLogs, setRunLogs] = useState<RunLogEntry[]>(() => runLogService.list());
  const [autoCopied, setAutoCopied] = useState<boolean | null>(null);
  const [justCopied, setJustCopied] = useState<boolean>(false);

  const [isPreparing, setIsPreparing] = useState<boolean>(false);
  const [isConverting, setIsConverting] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [pinSheetOpen, setPinSheetOpen] = useState<boolean>(false);
  const [pinReason, setPinReason] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRetryRef = useRef<boolean>(false);

  const latestRef = useRef({
    autoConvertOnShare,
    pin,
    images,
    extraPrompt,
  });
  latestRef.current = { autoConvertOnShare, pin, images, extraPrompt };

  const showToast = useCallback((text: string, tone: ToastTone = 'default') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ id: Date.now(), text, tone });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
    }, 2400);
  }, []);

  const flashCopiedState = useCallback(() => {
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    setJustCopied(true);
    copyTimerRef.current = setTimeout(() => {
      setJustCopied(false);
    }, 2000);
  }, []);

  const runConvert = useCallback(
    async (override?: { images?: PreparedImage[]; pin?: string }) => {
      const targetImages = override?.images ?? latestRef.current.images;
      const targetPin = override?.pin ?? latestRef.current.pin;
      const targetExtra = latestRef.current.extraPrompt;

      if (targetImages.length === 0) {
        showToast('먼저 사진을 선택하거나 붙여넣어 주세요', 'error');
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setIsConverting(true);
      setErrorMessage(null);
      setAutoCopied(null);
      setJustCopied(false);

      try {
        const response = await convertApiService.convert({
          images: targetImages,
          extraPrompt: targetExtra,
          pin: targetPin,
          signal: controller.signal,
        });

        const isTruncated = Boolean(response.truncated);
        const isLoop = Boolean(response.loopDetected);
        const pattern = response.loopPattern ?? null;
        const mergedFallbacks = response.fallbacks ?? [];

        setResult(response.text);
        setModelUsed(response.model);
        setTruncated(isTruncated);
        setLoopDetected(isLoop);
        setLoopPattern(pattern);
        setDurationMs(response.durationMs ?? null);
        setTotalDurationMs(response.totalDurationMs ?? null);
        setOutputTokens(response.outputTokens ?? null);
        setThoughtsTokens(response.thoughtsTokens ?? null);
        setFallbacks(mergedFallbacks);

        setRunLogs(
          runLogService.append({
            status: isTruncated || isLoop ? 'warn' : 'ok',
            imageCount: targetImages.length,
            model: response.model,
            chars: response.text.length,
            durationMs: response.durationMs ?? null,
            totalDurationMs: response.totalDurationMs ?? null,
            outputTokens: response.outputTokens ?? null,
            thoughtsTokens: response.thoughtsTokens ?? null,
            truncated: isTruncated,
            loopDetected: isLoop,
            loopPattern: pattern,
            fallbacks: mergedFallbacks,
          }),
        );

        if (isTruncated || isLoop) {
          setAutoCopied(false);
          hapticsService.error();
          showToast(
            isLoop
              ? '반복 루프 감지 · 자동 복사가 차단되었습니다'
              : '최대 토큰 도달(잘림) · 자동 복사가 차단되었습니다',
            'error',
          );
        } else {
          const copied = await clipboardService.writeText(response.text, false);
          setAutoCopied(copied);

          if (copied) {
            flashCopiedState();
            hapticsService.confirm();
            showToast('변환 완료 · 클립보드에 복사됨', 'success');
          } else {
            hapticsService.tap();
            showToast('변환 완료 · 하단 [결과 복사]를 탭하세요', 'default');
          }
        }
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
          return;
        }

        if (
          error instanceof ConvertApiError &&
          (error.code === 'PIN_REQUIRED' || error.code === 'INVALID_PIN')
        ) {
          pendingRetryRef.current = true;
          setPinReason(error.message);
          setPinSheetOpen(true);
          hapticsService.error();
          return;
        }

        const msg =
          error instanceof Error
            ? error.message
            : '변환 중 오류가 발생했습니다. 다시 시도해 주세요.';
        setErrorMessage(msg);
        setRunLogs(
          runLogService.append({
            status: 'error',
            imageCount: targetImages.length,
            model: null,
            chars: 0,
            durationMs: null,
            totalDurationMs: null,
            outputTokens: null,
            thoughtsTokens: null,
            truncated: false,
            loopDetected: false,
            fallbacks: error instanceof ConvertApiError ? error.fallbacks : [],
            errorCode: error instanceof ConvertApiError ? error.code : 'CLIENT_ERROR',
            errorMessage: msg,
          }),
        );
        hapticsService.error();
        showToast(msg, 'error');
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        setIsConverting(false);
      }
    },
    [flashCopiedState, showToast],
  );

  const handleAddFiles = useCallback(
    async (
      files: FileList | File[],
      options?: { replaceExisting?: boolean; triggerAutoConvert?: boolean },
    ) => {
      const replaceExisting = options?.replaceExisting ?? false;
      const currentCount = replaceExisting ? 0 : latestRef.current.images.length;
      const remaining = mediaService.MAX_IMAGES - currentCount;

      if (remaining <= 0) {
        showToast(`최대 ${mediaService.MAX_IMAGES}장까지 첨부할 수 있습니다`, 'error');
        return;
      }

      setIsPreparing(true);
      setErrorMessage(null);
      try {
        const prepared = await mediaService.prepareImages(files, remaining);
        if (prepared.length === 0) {
          showToast('이미지 파일만 추가할 수 있습니다', 'error');
          return;
        }

        const nextImages = replaceExisting
          ? prepared
          : [...latestRef.current.images, ...prepared];

        setImages(nextImages);
        setResult('');
        setTruncated(false);
        setLoopDetected(false);
        setLoopPattern(null);
        setDurationMs(null);
        setTotalDurationMs(null);
        setOutputTokens(null);
        setThoughtsTokens(null);
        setFallbacks([]);
        setAutoCopied(null);
        setJustCopied(false);
        hapticsService.tap();

        if (options?.triggerAutoConvert && latestRef.current.autoConvertOnShare) {
          void runConvert({ images: nextImages });
        }
      } catch (error) {
        const msg =
          error instanceof Error ? error.message : '이미지 최적화 중 오류가 발생했습니다.';
        setErrorMessage(msg);
        hapticsService.error();
        showToast(msg, 'error');
      } finally {
        setIsPreparing(false);
      }
    },
    [runConvert, showToast],
  );

  // Consume shared images from Service Worker Cache Storage on mount and resume
  const checkSharedImages = useCallback(async () => {
    const params = new URLSearchParams(window.location.search);
    const sharedStatus = params.get('shared');

    if (sharedStatus) {
      window.history.replaceState({}, '', '/');
    }

    if (sharedStatus === 'error') {
      showToast('공유된 이미지를 불러오지 못했습니다', 'error');
      return;
    }

    const sharedFiles = await shareTargetService.consumeSharedFiles();
    if (sharedFiles.length > 0) {
      await handleAddFiles(sharedFiles, {
        replaceExisting: true,
        triggerAutoConvert: true,
      });
    }
  }, [handleAddFiles, showToast]);

  useEffect(() => {
    void modelsConfigService.warmup();
  }, []);

  useEffect(() => {
    void checkSharedImages();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkSharedImages();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [checkSharedImages]);

  // PC Ctrl+V paste support
  useEffect(() => {
    const handlePaste = (event: ClipboardEvent) => {
      const items = event.clipboardData?.items;
      if (!items) return;

      const imageFiles: File[] = [];
      for (const item of Array.from(items)) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) imageFiles.push(file);
        }
      }

      if (imageFiles.length > 0) {
        event.preventDefault();
        void handleAddFiles(imageFiles);
      }
    };

    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [handleAddFiles]);

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handleToggleAutoConvert = () => {
    const next = !autoConvertOnShare;
    setAutoConvertOnShare(next);
    storageService.set(storageService.KEYS.AUTO_CONVERT, String(next));
    hapticsService.tap();
  };

  const handleRemoveImage = (id: string) => {
    setImages((prev) => prev.filter((item) => item.id !== id));
    hapticsService.tap();
  };

  const handleCopyResult = async () => {
    if (!result) return;
    const copied = await clipboardService.writeText(result, true);
    if (copied) {
      setAutoCopied(true);
      flashCopiedState();
      hapticsService.confirm();
      showToast('복사됨', 'success');
    } else {
      hapticsService.error();
      showToast('클립보드 복사에 실패했습니다', 'error');
    }
  };

  const handleReset = () => {
    abortRef.current?.abort();
    setImages([]);
    setExtraPrompt('');
    setResult('');
    setModelUsed(null);
    setTruncated(false);
    setLoopDetected(false);
    setLoopPattern(null);
    setDurationMs(null);
    setTotalDurationMs(null);
    setOutputTokens(null);
    setThoughtsTokens(null);
    setFallbacks([]);
    setAutoCopied(null);
    setJustCopied(false);
    setErrorMessage(null);
    hapticsService.tap();
  };

  const handleSavePin = (nextPin: string) => {
    setPin(nextPin);
    storageService.set(storageService.KEYS.PIN, nextPin);
    setPinSheetOpen(false);
    setPinReason(null);
    hapticsService.tap();

    if (pendingRetryRef.current) {
      pendingRetryRef.current = false;
      void runConvert({ pin: nextPin });
    } else {
      showToast('PIN이 저장되었습니다', 'success');
    }
  };

  const handleClearPin = () => {
    setPin('');
    storageService.remove(storageService.KEYS.PIN);
    setPinSheetOpen(false);
    setPinReason(null);
    pendingRetryRef.current = false;
    hapticsService.tap();
    showToast('저장된 PIN을 삭제했습니다', 'default');
  };

  const handleCopyLogs = async () => {
    if (runLogs.length === 0) return;
    const formatted = runLogService.formatForCopy(runLogs);
    const copied = await clipboardService.writeText(formatted, true);
    if (copied) {
      hapticsService.confirm();
      showToast('실행 로그가 복사되었습니다', 'success');
    } else {
      hapticsService.error();
      showToast('로그 복사에 실패했습니다', 'error');
    }
  };

  const handleClearLogs = () => {
    setRunLogs(runLogService.clear());
    hapticsService.tap();
    showToast('실행 로그를 지웠습니다', 'default');
  };

  return (
    <div className="flex min-h-dvh flex-col bg-bg-base text-text-primary">
      <HeaderBar
        autoConvertOnShare={autoConvertOnShare}
        onToggleAutoConvert={handleToggleAutoConvert}
        hasPin={pin.length > 0}
        onOpenPinSheet={() => {
          pendingRetryRef.current = false;
          setPinReason(null);
          setPinSheetOpen(true);
        }}
      />

      <main className="mx-auto flex w-full max-w-[520px] flex-1 flex-col gap-3 px-4 pb-[calc(92px+env(safe-area-inset-bottom))] pt-3">
        <ImageTray
          images={images}
          maxImages={mediaService.MAX_IMAGES}
          isPreparing={isPreparing}
          disabled={isConverting}
          onAddFiles={(files) => void handleAddFiles(files)}
          onRemoveImage={handleRemoveImage}
        />

        <ExtraPromptDisclosure
          value={extraPrompt}
          onChange={setExtraPrompt}
          disabled={isConverting}
        />

        <ResultPanel
          result={result}
          modelUsed={modelUsed}
          truncated={truncated}
          loopDetected={loopDetected}
          loopPattern={loopPattern}
          durationMs={durationMs}
          totalDurationMs={totalDurationMs}
          outputTokens={outputTokens}
          thoughtsTokens={thoughtsTokens}
          fallbacks={fallbacks}
          autoCopied={autoCopied}
          isConverting={isConverting}
          errorMessage={errorMessage}
          hasImages={images.length > 0}
          onRetry={() => void runConvert()}
        />

        <RunLogDisclosure
          logs={runLogs}
          onCopyLogs={() => void handleCopyLogs()}
          onClearLogs={handleClearLogs}
        />
      </main>

      <ToastBanner toast={toast} />

      <ActionDock
        hasImages={images.length > 0}
        hasResult={result.length > 0}
        isConverting={isConverting}
        isPreparing={isPreparing}
        justCopied={justCopied}
        onConvert={() => void runConvert()}
        onCopy={() => void handleCopyResult()}
        onReset={handleReset}
      />

      <PinSheet
        open={pinSheetOpen}
        initialPin={pin}
        reasonMessage={pinReason}
        onSave={handleSavePin}
        onClear={handleClearPin}
        onClose={() => {
          pendingRetryRef.current = false;
          setPinSheetOpen(false);
        }}
      />
    </div>
  );
}

export default App;
