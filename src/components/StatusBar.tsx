import { memo, useMemo } from 'react';
import { useAppStore } from '../stores/appStore';
import { useNavigationStore } from '../stores/navigationStore';
import { useMediaStore } from '../stores/mediaStore';
import { useSettingsStore } from '../stores/settingsStore';
import { useLayoutStore } from '../stores/layoutStore';
import { useMediaCacheStore } from '../stores/mediaCacheStore';
import { normalizePath } from '../stores/viewerStore.utils';
import styles from './StatusBar.module.css';
import { useTranslation } from '../i18n';
import { useShallow } from 'zustand/react/shallow';

function formatSize(bytes?: number) {
  if (bytes == null || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export const StatusBar = memo(() => {
  const { t } = useTranslation();
  
  const { selectedPath, selectedPaths, selectedEntry, getSelectedPosition } = useMediaStore(
    useShallow((s) => ({
      selectedPath: s.selectedPath,
      selectedPaths: s.selectedPaths,
      selectedEntry: s.selectedEntry,
      getSelectedPosition: s.getSelectedPosition,
    }))
  );

  const imageDimensions = useMediaCacheStore((s) => s.imageDimensions);

  const entries = useNavigationStore((s) => s.entries);
  const imageEntries = useMediaStore((s) => s.imageEntries);

  const error = useAppStore((s) => s.error);

  const scaleMode = useSettingsStore((s) => s.scaleMode);
  const zoomLevel = useLayoutStore((s) => s.zoomLevel);

  const entry = selectedEntry();
  const { pos, total } = getSelectedPosition();
  const dims = selectedPath ? imageDimensions[selectedPath] : null;
  const totalFiles = entries.length;
  const totalFolders = entries.filter(e => e.isDirectory).length;
  const totalMediaFiles = imageEntries.length;

  // Build index map once per entries change (O(n)), then O(1) lookups
  const entryByPath = useMemo(() => {
    const map = new Map<string, typeof entries[0]>();
    for (const e of entries) map.set(normalizePath(e.path), e);
    return map;
  }, [entries]);

  // Calculate multi-selection stats
  const selectionStats = useMemo(() => {
    if (selectedPaths.length <= 1) return null;
    let totalSize = 0;
    for (const path of selectedPaths) {
      const e = entryByPath.get(normalizePath(path));
      if (e && e.size != null && e.size > 0) totalSize += e.size;
    }
    return { count: selectedPaths.length, size: totalSize };
  }, [selectedPaths, entryByPath]);

  return (
    <div className={styles.statusBar}>
      <div className={`${styles.section} ${styles.main}`}>
        {error ? (
          <span className={styles.error} title={error}>
            ⚠ {error}
          </span>
        ) : (
          <span className={styles.path} title={entry?.path}>
            {selectionStats 
              ? t('statusBar.itemsSelected', { count: selectionStats.count, size: formatSize(selectionStats.size) })
              : (entry?.path ?? '-')}
          </span>
        )}
      </div>

      <div className={`${styles.section} ${styles.info}`}>
        {!selectionStats && dims && (
          <span className={styles.dims}>
            {dims.w} × {dims.h}
          </span>
        )}
        {!selectionStats && entry?.size != null && (
          <span className={styles.size}>
            {formatSize(entry.size)}
          </span>
        )}
        <span className={styles.scale}>
          {zoomLevel !== 1 ? `${Math.round(zoomLevel * 100)}% · ` : ''}
          {scaleMode === 'fit-window' && t('statusBar.scaleFitWindow')}
          {scaleMode === 'fit-width' && t('statusBar.scaleFitWidth')}
          {scaleMode === 'fit-height' && t('statusBar.scaleFitHeight')}
          {scaleMode === 'original' && t('statusBar.scaleOriginal')}
        </span>
      </div>

      <div className={`${styles.section} ${styles.pos}`}>
        {totalFiles > 0 && (
          <span className={styles.fileCount}>
            {totalFolders > 0 ? `${totalFolders}F ` : ''}{totalMediaFiles}枚
          </span>
        )}
        {' '}{pos} / {total}
      </div>
    </div>
  );
});
