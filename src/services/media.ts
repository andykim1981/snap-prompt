import type { PreparedImage } from '@/types';

const MAX_LONG_EDGE = 1920;
const TALL_MIN_WIDTH = 1280;
const TALL_MAX_LONG_EDGE = 3840;
const JPEG_QUALITY = 0.9;

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('이미지를 읽을 수 없습니다.'));
    img.src = src;
  });
}

function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

async function compressSingleImage(file: File): Promise<PreparedImage> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;

    const longEdge = Math.max(srcW, srcH);
    const isTallScroll = srcH > srcW * 2.2;
    let scale = longEdge > MAX_LONG_EDGE ? MAX_LONG_EDGE / longEdge : 1;

    if (isTallScroll && srcW * scale < TALL_MIN_WIDTH) {
      const widthScale = Math.min(1, TALL_MIN_WIDTH / srcW);
      const heightCapScale = Math.min(1, TALL_MAX_LONG_EDGE / srcH);
      scale = Math.min(widthScale, heightCapScale);
    }

    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('브라우저 캔버스를 초기화할 수 없습니다.');
    }

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
    const commaIndex = dataUrl.indexOf(',');
    const base64 = commaIndex >= 0 ? dataUrl.slice(commaIndex + 1) : dataUrl;
    const sizeBytes = Math.round((base64.length * 3) / 4);

    return {
      id: createId(),
      name: file.name || 'image.jpg',
      mimeType: 'image/jpeg',
      data: base64,
      previewUrl: dataUrl,
      width: targetW,
      height: targetH,
      sizeBytes,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export const mediaService = {
  MAX_IMAGES: 10,
  async prepareImages(files: FileList | File[], maxRemaining: number): Promise<PreparedImage[]> {
    const list = Array.from(files)
      .filter((file) => file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|heic|heif)$/i.test(file.name))
      .slice(0, Math.max(0, maxRemaining));

    const prepared: PreparedImage[] = [];
    for (const file of list) {
      prepared.push(await compressSingleImage(file));
    }
    return prepared;
  },
};
