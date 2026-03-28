import { DirectoryEntry } from '../types';
import { MediaAPI } from '../services/api';
import { isImagePath } from './viewerStore.utils';

export class MediaLoader {
  private static decodingCount = 0;
  private static MAX_DECODE = 8;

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

      for (let i = 0; i < urls.length; i++) {
        if (isCancelled()) break;
        const url = urls[i];
        if (!url) continue;
        onUrlFetched(paths[i], url);
        onDimensionEnsured(paths[i], url);

        if (this.decodingCount >= this.MAX_DECODE) continue;
        this.decodingCount++;
        try {
          const img = new Image();
          img.src = url;
          await img.decode();
        } catch { /* ignore */ }
        finally { this.decodingCount--; }
      }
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
