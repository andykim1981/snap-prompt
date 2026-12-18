const SHARE_CACHE = 'snap-prompt-share-v1';
const SHARE_META_URL = '/__shared__/meta.json';

interface SharedMeta {
  timestamp: number;
  items: Array<{
    key: string;
    name: string;
    type: string;
  }>;
}

export const shareTargetService = {
  async consumeSharedFiles(): Promise<File[]> {
    if (typeof caches === 'undefined') return [];

    try {
      const hasCache = await caches.has(SHARE_CACHE);
      if (!hasCache) return [];

      const cache = await caches.open(SHARE_CACHE);
      const metaRes = await cache.match(SHARE_META_URL);
      if (!metaRes) {
        await caches.delete(SHARE_CACHE);
        return [];
      }

      const meta = (await metaRes.json()) as SharedMeta;
      const files: File[] = [];

      for (const item of meta.items ?? []) {
        const res = await cache.match(item.key);
        if (!res) continue;
        const blob = await res.blob();
        files.push(new File([blob], item.name, { type: item.type || blob.type || 'image/jpeg' }));
      }

      await caches.delete(SHARE_CACHE);
      return files;
    } catch {
      return [];
    }
  },
};
