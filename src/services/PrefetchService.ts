import { DirectoryEntry } from '../types';
import { MediaLoader } from '../stores/mediaLoader';
import { useMediaCacheStore } from '../stores/mediaCacheStore';
import { MediaAPI } from './api';

/** 高優先度: 直近5ページ分。即座にプリロード+デコード */
const HIGH_PRIORITY_PAGES = 5;
/** 低優先度: それ以降の lookahead 範囲 */
const LOOKAHEAD_MULTIPLIER = 5;
const LOOKBEHIND_MULTIPLIER = 2;

export class PrefetchService {
  private static pendingTimers: ReturnType<typeof setTimeout>[] = [];
  private static pendingIdleCallbacks: number[] = [];
  private static fullPrefetchId = 0;

  /** Cancel all pending prefetch timers and invalidate full prefetch */
  static cancelPrefetch() {
    for (const id of PrefetchService.pendingTimers) clearTimeout(id);
    PrefetchService.pendingTimers = [];
    for (const id of PrefetchService.pendingIdleCallbacks) cancelIdleCallback(id);
    PrefetchService.pendingIdleCallbacks = [];
    PrefetchService.fullPrefetchId++;
  }

  /**
   * 書庫オープン時に全ページを順次デコードしてブラウザキャッシュに載せる。
   * 書庫が切り替わったら cancelPrefetch() で無効化される。
   */
  static startFullPrefetch(
    allEntries: DirectoryEntry[],
    startIdx: number,
  ) {
    const myId = PrefetchService.fullPrefetchId;
    const cacheState = useMediaCacheStore.getState();
    const isCancelled = () => PrefetchService.fullPrefetchId !== myId;

    // 現在位置から前方→後方の順で全ページをスケジュール
    const ordered: DirectoryEntry[] = [];
    for (let i = startIdx; i < allEntries.length; i++) ordered.push(allEntries[i]);
    for (let i = startIdx - 1; i >= 0; i--) ordered.push(allEntries[i]);

    // 5ページずつ、200ms間隔でスケジュール（UIをブロックしない）
    for (let i = 0; i < ordered.length; i += 5) {
      const batch = ordered.slice(i, i + 5);
      const delay = 500 + i * 200; // 500ms後から開始（最初のページ表示を優先）
      const timerId = setTimeout(() => {
        if (isCancelled()) return;
        MediaLoader.preloadBatch(
          batch,
          (p, url) => { if (!cacheState.getMediaUrl(p)) cacheState.setMediaUrl(p, url); },
          (p, url) => cacheState.ensureImageDimension(p, url),
          isCancelled
        );
      }, delay);
      PrefetchService.pendingTimers.push(timerId);
    }

    // Rust側の事前抽出も全ページ分
    const prefetchTimer = setTimeout(() => {
      if (isCancelled()) return;
      MediaAPI.prefetchArchiveEntries(allEntries.map(e => e.path));
    }, 800);
    PrefetchService.pendingTimers.push(prefetchTimer);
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

    // 高優先: 直近ページ（見開き時はペアでまとめて取得）
    const step = pagesPerView;
    for (let page = 0; page < HIGH_PRIORITY_PAGES; page++) {
      for (let p = 0; p < step; p++) {
        const idx = curIdx + 1 + page * step + p;
        if (idx < allEntries.length) highPriority.push(allEntries[idx]);
      }
    }

    // 低優先: それ以降の前方
    const highEnd = curIdx + 1 + HIGH_PRIORITY_PAGES * step;
    for (let i = highEnd; i < curIdx + lookahead && i < allEntries.length; i++) {
      lowPriority.push(allEntries[i]);
    }

    // 後方（戻る側）— 見開き時はペアで
    for (let page = 0; page < lookbehind; page++) {
      for (let p = 0; p < step; p++) {
        const idx = curIdx - 1 - page * step - p;
        if (idx >= 0) lowPriority.push(allEntries[idx]);
      }
    }

    const cacheState = useMediaCacheStore.getState();

    const loadBatch = (batch: DirectoryEntry[]) => {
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
    };

    const scheduleBatch = (entries: DirectoryEntry[], delayMs: number) => {
      if (entries.length === 0) return;
      for (let i = 0; i < entries.length; i += 5) {
        const batch = entries.slice(i, i + 5);
        const wait = delayMs + i * 80;
        const timerId = setTimeout(() => loadBatch(batch), wait);
        PrefetchService.pendingTimers.push(timerId);
      }
    };

    const scheduleBatchIdle = (entries: DirectoryEntry[], delayMs: number) => {
      if (entries.length === 0) return;
      for (let i = 0; i < entries.length; i += 5) {
        const batch = entries.slice(i, i + 5);
        const wait = delayMs + i * 80;
        const timerId = setTimeout(() => {
          if (typeof requestIdleCallback === 'function') {
            const idleId = requestIdleCallback(() => loadBatch(batch), { timeout: 2000 });
            PrefetchService.pendingIdleCallbacks.push(idleId);
          } else {
            loadBatch(batch);
          }
        }, wait);
        PrefetchService.pendingTimers.push(timerId);
      }
    };

    // 高優先: 即時開始（0ms遅延）
    scheduleBatch(highPriority, 0);
    // 低優先: 高優先完了後に開始
    scheduleBatchIdle(lowPriority, highPriority.length * 40);

    // Rust側の事前抽出は少し遅延（表示中のfetchと競合しないように）
    const allPrefetch = [...highPriority, ...lowPriority];
    const prefetchTimer = setTimeout(() => {
      MediaAPI.prefetchArchiveEntries(allPrefetch.map(e => e.path));
    }, 300);
    PrefetchService.pendingTimers.push(prefetchTimer);
  }
}
