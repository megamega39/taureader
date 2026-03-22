import { DirectoryEntry } from '../types';
import { MediaAPI } from '../services/api';
import { isImagePath } from './viewerStore.utils';

export class MediaLoader {
  private static imageWorker: Worker | null = null;
  private static decodingCount = 0;
  private static MAX_DECODE = 8;
  private static DECODE_TIMEOUT = 5000;

  static getWorker(): Worker {
    if (!this.imageWorker) {
      this.imageWorker = new Worker(new URL('../workers/imageDecoder.worker.ts', import.meta.url), { type: 'module' });
    }
    return this.imageWorker;
  }

  static async preloadBatch(
    batch: DirectoryEntry[],
    onUrlFetched: (path: string, url: string) => void,
    onDimensionEnsured: (path: string, url: string) => void,
    isCancelled: () => boolean
  ) {
    if (isCancelled()) return;

    // SAFETY: Only preload images. Videos/Audio are too large and expensive to pre-fetch.
    const filteredBatch = batch.filter(e => isImagePath(e.name));
    if (filteredBatch.length === 0) return;

    const paths = filteredBatch.map(e => e.path);
    try {
      const res = await MediaAPI.getMediaUrls(paths, true);
      if (isCancelled() || !res.ok) return;
      const urls = res.data;

      urls.forEach(async (url, i) => {
        if (!url) return;
        const path = paths[i];
        onUrlFetched(path, url);
        onDimensionEnsured(path, url);

        // Web Worker decoding with timeout to prevent listener leaks
        if (this.decodingCount < this.MAX_DECODE) {
          this.decodingCount++;
          const worker = this.getWorker();
          const id = Math.random();
          worker.postMessage({ url, id });

          const cleanup = () => {
            this.decodingCount--;
            worker.removeEventListener('message', onMsg);
          };
          const timeoutId = setTimeout(cleanup, this.DECODE_TIMEOUT);
          const onMsg = (ev: MessageEvent) => {
            if (ev.data.id === id) {
              clearTimeout(timeoutId);
              cleanup();
            }
          };
          worker.addEventListener('message', onMsg);
        } else {
          const img = new Image();
          img.src = url;
        }
      });
    } catch (e) {
      console.warn('[MediaLoader] Preload failed:', e);
    }
  }

  static async decodeImage(url: string): Promise<void> {
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
    } catch (e) {
      // ignore
    }
  }
}
