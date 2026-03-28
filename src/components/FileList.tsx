import React, { useState, useEffect, useRef, useMemo, useCallback, memo, Fragment } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useAppStore } from '../stores/appStore';
import { useNavigationStore } from '../stores/navigationStore';
import { useMediaStore } from '../stores/mediaStore';
import { useLayoutStore, saveLayoutToStorage } from '../stores/layoutStore';
import type { FileListSortBy, FileListColumnId } from '../stores/layoutStore';
import { formatSize, formatMtime, getFileType, shouldHideDeleteForFolder } from '../utils/fileUtils';
import { normalizePath, getParentPath, isArchiveOpened } from '../stores/viewerStore.utils';
import { FileIcon } from './FileIcon';
import styles from './FileList.module.css';
import { FileContextMenu } from './FileContextMenu';
import { FolderContextMenu } from './FolderContextMenu';
import type { DirectoryEntry } from '../types';
import { ColumnResizer } from './ColumnResizer';
import { useFileSorting } from '../hooks/useFileSorting';
import { FileSystemAPI } from '../services/api';
import { useTranslation } from '../i18n';
import { useShallow } from 'zustand/react/shallow';
import { FileGridView } from './FileGridView';

export function FileList() {
  const { t } = useTranslation();

  const { entries, error, isLoading, loadDirectory, currentPath, goBack } = useNavigationStore(
    useShallow((s) => ({
      entries: s.entries,
      error: s.error,
      isLoading: s.isLoading,
      loadDirectory: s.loadDirectory,
      currentPath: s.currentPath,
      goBack: s.goBack,
    }))
  );

  const { fileListFilter, setFileListFilter } = useAppStore(
    useShallow((s) => ({
      fileListFilter: s.fileListFilter,
      setFileListFilter: s.setFileListFilter,
    }))
  );

  const { selectedPath, selectedPaths, selectedPathsSet, setSelectedPath, setSelectedPaths, loadMedia } = useMediaStore(
    useShallow((s) => ({
      selectedPath: s.selectedPath,
      selectedPaths: s.selectedPaths,
      selectedPathsSet: s.selectedPathsSet,
      setSelectedPath: s.setSelectedPath,
      setSelectedPaths: s.setSelectedPaths,
      loadMedia: s.loadMedia,
    }))
  );

  const { sortBy, sortOrder, colName, colSize, colType, colMtime, columnOrder } = useLayoutStore(
    useShallow((s) => ({
      sortBy: s.fileListSortBy,
      sortOrder: s.fileListSortOrder,
      colName: s.fileListColName,
      colSize: s.fileListColSize,
      colType: s.fileListColType,
      colMtime: s.fileListColMtime,
      columnOrder: s.fileListColumnOrder,
    }))
  );

  const viewMode = useLayoutStore((s) => s.fileListViewMode);
  const setFileListSort = useLayoutStore((s) => s.setFileListSort);
  const setColName = useLayoutStore((s) => s.setFileListColName);
  const setColSize = useLayoutStore((s) => s.setFileListColSize);
  const setColType = useLayoutStore((s) => s.setFileListColType);
  const setColMtime = useLayoutStore((s) => s.setFileListColMtime);
  const setColumnOrder = useLayoutStore((s) => s.setFileListColumnOrder);
  const setHoveredItem = useLayoutStore((s) => s.setHoveredItem);

  const parentRef = useRef<HTMLDivElement>(null);

  const sortedEntries = useFileSorting(entries);

  const virtualizer = useVirtualizer({
    count: sortedEntries.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 18, // Compact row height
    overscan: 10,
  });

  const lastSelectedIndex = useRef<number>(-1);

  // UX: Delay showing the "Loading" overlay to avoid flickering on fast operations (I/O)
  const [showLoading, setShowLoading] = useState(false);
  useEffect(() => {
    let timer: any;
    if (isLoading) {
      timer = setTimeout(() => setShowLoading(true), 800);
    } else {
      setShowLoading(false);
    }
    return () => clearTimeout(timer);
  }, [isLoading]);

  // Auto-scroll to selected items (Smart "Ensure Visible" logic)
  useEffect(() => {
    const container = parentRef.current;
    if (!selectedPath || !container || viewMode !== 'list') return;

    const idx = sortedEntries.findIndex(e => normalizePath(e.path) === normalizePath(selectedPath));
    if (idx < 0) return;

    const numSelected = selectedPaths.length > 0 ? selectedPaths.length : 1;
    const firstIdx = idx;
    const lastIdx = idx + numSelected - 1;

    const scrollOffset = container.scrollTop;
    const containerSize = container.offsetHeight;
    if (containerSize <= 0) return;

    const ROW_HEIGHT = 18;
    const PADDING = 2;
    const selectionStart = firstIdx * ROW_HEIGHT + PADDING;
    const selectionEnd = (lastIdx + 1) * ROW_HEIGHT + PADDING;

    // Buffer: 1 row normally, but 2 rows if in spread mode to ensure the "next pair" is visible
    const isSpread = numSelected > 1;
    const MARGIN = isSpread ? ROW_HEIGHT * 2 : ROW_HEIGHT;

    // Calculate desired scroll offset
    let targetScroll = scrollOffset;

    if (selectionEnd > scrollOffset + containerSize - MARGIN) {
      // Hits bottom margin: align so the NEXT row(s) are visible
      const targetItemEnd = (lastIdx + (isSpread ? 3 : 2)) * ROW_HEIGHT + PADDING;
      targetScroll = Math.max(scrollOffset, targetItemEnd - containerSize);
    } else if (selectionStart < scrollOffset + MARGIN) {
      // Hits top margin: align so the PREVIOUS row(s) are visible
      const targetItemStart = (firstIdx - (isSpread ? 2 : 1)) * ROW_HEIGHT + PADDING;
      targetScroll = Math.min(scrollOffset, targetItemStart);
    }

    if (targetScroll !== scrollOffset) {
      // Direct DOM manipulation is safer for avoiding jitter
      container.scrollTop = targetScroll;
      // Tell virtualizer to sync its state IMMEDIATELY
      virtualizer.scrollToOffset(targetScroll);
      virtualizer.calculateRange(); // Force re-calculation of visible range to avoid blank frames
    }

    lastSelectedIndex.current = idx;
  }, [selectedPath, selectedPaths.length, sortedEntries, virtualizer, viewMode]);

  const colWidthMap: Record<FileListColumnId, number> = useMemo(
    () => ({ name: colName, size: colSize, type: colType, mtime: colMtime }),
    [colName, colSize, colType, colMtime]
  );
  const setColWidthMap: Record<FileListColumnId, (px: number) => void> = useMemo(
    () => ({
      name: (px) => setColName(Math.max(30, px)),
      size: (px) => setColSize(Math.max(30, px)),
      type: (px) => setColType(Math.max(30, px)),
      mtime: (px) => setColMtime(Math.max(30, px)),
    }),
    [setColName, setColSize, setColType, setColMtime]
  );

  const [draggedCol, setDraggedCol] = useState<FileListColumnId | null>(null);
  const handleColDragStart = useCallback(
    (e: React.DragEvent, colId: FileListColumnId) => {
      e.dataTransfer.setData('text/plain', colId);
      e.dataTransfer.effectAllowed = 'move';
      setDraggedCol(colId);
    },
    []
  );
  const handleColDragEnd = useCallback(() => setDraggedCol(null), []);
  const handleColDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  }, []);
  const handleColDrop = useCallback(
    (e: React.DragEvent, targetId: FileListColumnId) => {
      e.preventDefault();
      const sourceId = e.dataTransfer.getData('text/plain') as FileListColumnId | '';
      setDraggedCol(null);
      if (!sourceId || sourceId === targetId) return;
      const prev = useLayoutStore.getState().fileListColumnOrder;
      const next = [...prev];
      const si = next.indexOf(sourceId);
      const ti = next.indexOf(targetId);
      if (si < 0 || ti < 0) return;
      next.splice(si, 1);
      next.splice(ti, 0, sourceId);
      setColumnOrder(next);
      saveLayoutToStorage();
    },
    [setColumnOrder]
  );

  const handleSelect = useCallback((entry: DirectoryEntry | null | undefined, e: React.MouseEvent) => {
    if (!entry?.path) return;
    if (entry.isArchive) {
      loadDirectory(entry.path);
      return;
    }
    if (entry.isDirectory) {
      loadDirectory(entry.path);
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      setSelectedPaths(
        selectedPaths.includes(entry.path)
          ? selectedPaths.filter((p) => p !== entry.path)
          : [...selectedPaths, entry.path]
      );
      setSelectedPath(entry.path);
    } else {
      setSelectedPath(entry.path);
      setSelectedPaths([entry.path]);
    }
    loadMedia(entry.path);
  }, [selectedPaths, setSelectedPath, setSelectedPaths, loadMedia, loadDirectory]);

  const handleDoubleClick = useCallback((entry: DirectoryEntry | null | undefined) => {
    if (!entry) return;
    if (entry.isDirectory || entry.isArchive) {
      loadDirectory(entry.path);
    }
  }, [loadDirectory]);

  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const isVirtual = currentPath ? isArchiveOpened(currentPath) : false;

  const startRename = useCallback((path: string) => {
    setEditingPath(path);
  }, []);

  const handleRenameSave = useCallback(
    async (oldPath: string, newName: string, isDir: boolean) => {
      try {
        if (!newName || newName === (oldPath.split(/[/\\]/).filter(Boolean).pop() || oldPath)) {
          setEditingPath(null);
          return;
        }
        const result = isDir
          ? await FileSystemAPI.renameFolder(oldPath, newName)
          : await FileSystemAPI.renameFile(oldPath, newName);

        if (result.ok) {
          const parent = getParentPath(oldPath);
          const newPath = parent ? `${normalizePath(parent)}/${newName}` : newName;
          setSelectedPath(newPath);
          setSelectedPaths([newPath]);
          window.dispatchEvent(
            new CustomEvent(isDir ? 'folder-renamed' : 'file-renamed', {
              detail: { path: oldPath, newName, newPath },
            })
          );
        } else {
          alert(result.error);
        }
      } catch (err) {
        alert(err instanceof Error ? err.message : String(err));
      }
      setEditingPath(null);
    },
    [setSelectedPath, setSelectedPaths]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (editingPath) return; // Disable shortcuts while editing
      if (e.key === 'F2') {
        const sel = sortedEntries.find((x) => x.path === selectedPath);
        if (
          sel &&
          (sel.isDirectory || sel.isArchive) &&
          !isVirtual &&
          !isArchiveOpened(sel.path) &&
          !(sel.isDirectory && shouldHideDeleteForFolder(sel.path))
        ) {
          e.preventDefault();
          startRename(sel.path);
        }
        return;
      }
      if (e.key !== 'Enter') return;
      const sel = sortedEntries.find((x) => x.path === selectedPath) ?? sortedEntries[0] ?? null;
      if (sel && (sel.isDirectory || sel.isArchive)) {
        e.preventDefault();
        loadDirectory(sel.path);
      }
    },
    [sortedEntries, selectedPath, loadDirectory, editingPath, isVirtual, startRename]
  );

  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; entry: DirectoryEntry } | null>(null);

  const handleContextMenu = useCallback((e: React.MouseEvent, entry: DirectoryEntry) => {
    e.preventDefault();
    e.stopPropagation();

    // Select the item if it's not already selected (standard Windows behavior)
    if (!selectedPaths.includes(entry.path)) {
      setSelectedPath(entry.path);
      setSelectedPaths([entry.path]);
    }

    setContextMenu({ x: e.clientX, y: e.clientY, entry });
  }, [selectedPaths, setSelectedPath, setSelectedPaths]);

  const closeContextMenu = useCallback(() => setContextMenu(null), []);

  const handleFileDeleted = useCallback(
    (deletedPath: string) => {
      useNavigationStore.getState().removeEntry(deletedPath);
    },
    []
  );

  const handleFileRenamed = useCallback(
    (_oldPath: string, _newName: string) => {
      if (currentPath) loadDirectory(currentPath);
    },
    [currentPath, loadDirectory]
  );

  const COL_CONFIG: Record<FileListColumnId, { label: string; sortBy: FileListSortBy; className: string }> = {
    name: { label: t('fileList.name'), sortBy: 'name', className: 'file-list-col-name' },
    size: { label: t('fileList.size'), sortBy: 'size', className: 'file-list-col-size' },
    type: { label: t('fileList.type'), sortBy: 'type', className: 'file-list-col-type' },
    mtime: { label: t('fileList.date'), sortBy: 'mtime', className: 'file-list-col-mtime' },
  };

  // Global F2 rename handler (works even when FileList is not focused)
  // Only allows renaming directories and archives, not regular files
  useEffect(() => {
    const handleGlobalF2 = (e: KeyboardEvent) => {
      if (e.key !== 'F2') return;
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) return;
      if (editingPath) return;
      const sel = sortedEntries.find((x) => x.path === selectedPath);
      if (
        sel &&
        (sel.isDirectory || sel.isArchive) &&
        !isVirtual &&
        !isArchiveOpened(sel.path) &&
        !(sel.isDirectory && shouldHideDeleteForFolder(sel.path))
      ) {
        e.preventDefault();
        startRename(sel.path);
      }
    };
    window.addEventListener('keydown', handleGlobalF2);
    return () => window.removeEventListener('keydown', handleGlobalF2);
  }, [sortedEntries, selectedPath, editingPath, isVirtual, startRename]);

  useEffect(() => {
    const { removeEntry } = useNavigationStore.getState();

    const refresh = (e?: Event) => {
      let pathToLoad: string | null = currentPath != null ? String(currentPath) : null;
      if (e && e instanceof CustomEvent) {
        const d = (e as CustomEvent<{ path?: string; newPath?: string }>).detail;
        if (d?.newPath && currentPath) {
          setSelectedPath(d.newPath);
          setSelectedPaths([d.newPath]);
          const normCurrent = normalizePath(currentPath);
          const normOld = d.path ? normalizePath(d.path) : '';
          if (normOld && (normCurrent === normOld || normCurrent.startsWith(normOld + '/') || normCurrent.startsWith(normOld + '!'))) {
            pathToLoad = normCurrent === normOld ? d.newPath : d.newPath + normCurrent.slice(normOld.length);
          }
        }
      }
      if (pathToLoad) loadDirectory(pathToLoad);
    };

    const onDeleted = (e: Event) => {
      const { path } = (e as CustomEvent<{ path: string }>).detail;
      if (path) removeEntry(path);
    };

    const onFolderRenamed = (e: Event) => refresh(e);
    const onFileRenamed = (e: Event) => refresh(e);
    window.addEventListener('folder-renamed', onFolderRenamed);
    window.addEventListener('folder-deleted', onDeleted);
    window.addEventListener('file-renamed', onFileRenamed);
    window.addEventListener('file-deleted', onDeleted);
    window.addEventListener('folder-created', refresh);
    const onStartCreateFolder = () => setCreatingFolder(true);
    window.addEventListener('start-create-folder', onStartCreateFolder);
    return () => {
      window.removeEventListener('folder-renamed', onFolderRenamed);
      window.removeEventListener('folder-deleted', onDeleted);
      window.removeEventListener('file-renamed', onFileRenamed);
      window.removeEventListener('file-deleted', onDeleted);
      window.removeEventListener('folder-created', refresh);
      window.removeEventListener('start-create-folder', onStartCreateFolder);
    };
  }, [currentPath, loadDirectory, setSelectedPath, setSelectedPaths]);

  return (
    <div className={styles.fileList} onKeyDown={handleKeyDown} tabIndex={0}>
      <div className={styles.filterBar}>
        <input
          type="text"
          className={styles.filterInput}
          value={fileListFilter}
          onChange={(e) => setFileListFilter(e.target.value)}
          placeholder={t('fileList.filter')}
          spellCheck={false}
        />
        {fileListFilter && (
          <button className={styles.filterClear} onClick={() => setFileListFilter('')}>×</button>
        )}
      </div>

      {viewMode === 'list' && (
        <>
          <div className={styles.fileListHeader}>
            <div className="file-list-header-row">
              <span className="file-list-col-icon" style={{ width: 24 }} />
              {columnOrder.map((colId) => {
                const cfg = COL_CONFIG[colId];
                const w = colWidthMap[colId];
                const setW = setColWidthMap[colId];
                return (
                  <Fragment key={colId}>
                    <div
                      className={`${styles.colHeader} ${cfg.className ? styles[cfg.className] : ''} ${sortBy === cfg.sortBy ? styles.sorted : ''} ${draggedCol === colId ? styles.dragging : ''}`}
                      style={{ width: w, minWidth: w, position: 'relative' }}
                    >
                      <span
                        className={styles.colHeaderContent}
                        draggable
                        onDragStart={(e) => handleColDragStart(e, colId)}
                        onDragEnd={handleColDragEnd}
                        onDragOver={handleColDragOver}
                        onDrop={(e) => handleColDrop(e, colId)}
                        onClick={() => setFileListSort(cfg.sortBy)}
                        role="button"
                        tabIndex={0}
                        style={{ flex: 1, display: 'flex', alignItems: 'center', height: '100%' }}
                      >
                        {cfg.label}
                        {sortBy === cfg.sortBy && (sortOrder === 'asc' ? ' ▲' : ' ▼')}
                      </span>
                      <ColumnResizer onResize={(d) => setW(w + d)} onResizeEnd={saveLayoutToStorage} />
                    </div>
                  </Fragment>
                );
              })}
            </div>
          </div>

          <div className={styles.content} ref={parentRef}>
            {showLoading && <div className={styles.loadingOverlay}><div className={styles.spinner} /></div>}
            {error && (
              <div className={styles.errorOverlay} role="alert">
                <div className={styles.errorContent}>
                  <div className={styles.errorText}>
                    {typeof error === 'string' ? error : (String(error) === '[object Object]' ? t('common.loadFailed') : String(error))}
                  </div>
                  <button
                    className={styles.errorBackButton}
                    onClick={(e) => {
                      e.stopPropagation();
                      goBack();
                    }}
                  >
                    {t('common.back')}
                  </button>
                </div>
              </div>
            )}

            {creatingFolder && (
              <div className={styles.item} style={{ height: 18, display: 'flex', alignItems: 'center' }}>
                <span className={styles.itemColIcon}>
                  <FileIcon path={currentPath ? String(currentPath) + '/__new__' : '__new__'} isDirectory size={16} />
                </span>
                <input
                  type="text"
                  className={styles.renameInput}
                  defaultValue={t('dialog.newFolderDefaultName')}
                  autoFocus
                  style={{ flex: 1 }}
                  onClick={(ev) => ev.stopPropagation()}
                  onFocus={(ev) => ev.target.select()}
                  onKeyDown={async (ev) => {
                    if (ev.key === 'Enter') {
                      ev.preventDefault();
                      const name = ev.currentTarget.value.trim();
                      if (name && currentPath) {
                        const result = await FileSystemAPI.createFolder(String(currentPath), name);
                        if (result.ok) {
                          window.dispatchEvent(new CustomEvent('folder-created', { detail: { parentPath: currentPath } }));
                        } else {
                          alert(result.error);
                        }
                      }
                      setCreatingFolder(false);
                    } else if (ev.key === 'Escape') {
                      setCreatingFolder(false);
                    }
                  }}
                  onBlur={async (ev) => {
                    const name = ev.target.value.trim();
                    if (name && name !== t('dialog.newFolderDefaultName') && currentPath) {
                      const result = await FileSystemAPI.createFolder(String(currentPath), name);
                      if (result.ok) {
                        window.dispatchEvent(new CustomEvent('folder-created', { detail: { parentPath: currentPath } }));
                      }
                    }
                    setCreatingFolder(false);
                  }}
                />
              </div>
            )}
            <div
              className={styles.itemsVirtualInner}
              style={{
                height: `${virtualizer.getTotalSize()}px`,
                width: '100%',
                position: 'relative',
              }}
            >
              {virtualizer.getVirtualItems().map((virtualItem) => {
                const e = sortedEntries[virtualItem.index];
                if (!e) return null;
                return (
                  <FileListItem
                    key={virtualItem.key}
                    virtualItem={virtualItem}
                    entry={e}
                    isSelected={selectedPathsSet.has(e.path)}
                    editingPath={editingPath}
                    columnOrder={columnOrder}
                    colWidthMap={colWidthMap}
                    onSelect={handleSelect}
                    onDoubleClick={handleDoubleClick}
                    onContextMenu={handleContextMenu}
                    onRenameSave={handleRenameSave}
                    onSetEditingPath={setEditingPath}
                    onHover={setHoveredItem}
                  />
                );
              })}
            </div>
            {!isLoading && !error && sortedEntries.length === 0 && (
              <div className={styles.empty}>{t('fileList.empty')}</div>
            )}
          </div>
        </>
      )}

      {viewMode === 'grid' && (
        <FileGridView
          entries={sortedEntries}
          selectedPaths={selectedPaths}
          onSelect={handleSelect as any}
          onDoubleClick={handleDoubleClick as any}
          onContextMenu={handleContextMenu as any}
          onHover={setHoveredItem}
        />
      )}

      {contextMenu &&
        (contextMenu.entry.isDirectory ? (
          <FolderContextMenu
            x={contextMenu.x}
            y={contextMenu.y}
            path={contextMenu.entry.path}
            parentPath={currentPath}
            isVirtual={isVirtual}
            hideDelete={shouldHideDeleteForFolder(contextMenu.entry.path)}
            hideCreateFolder={contextMenu.entry.isArchive}
            onClose={closeContextMenu}
          />
        ) : (
          <FileContextMenu
            x={contextMenu.x}
            y={contextMenu.y}
            path={contextMenu.entry.path}
            parentPath={getParentPath(contextMenu.entry.path)}
            isVirtual={isVirtual}
            onClose={closeContextMenu}
            onDeleted={handleFileDeleted}
            onRenamed={handleFileRenamed}
          />
        ))}
    </div>
  );
}
const FileListItem = memo(({
  virtualItem,
  entry,
  isSelected,
  editingPath,
  columnOrder,
  colWidthMap,
  onSelect,
  onDoubleClick,
  onContextMenu,
  onRenameSave,
  onSetEditingPath,
  onHover,
}: {
  virtualItem: { index: number; start: number; size: number; key: React.Key };
  entry: DirectoryEntry;
  isSelected: boolean;
  editingPath: string | null;
  columnOrder: FileListColumnId[];
  colWidthMap: Record<string, number>;
  onSelect: (e: DirectoryEntry, ev: React.MouseEvent) => void;
  onDoubleClick: (e: DirectoryEntry) => void;
  onContextMenu: (ev: React.MouseEvent, e: DirectoryEntry) => void;
  onRenameSave: (oldPath: string, newName: string, isDir: boolean) => void;
  onSetEditingPath: (path: string | null) => void;
  onHover: (path: string | null, pos?: { x: number; y: number }) => void;
}) => {
  const { t } = useTranslation();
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
      data-path={entry.path}
      className={`${styles.item} ${entry.isArchive ? styles.itemArchive : ''} ${isSelected ? styles.itemSelected : ''}`}
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width: '100%',
        height: `${virtualItem.size}px`,
        transform: `translateY(${virtualItem.start}px)`,
      }}
      onClick={(ev) => onSelect(entry, ev)}
      onDoubleClick={() => onDoubleClick(entry)}
      onContextMenu={(ev) => onContextMenu(ev, entry)}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      role="row"
    >
      <span className={styles.itemColIcon}>
        <FileIcon path={entry.path} isDirectory={entry.isDirectory} size={16} />
      </span>
      {columnOrder.map((colId) => {
        const w = colWidthMap[colId];
        const isNameCol = colId === 'name';
        return (
          <span
            key={colId}
            className={`${styles.itemCol} ${isNameCol ? styles.itemColName : ''}`}
            style={{ width: w, minWidth: w }}
          >
            {isNameCol ? (
              editingPath === entry.path ? (
                <input
                  type="text"
                  className={styles.renameInput}
                  defaultValue={entry.name ?? '-'}
                  autoFocus
                  onClick={(ev) => ev.stopPropagation()}
                  onDoubleClick={(ev) => ev.stopPropagation()}
                  onFocus={(ev) => {
                    const input = ev.target as HTMLInputElement;
                    const val = input.value;
                    if (!entry.isDirectory) {
                      const lastDot = val.lastIndexOf('.');
                      if (lastDot > 0) {
                        input.setSelectionRange(0, lastDot);
                        return;
                      }
                    }
                    input.select();
                  }}
                  onKeyDown={(ev) => {
                    if (ev.key === 'Enter') {
                      ev.preventDefault();
                      onRenameSave(entry.path, ev.currentTarget.value.trim(), entry.isDirectory);
                    } else if (ev.key === 'Escape') {
                      ev.preventDefault();
                      onSetEditingPath(null);
                    }
                  }}
                  onBlur={(ev) => onRenameSave(entry.path, ev.target.value.trim(), entry.isDirectory)}
                />
              ) : (
                entry?.name ?? '-'
              )
            ) : colId === 'size' ? (
              entry?.isDirectory ? '' : formatSize(entry?.size)
            ) : colId === 'type' ? (
              getFileType(entry, t)
            ) : colId === 'mtime' ? (
              formatMtime(entry?.mtime)
            ) : null}
          </span>
        );
      })}
    </div>
  );
});
