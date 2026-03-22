import React, { useRef, useState, useEffect, useCallback } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { normalizePath } from '../stores/viewerStore.utils';
import { FileIcon } from './FileIcon';
import styles from './FileGridView.module.css';
import type { DirectoryEntry } from '../types';
import { FileSystemAPI } from '../services/api';
import { useSettingsStore } from '../stores/settingsStore';
import { useThumbnailPrefetch } from '../hooks/useThumbnailPrefetch';

interface FileGridViewProps {
  entries: DirectoryEntry[];
  selectedPaths: string[];
  onSelect: (entry: DirectoryEntry, e: React.MouseEvent) => void;
  onDoubleClick: (entry: DirectoryEntry) => void;
  onContextMenu: (e: React.MouseEvent, entry: DirectoryEntry) => void;
  onHover: (path: string | null, pos?: { x: number; y: number }) => void;
}

interface GridItemProps {
  entry: DirectoryEntry;
  isSelected: boolean;
  onSelect: (entry: DirectoryEntry, e: React.MouseEvent) => void;
  onDoubleClick: (entry: DirectoryEntry) => void;
  onContextMenu: (e: React.MouseEvent, entry: DirectoryEntry) => void;
  onHover: (path: string | null, pos?: { x: number; y: number }) => void;
  thumbnailSize: number;
  /** スクロール中は true。この間はサムネイル取得を遅延。 */
  isScrolling?: boolean;
}

const GridItem = React.memo(({ entry, isSelected, onSelect, onDoubleClick, onContextMenu, onHover, thumbnailSize, isScrolling }: GridItemProps) => {
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const loadThumb = () => {
      const ext = entry.path.split('.').pop()?.toLowerCase();
      const supportThumbs = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'zip', 'rar', '7z', 'cbz', 'cbr'];
      const isSupportable = entry.isDirectory || (ext && supportThumbs.includes(ext));

      if (isSupportable) {
        const delay = isScrolling ? 300 : 50;
        timer = setTimeout(async () => {
          try {
            const res = await FileSystemAPI.getThumbnail(entry.path, thumbnailSize, thumbnailSize);
            if (active && res.ok && res.data) {
              setThumbUrl(res.data);
            }
          } catch {
            // ignore
          }
        }, delay);
      }
    };

    loadThumb();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [entry.path, entry.isDirectory, thumbnailSize, isScrolling]);

  const hoverTimerRef = useRef<any>(null);

  const handleMouseEnter = (ev: React.MouseEvent) => {
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    const { clientX, clientY } = ev;
    hoverTimerRef.current = setTimeout(() => {
      onHover(entry.path, { x: clientX, y: clientY });
    }, 100);
  };

  const handleMouseLeave = () => {
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    onHover(null);
  };

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    };
  }, []);

  return (
    <div
      className={styles.gridItem}
      onContextMenu={(ev) => onContextMenu(ev, entry)}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <div className={styles.thumbnailBox}>
        {thumbUrl ? (
          <img src={thumbUrl} className={styles.thumbnailImg} alt="" loading="lazy" />
        ) : (
          <FileIcon path={entry.path} isDirectory={entry.isDirectory} size={48} />
        )}
      </div>
      <div
        className={`${styles.itemName} ${isSelected ? styles.selected : ''}`}
        title={entry.name}
        onClick={(ev) => onSelect(entry, ev)}
        onDoubleClick={() => onDoubleClick(entry)}
      >
        {entry.name}
      </div>
    </div>
  );
});

GridItem.displayName = 'GridItem';

const SCROLL_IDLE_MS = 200;

export function FileGridView({
  entries,
  selectedPaths,
  onSelect,
  onDoubleClick,
  onContextMenu,
  onHover,
}: FileGridViewProps) {
  const gridThumbnailSize = useSettingsStore((s) => s.gridThumbnailSize);
  const parentRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const [isScrolling, setIsScrolling] = useState(false);
  const scrollIdleRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleScroll = useCallback(() => {
    setIsScrolling(true);
    if (scrollIdleRef.current) clearTimeout(scrollIdleRef.current);
    scrollIdleRef.current = setTimeout(() => {
      scrollIdleRef.current = null;
      setIsScrolling(false);
    }, SCROLL_IDLE_MS);
  }, []);

  useEffect(() => {
    const el = parentRef.current;
    if (!el) return;
    el.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', handleScroll);
      if (scrollIdleRef.current) clearTimeout(scrollIdleRef.current);
    };
  }, [handleScroll]);

  // Use a Set for selected paths to make lookups O(1) in the render loop
  const selectedPathsSet = React.useMemo(() => {
    const s = new Set<string>();
    selectedPaths.forEach(p => s.add(normalizePath(p)));
    return s;
  }, [selectedPaths]);

  // Dynamic column calculation
  useEffect(() => {
    if (!parentRef.current) return;

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerWidth(entry.contentRect.width);
      }
    });

    observer.observe(parentRef.current);
    setContainerWidth(parentRef.current.clientWidth);

    return () => observer.disconnect();
  }, []);

  const effectiveSize = gridThumbnailSize || 160;

  const columnCount = Math.max(1, Math.floor(containerWidth / (effectiveSize + 12)));
  const rowCount = Math.ceil(entries.length / columnCount);

  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => parentRef.current,
    estimateSize: () => effectiveSize + 60,
    overscan: 4, // increased overscan for smoother scrolling with pre-cached thumbs
  });

  const virtualRows = virtualizer.getVirtualItems();

  useThumbnailPrefetch(parentRef, entries, columnCount, effectiveSize, rowCount, entries.length > 0);

  useEffect(() => {
    virtualizer.measure();
  }, [effectiveSize, virtualizer]);

  // 選択ファイルを表示域にスクロール
  const primarySelected = selectedPaths.length > 0 ? selectedPaths[0] : null;
  useEffect(() => {
    if (!primarySelected || entries.length === 0) return;
    const idx = entries.findIndex((e) => normalizePath(e.path) === normalizePath(primarySelected));
    if (idx < 0) return;
    const rowIndex = Math.floor(idx / columnCount);
    requestAnimationFrame(() => {
      virtualizer.scrollToIndex(rowIndex, { align: 'auto' });
    });
  }, [primarySelected, entries, columnCount, virtualizer]);

  return (
    <div
      className={styles.gridContainer}
      ref={parentRef}
      tabIndex={0}
      style={{
        ['--thumb-size' as any]: `${gridThumbnailSize || 160}px`,
      }}
    >
      <div
        className={styles.gridInner}
        style={{
          height: `${virtualizer.getTotalSize()}px`,
          position: 'relative',
          width: '100%',
        }}
      >
        {virtualRows.map((virtualRow) => {
          const rowStartIdx = virtualRow.index * columnCount;
          const rowEntries = entries.slice(rowStartIdx, rowStartIdx + columnCount);

          return (
            <div
              key={virtualRow.key}
              className={styles.gridRow}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: `${virtualRow.size}px`,
                transform: `translateY(${virtualRow.start}px)`,
                display: 'grid',
                gridTemplateColumns: `repeat(${columnCount}, 1fr)`,
                gap: '8px',
                padding: '0 8px',
              }}
            >
              {rowEntries.map((e) => {
                const isSelected = selectedPathsSet.has(normalizePath(e.path));
                return (
                  <GridItem
                    key={e.path}
                    entry={e}
                    isSelected={isSelected}
                    onSelect={onSelect}
                    onDoubleClick={onDoubleClick}
                    onContextMenu={onContextMenu}
                    onHover={onHover}
                    thumbnailSize={gridThumbnailSize}
                    isScrolling={isScrolling}
                  />
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
