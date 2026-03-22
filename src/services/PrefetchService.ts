import { DirectoryEntry } from '../types';
import { MediaLoader } from '../stores/mediaLoader';
import { useMediaCacheStore } from '../stores/mediaCacheStore';

/** 高優先度: 直近 2〜3 ページ分。即座にプリロード */
const HIGH_PRIORITY_PAGES = 3;
/** 低優先度: それ以降の lookahead 範囲 */
const LOOKAHEAD_MULTIPLIER = 5;
const LOOKBEHIND_MULTIPLIER = 2;

export class PrefetchService {
  private static pendingTimers: ReturnType<typeof setTimeout>[] = [];

  /** Cancel all pending prefetch timers */
  static cancelPrefetch() {
    for (const id of PrefetchService.pendingTimers) clearTimeout(id);
    PrefetchService.pendingTimers = [];
  }

  /**
   * 現在の表示位置に基づいて、前後数ページのメディアを先読みします。
   * 直近 2〜3 ページを高優先で即時ロードし、それ以降は低優先で段階的にロードします。
   */
  static startPrefetch(
    path: string,
    allEntries: DirectoryEntry[],
    pagesPerView: number,
    checkCancelled: () => boolean
  ) {
    // Cancel any previously scheduled prefetch timers
    PrefetchService.cancelPrefetch();

    if (!path || allEntries.length === 0) return;

    const curIdx = allEntries.findIndex((e) => e.path === path);
    if (curIdx < 0) return;

    const lookahead = pagesPerView * LOOKAHEAD_MULTIPLIER;
    const lookbehind = pagesPerView * LOOKBEHIND_MULTIPLIER;

    const highPriority: DirectoryEntry[] = [];
    const lowPriority: DirectoryEntry[] = [];

    // 高優先: 直近 2〜3 ページ（次ページ側）
    for (let i = 1; i <= HIGH_PRIORITY_PAGES * pagesPerView; i++) {
      const idx = curIdx + i;
      if (idx < allEntries.length) highPriority.push(allEntries[idx]);
    }

    // 低優先: それ以降の前方
    for (let i = HIGH_PRIORITY_PAGES * pagesPerView + 1; i < lookahead; i++) {
      const idx = curIdx + i;
      if (idx < allEntries.length) lowPriority.push(allEntries[idx]);
    }

    // 後方（戻る側）
    for (let i = 1; i <= lookbehind; i++) {
      const idx = curIdx - i;
      if (idx >= 0) lowPriority.push(allEntries[idx]);
    }

    const cacheState = useMediaCacheStore.getState();

    const scheduleBatch = (entries: DirectoryEntry[], delayMs: number) => {
      if (entries.length === 0) return;
      for (let i = 0; i < entries.length; i += 5) {
        const batch = entries.slice(i, i + 5);
        const wait = delayMs + i * 80;
        const timerId = setTimeout(() => {
          if (checkCancelled()) return;
          MediaLoader.preloadBatch(
            batch,
            (p, url) => {
              if (!cacheState.getMediaUrl(p)) {
                cacheState.setMediaUrl(p, url);
              }
            },
            (p, url) => cacheState.ensureImageDimension(p, url),
            checkCancelled
          );
        }, wait);
        PrefetchService.pendingTimers.push(timerId);
      }
    };

    // 高優先: 100ms 後から即時開始
    scheduleBatch(highPriority, 100);
    // 低優先: 高優先の後に余裕を持って開始
    scheduleBatch(lowPriority, 100 + highPriority.length * 50);
  }
}
