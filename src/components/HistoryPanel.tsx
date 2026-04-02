import { memo, useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { History, Trash2 } from 'lucide-react';
import { useHistoryPanelStore } from '../stores/historyPanelStore';
import { useNavigationStore } from '../stores/navigationStore';
import { useLayoutStore } from '../stores/layoutStore';
import { useTranslation } from '../i18n';
import { confirmDialog, FileSystemAPI } from '../services/api';
import { FileIcon } from './FileIcon';
import { FolderContextMenu } from './FolderContextMenu';
import { getParentPath, normalizePath } from '../stores/viewerStore.utils';
import type { DbHistoryEntry } from '../services/history.api';
import type { AnyPath } from '../types/paths';
import styles from './HistoryPanel.module.css';

type FlatItem =
  | { kind: 'header'; label: string }
  | { kind: 'entry'; entry: DbHistoryEntry };

function getDateGroup(timestamp: number, t: (key: string) => string): string {
  const now = new Date();
  const date = new Date(timestamp * 1000);
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dateStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.floor((todayStart - dateStart) / 86400000);

  if (diffDays === 0) return t('history.today');
  if (diffDays === 1) return t('history.yesterday');
  if (diffDays < 7) return t('history.thisWeek');
  if (diffDays < 14) return t('history.lastWeek');
  return t('history.older');
}

function formatTime(timestamp: number): string {
  const date = new Date(timestamp * 1000);
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dateStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

  if (dateStart === todayStart) {
    return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

const ROW_HEIGHT = 20;

export const HistoryPanel = memo(function HistoryPanel() {
  const { t } = useTranslation();
  const { entries, isLoading, hasMore, loadInitial, loadMore, clearAll, removeEntry } = useHistoryPanelStore();
  const loadDirectory = useNavigationStore((s) => s.loadDirectory);
  const rawCurrentPath = useNavigationStore((s) => s.currentPath);
  const pendingPath = useNavigationStore((s) => s.pendingPath);
  const currentPath = pendingPath ?? rawCurrentPath;
  const scrollRef = useRef<HTMLDivElement>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; entry: DbHistoryEntry } | null>(null);
  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [historyFilter, setHistoryFilter] = useState('');

  useEffect(() => {
    loadInitial();
  }, [loadInitial]);

  // Refresh history when navigating to a new path (skip while history panel is active to preserve order)
  const showHistoryPanel = useLayoutStore((s) => s.showHistoryPanel);
  useEffect(() => {
    if (!rawCurrentPath || showHistoryPanel) return;
    const timer = setTimeout(() => loadInitial(), 300);
    return () => clearTimeout(timer);
  }, [rawCurrentPath, showHistoryPanel]); // eslint-disable-line react-hooks/exhaustive-deps

  const { flatItems, entryIndexMap } = useMemo(() => {
    const items: FlatItem[] = [];
    const indexMap = new Map<string, number>();
    const filterLower = historyFilter.toLowerCase();
    let lastGroup = '';
    for (const entry of entries) {
      if (filterLower && !entry.name.toLowerCase().includes(filterLower)) continue;
      const group = getDateGroup(entry.last_accessed, t);
      if (group !== lastGroup) {
        items.push({ kind: 'header', label: group });
        lastGroup = group;
      }
      const idx = items.length;
      items.push({ kind: 'entry', entry });
      const key = entry.path.replace(/!$/, '').toLowerCase();
      if (!indexMap.has(key)) indexMap.set(key, idx);
    }
    return { flatItems: items, entryIndexMap: indexMap };
  }, [entries, t, historyFilter]);

  const virtualizer = useVirtualizer({
    count: flatItems.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10,
  });

  // Track manual scrolling to avoid fighting with user
  const userScrolled = useRef(false);
  const isProgrammaticScroll = useRef(false);
  useEffect(() => { userScrolled.current = false; }, [currentPath]);
  const handleHistoryScroll = useCallback(() => {
    if (!isProgrammaticScroll.current) userScrolled.current = true;
  }, []);

  // Auto-scroll to keep highlighted entry visible (only when currentPath changes)
  useEffect(() => {
    if (!currentPath || userScrolled.current) return;
    const normCur = String(currentPath).replace(/!$/, '').toLowerCase();
    const idx = entryIndexMap.get(normCur);
    if (idx === undefined) return;
    const container = scrollRef.current;
    if (!container || container.offsetHeight <= 0) return;
    const targetTop = idx * ROW_HEIGHT;
    const targetBottom = targetTop + ROW_HEIGHT;
    const h = container.clientHeight;
    const scrollTop = container.scrollTop;
    if (targetTop >= scrollTop && targetBottom <= scrollTop + h) return;
    const targetScroll = Math.max(0, Math.min(
      targetTop < scrollTop
        ? targetTop
        : targetTop + ROW_HEIGHT - h,
      container.scrollHeight - h
    ));
    isProgrammaticScroll.current = true;
    container.scrollTop = targetScroll;
    virtualizer.scrollToOffset(targetScroll);
    setTimeout(() => { isProgrammaticScroll.current = false; }, 100);
  }, [currentPath, entryIndexMap]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el || !hasMore || isLoading) return;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 100) {
      loadMore();
    }
  }, [hasMore, isLoading, loadMore]);

  const handleClearAll = useCallback(async () => {
    const ok = await confirmDialog(t('history.clearConfirm'), {
      okLabel: t('history.clearAll'),
      cancelLabel: t('common.cancel'),
    });
    if (ok) clearAll();
  }, [clearAll, t]);

  const handleItemClick = useCallback(
    (entry: DbHistoryEntry) => {
      const path = entry.entry_type === 'archive' && !entry.path.endsWith('!')
        ? entry.path + '!'
        : entry.path;
      loadDirectory(path as AnyPath, { pushHistory: false });
    },
    [loadDirectory]
  );

  const handleRenameSubmit = useCallback(async (entry: DbHistoryEntry, newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed || trimmed === entry.name) {
      setEditingPath(null);
      return;
    }
    const realPath = entry.path.replace(/!$/, '');
    const isDir = entry.entry_type !== 'archive';
    const result = isDir
      ? await FileSystemAPI.renameFolder(realPath, trimmed)
      : await FileSystemAPI.renameFile(realPath, trimmed);
    if (!result.ok) {
      alert(result.error ?? 'Rename failed');
    } else {
      const parentPath = getParentPath(realPath);
      const newPath = parentPath ? `${normalizePath(parentPath)}/${trimmed}` : trimmed;
      window.dispatchEvent(
        new CustomEvent(isDir ? 'folder-renamed' : 'file-renamed', {
          detail: { path: realPath, newName: trimmed, newPath },
        })
      );
      // Refresh history to pick up the renamed entry
      loadInitial();
    }
    setEditingPath(null);
  }, [loadInitial]);

  const normCurrent = currentPath ? String(currentPath).toLowerCase() : null;

  return (
    <div className="folder-tree" tabIndex={0}>
      <div className={`folder-tree-header ${styles.headerWithActions}`}>
        <History size={18} className={styles.titleIcon} />
        <span>{t('history.title')}</span>
        <button
          className={styles.actionBtn}
          onClick={handleClearAll}
          disabled={entries.length === 0}
          title={t('history.clearAll')}
        >
          <Trash2 size={14} />
          <span>{t('history.clearAll')}</span>
        </button>
        <input
          className={styles.filterInput}
          type="text"
          placeholder={t('fileList.filter')}
          value={historyFilter}
          onChange={(e) => setHistoryFilter(e.target.value)}
        />
      </div>
      <div
        ref={scrollRef}
        className="folder-tree-content"
        style={{ flex: 1, overflow: 'auto', minHeight: 0 }}
        onScroll={() => { handleScroll(); handleHistoryScroll(); }}
      >
        {entries.length === 0 && !isLoading ? (
          <div className="folder-tree-empty">{t('history.empty')}</div>
        ) : (
          <div style={{ height: virtualizer.getTotalSize(), width: '100%', position: 'relative' }}>
            {virtualizer.getVirtualItems().map((vi) => {
              const item = flatItems[vi.index];
              if (item.kind === 'header') {
                return (
                  <div
                    key={`h-${vi.index}`}
                    className={styles.groupHeader}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      height: vi.size,
                      transform: `translateY(${vi.start}px)`,
                    }}
                  >
                    {item.label}
                  </div>
                );
              }
              const { entry } = item;
              const entryPath = entry.path.toLowerCase();
              const isSelected = normCurrent === entryPath || normCurrent === entryPath + '!';
              const isDir = entry.entry_type !== 'archive';
              const isSpecial = entry.entry_type === 'pc' || entry.entry_type === 'network';
              // Remove trailing '!' from archive paths so FileIcon can resolve the real file
              const iconPath = entry.path.replace(/!$/, '');
              return (
                <div
                  key={entry.id}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: vi.size,
                    transform: `translateY(${vi.start}px)`,
                  }}
                >
                  <div
                    className="tree-item"
                    style={{ paddingLeft: 4, cursor: 'pointer' }}
                    onClick={() => handleItemClick(entry)}
                    onContextMenu={(e) => {
                      if (isSpecial) return;
                      e.preventDefault();
                      setContextMenu({ x: e.clientX, y: e.clientY, entry });
                    }}
                    title={entry.path}
                  >
                    <div className="tree-item-content">
                      <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                        <FileIcon
                          path={iconPath}
                          isDirectory={isDir}
                          size={16}
                          style={{ marginRight: 4 }}
                          variant="system"
                          uniqueIcon={isSpecial}
                        />
                        {editingPath === iconPath ? (
                          <input
                            autoFocus
                            type="text"
                            className="tree-rename-input"
                            defaultValue={entry.name}
                            style={{ outline: 'none', border: '1px solid #0078d7', background: '#fff', color: 'inherit', marginLeft: 4, fontFamily: 'inherit', fontSize: 'inherit', minWidth: 200, width: `${Math.max(200, entry.name.length * 8 + 20)}px` }}
                            onClick={(e) => e.stopPropagation()}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') setEditingPath(null);
                              else if (e.key === 'Enter') e.currentTarget.blur();
                            }}
                            onBlur={(e) => handleRenameSubmit(entry, e.currentTarget.value)}
                          />
                        ) : (
                          <span className={`tree-name ${isSelected ? 'selected' : ''}`}>
                            {entry.name}
                          </span>
                        )}
                      </span>
                      <span className={styles.itemTime}>{formatTime(entry.last_accessed)}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {isLoading && <div className="folder-tree-empty">{t('common.loading')}</div>}
      </div>
      {contextMenu && (
        <FolderContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          path={contextMenu.entry.path.replace(/!$/, '')}
          parentPath={getParentPath(contextMenu.entry.path.replace(/!$/, ''))}
          isVirtual={contextMenu.entry.entry_type === 'archive'}
          hideDelete
          hideCreateFolder={contextMenu.entry.entry_type === 'archive'}
          onRequestRename={() => {
            setEditingPath(contextMenu.entry.path.replace(/!$/, ''));
            setContextMenu(null);
          }}
          extraItems={[{
            label: t('history.removeEntry'),
            onClick: () => {
              removeEntry(contextMenu.entry.id);
              setContextMenu(null);
            },
          }]}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
});
