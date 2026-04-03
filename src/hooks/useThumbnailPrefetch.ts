import { useEffect, useRef } from 'react';
import { constructMediaUrl } from '../services/base.api';
import type { DirectoryEntry } from '../types';

const SUPPORTED_EXT = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'zip', 'rar', '7z', 'cbz', 'cbr'];
const PREFETCH_AHEAD_ROWS = 5;
const MAX_PREFETCH_PER_BATCH = 20;
const BATCH_DELAY_MS = 50;
/** スクロール停止後、このミリ秒経過してからプリフェッチ開始（スクロール中の負荷軽減） */
const SCROLL_IDLE_MS = 200;

function supportsThumbnail(e: DirectoryEntry): boolean {
  if (e.isDirectory) return true;
  const ext = e.path.split('.').pop()?.toLowerCase();
  return !!(ext && SUPPORTED_EXT.includes(ext));
}

/**
 * スクロール位置に基づき、表示直前のサムネイルを優先してプリフェッチする。
 * スクロール方向に次の行を先に読み込むことで、スクロール時の表示待ちを軽減する。
 */
export function useThumbnailPrefetch(
  parentRef: React.RefObject<HTMLDivElement | null>,
  entries: DirectoryEntry[],
  columnCount: number,
  thumbnailSize: number,
  rowCount: number,
  enabled: boolean
) {
  const prefetchedRef = useRef<Set<string>>(new Set());
  const lastScrollRef = useRef<number>(0);
  const rafRef = useRef<number>(0);
  const scrollIdleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const batchTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    if (!enabled || !parentRef.current || entries.length === 0 || columnCount < 1) return;

    const el = parentRef.current;
    const rowHeight = thumbnailSize + 60;
    const containerHeight = el.clientHeight;

    const runPrefetch = () => {
      const scrollTop = el.scrollTop;
      const scrollBottom = scrollTop + containerHeight;
      const firstVisibleRow = Math.max(0, Math.floor(scrollTop / rowHeight));
      const lastVisibleRow = Math.min(rowCount - 1, Math.ceil(scrollBottom / rowHeight));

      const scrollingDown = scrollTop >= lastScrollRef.current;
      lastScrollRef.current = scrollTop;

      const indices: number[] = [];
      for (let r = firstVisibleRow; r <= lastVisibleRow + 4; r++) {
        if (r >= 0 && r < rowCount) indices.push(r);
      }
      for (let i = 1; i <= PREFETCH_AHEAD_ROWS; i++) {
        const r = scrollingDown ? lastVisibleRow + 4 + i : firstVisibleRow - i;
        if (r >= 0 && r < rowCount) indices.push(r);
      }

      const seen = new Set<number>();
      const ordered = indices.filter((idx) => {
        if (seen.has(idx)) return false;
        seen.add(idx);
        return true;
      });

      const toPrefetch: DirectoryEntry[] = [];
      for (const rowIdx of ordered) {
        const start = rowIdx * columnCount;
        for (let c = 0; c < columnCount; c++) {
          const e = entries[start + c];
          if (e && supportsThumbnail(e) && !prefetchedRef.current.has(e.path)) {
            toPrefetch.push(e);
            if (toPrefetch.length >= MAX_PREFETCH_PER_BATCH) break;
          }
        }
        if (toPrefetch.length >= MAX_PREFETCH_PER_BATCH) break;
      }

      // Clear previous batch timers
      for (const id of batchTimersRef.current) clearTimeout(id);
      batchTimersRef.current = [];

      // Batch: create images in groups of 5 with delay between groups
      const BATCH_SIZE = 5;
      for (let g = 0; g < toPrefetch.length; g += BATCH_SIZE) {
        const group = toPrefetch.slice(g, g + BATCH_SIZE);
        const timerId = setTimeout(() => {
          for (const e of group) {
            prefetchedRef.current.add(e.path);
            const img = new Image();
            img.src = constructMediaUrl(e.path, true);
          }
        }, (g / BATCH_SIZE) * BATCH_DELAY_MS * BATCH_SIZE);
        batchTimersRef.current.push(timerId);
      }
      // Mark all as prefetched upfront to avoid re-scheduling
      for (const e of toPrefetch) prefetchedRef.current.add(e.path);
    };

    const schedulePrefetch = () => {
      if (scrollIdleTimerRef.current) clearTimeout(scrollIdleTimerRef.current);
      scrollIdleTimerRef.current = setTimeout(() => {
        scrollIdleTimerRef.current = null;
        if (rafRef.current) cancelAnimationFrame(rafRef.current);
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = 0;
          runPrefetch();
        });
      }, SCROLL_IDLE_MS);
    };

    const handleScroll = () => {
      schedulePrefetch();
    };

    el.addEventListener('scroll', handleScroll, { passive: true });
    runPrefetch();

    return () => {
      el.removeEventListener('scroll', handleScroll);
      if (scrollIdleTimerRef.current) clearTimeout(scrollIdleTimerRef.current);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      for (const id of batchTimersRef.current) clearTimeout(id);
      batchTimersRef.current = [];
    };
  }, [parentRef, entries, columnCount, thumbnailSize, rowCount, enabled]);
}
