import { DirectoryEntry } from '../types';
import { MediaAPI } from '../services/api';
import { isImagePath } from './viewerStore.utils';

/** Pre-decoded Image pool: keeps images in browser memory cache */
const imagePool = new Map<string, HTMLImageElement>();
const MAX_POOL_SIZE = 30;

function addToPool(url: string, img: HTMLImageElement) {
  imagePool.set(url, img);
  // Evict oldest entries when pool is full
  if (imagePool.size > MAX_POOL_SIZE) {
    const first = imagePool.keys().next().value;
    if (first) imagePool.delete(first);
  }
}

export class MediaLoader {
  private static decodingCount = 0;
  private static MAX_DECODE = 12;

  static async preloadBatch(
    batch: DirectoryEntry[],
    onUrlFetched: (path: string, url: string) => void,
    onDimensionEnsured: (path: string, url: string) => void,
    isCancelled: () => boolean
  ) {
    if (isCancelled()) return;

    const filteredBatch = batch.filter(e => isImagePath(e.name));
    if (filteredBatch.length === 0) return;

    const paths = filteredBatch.map(e => e.path);
    try {
      const res = await MediaAPI.getMediaUrls(paths, true);
      if (isCancelled() || !res.ok) return;
      const urls = res.data;

      urls.forEach(async (url, i) => {
        if (!url || imagePool.has(url)) return;
        const path = paths[i];
        onUrlFetched(path, url);
        onDimensionEnsured(path, url);

        if (this.decodingCount >= this.MAX_DECODE) return;
        this.decodingCount++;
        try {
          const img = new Image();
          img.src = url;
          await img.decode();
          if (!isCancelled()) {
            addToPool(url, img);
          }
        } catch {
          // ignore decode errors
        } finally {
          this.decodingCount--;
        }
      });
    } catch (e) {
      console.warn('[MediaLoader] Preload failed:', e);
    }
  }

  static async decodeImage(url: string): Promise<void> {
    if (imagePool.has(url)) return; // Already decoded
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      addToPool(url, img);
    } catch {
      // ignore
    }
  }

  static clearPool() {
    imagePool.clear();
  }
}
