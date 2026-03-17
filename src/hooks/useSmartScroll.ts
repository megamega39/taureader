import { useLayoutEffect, useRef } from 'react';
import { normalizePath } from '../stores/viewerStore.utils';

interface SmartScrollOptions {
  selectedPath: string | null;
  entries: { path: string }[];
  containerRef: React.RefObject<HTMLDivElement>;
  virtualizer: any;
  rowHeight: number;
  margin?: number;
  enabled?: boolean;
}

export function useSmartScroll({
  selectedPath,
  entries,
  containerRef,
  virtualizer,
  rowHeight,
  margin = 1,
  enabled = true,
}: SmartScrollOptions) {
  const lastScrolledPath = useRef<string | null>(null);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!selectedPath || !container || !enabled) return;
    
    const normPath = normalizePath(selectedPath);
    if (lastScrolledPath.current === normPath) return;

    const idx = entries.findIndex(e => normalizePath(e.path) === normPath);
    if (idx < 0) return;

    const scrollOffset = container.scrollTop;
    const containerSize = container.offsetHeight;
    if (containerSize <= 0) return;

    const PADDING = 2;
    const itemStart = idx * rowHeight + PADDING;
    const itemEnd = (idx + 1) * rowHeight + PADDING;
    const MARGIN_PX = rowHeight * margin;

    let targetScroll = scrollOffset;

    if (itemEnd > scrollOffset + containerSize - MARGIN_PX) {
      // 下端付近: 次のアイテムが見えるようにスクロール
      targetScroll = Math.max(scrollOffset, (idx + 2) * rowHeight + PADDING - containerSize);
    } else if (itemStart < scrollOffset + MARGIN_PX) {
      // 上端付近: 前のアイテムが見えるようにスクロール
      targetScroll = Math.min(scrollOffset, (idx - 1) * rowHeight + PADDING);
    }

    if (targetScroll !== scrollOffset) {
      container.scrollTop = targetScroll;
      virtualizer.scrollToOffset(targetScroll);
      virtualizer.calculateRange();
    }
    
    lastScrolledPath.current = normPath;
  }, [selectedPath, entries, virtualizer, enabled, rowHeight, margin]);
}
