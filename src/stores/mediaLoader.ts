import { DirectoryEntry } from '../types';
import { MediaAPI } from '../services/api';
import { isImagePath } from './viewerStore.utils';

export class MediaLoader {
  private static MAX_DECODE = 8;
  private static decodeQueue: (() => Promise<void>)[] = [];
  private static activeDecodes = 0;
  private static draining = false;

  private static drainQueue() {
    if (this.draining) return;
    this.draining = true;
    while (this.decodeQueue.length > 0 && this.activeDecodes < this.MAX_DECODE) {
      const task = this.decodeQueue.shift()!;
      this.activeDecodes++;
      task().finally(() => {
        this.activeDecodes--;
        this.drainQueue();
      });
    }
    this.draining = false;
  }

  private static enqueueDecode(url: string): Promise<void> {
    return new Promise<void>((resolve) => {
      this.decodeQueue.push(async () => {
        try {
          const img = new Image();
          img.src = url;
          await img.decode();
        } catch { /* ignore */ }
        resolve();
      });
      this.drainQueue();
    });
  }

  /**
   * Preload a batch of images by triggering browser cache warm-up via img.decode().
   * The browser's HTTP cache (ETag + max-age) handles subsequent requests instantly.
   */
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

      // Notify URL + dimension callbacks immediately
      for (let i = 0; i < urls.length; i++) {
        if (isCancelled()) break;
        const url = urls[i];
        if (!url) continue;
        onUrlFetched(paths[i], url);
        onDimensionEnsured(paths[i], url);
      }

      // Decode in parallel with proper queuing (no silent skips)
      const decodePromises = urls
        .filter((url): url is string => !!url && !isCancelled())
        .map(url => this.enqueueDecode(url));
      await Promise.allSettled(decodePromises);
    } catch (e) {
      console.warn('[MediaLoader] Preload failed:', e);
    }
  }

  /** Pre-decode a single image for display */
  static async decodeImage(url: string): Promise<void> {
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
    } catch { /* ignore */ }
  }
}
