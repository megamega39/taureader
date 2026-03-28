import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useTreeStore } from '../stores/treeStore';
import { useFavoriteStore } from '../stores/favoriteStore';
import { useNavigationStore } from '../stores/navigationStore';
import { useAppStore } from '../stores/appStore';
import { normalizePath, isArchivePath, getParentPath, isArchiveOpened } from '../stores/viewerStore.utils';
import { shouldHideDeleteForFolder } from '../utils/fileUtils';
import { FileIcon } from './FileIcon';
import { useLayoutStore } from '../stores/layoutStore';
import { FolderContextMenu } from './FolderContextMenu';
import { FileSystemAPI } from '../services/api';
import { Heart } from 'lucide-react';
import { useTranslation } from '../i18n';
import { AnyPath } from '../types/paths';

interface FlatNode {
  id: string;
  name: string;
  path: string;
  depth: number;
  isDirectory: boolean;
  isArchive: boolean;
  isRoot?: boolean;
  isVirtual?: boolean;
  isFavoriteHeader?: boolean;
  prefix: string;
  /** ルート用: Desktop, Documents, Downloads, Pictures, Videos, PC, Network */
  specialFolderType?: string;
}

export function FolderTree() {
  const { t } = useTranslation();

  const { treeRoots, treeChildren, expandedPaths, loadingPaths, selectedTreePath, refreshTreeChildren, expandPath, setSelectedTreePath, setEditingNodeId: parentSetEditingNodeId } = useTreeStore(
    useShallow((s) => ({
      treeRoots: s.treeRoots,
      treeChildren: s.treeChildren,
      expandedPaths: s.expandedPaths,
      loadingPaths: s.loadingPaths,
      selectedTreePath: s.selectedTreePath,
      refreshTreeChildren: s.refreshTreeChildren,
      expandPath: s.expandPath,
      setSelectedTreePath: s.setSelectedTreePath,
      setEditingNodeId: s.setEditingNodeId,
    }))
  );

  const favorites = useFavoriteStore((s) => s.favorites);

  const currentPath = useNavigationStore((s) => s.currentPath);

  const error = useAppStore((s) => s.error);

  const [favExpanded, setFavExpanded] = useState(() => {
    return Object.keys(expandedPaths).some(k => k.startsWith('favorite-') && expandedPaths[k]);
  });
  const handleToggleFav = useCallback(() => setFavExpanded(prev => !prev), []);

  // expandedPaths が更新された時にお気に入りセクションを自動展開
  useEffect(() => {
    if (Object.keys(expandedPaths).some(k => k.startsWith('favorite-') && expandedPaths[k])) {
      setFavExpanded(true);
    }
  }, [expandedPaths]);

  // Flatten the tree for virtualization
  const flatNodes = useMemo(() => {
    const nodes: FlatNode[] = [];

    const addNodes = (parentPath: string, depth: number, prefix: string) => {
      const normParent = normalizePath(parentPath);
      // Consistent lookup: if it's an archive but not marked as 'opened' (!), normalize it to the opened state for lookup
      const lookupPath = isArchivePath(normParent) && !isArchiveOpened(normParent) ? normalizePath(normParent + '!') : normParent;
      const children = treeChildren[lookupPath];
      if (!children) return;

      for (const child of children) {
        const normPath = child.path;
        const nodeKey = `${prefix}-${normPath}`;
        const isArch = !!(child.isArchive ?? isArchivePath(normPath));
        const isExpanded = expandedPaths[nodeKey]
          || (isArch && expandedPaths[`${prefix}-${normPath}!`]);

        nodes.push({
          id: nodeKey,
          name: child.name,
          path: normPath,
          depth,
          isDirectory: child.isDirectory,
          isArchive: isArch,
          prefix
        });

        if (isExpanded) {
          addNodes(normPath, depth + 1, prefix);
        }
      }
    };

    // Favorites Section
    nodes.push({
      id: 'favorite-header',
      name: t('tree.favorites'),
      path: 'favorites',
      depth: 0,
      isDirectory: true,
      isArchive: false,
      isFavoriteHeader: true,
      prefix: 'fav'
    });

    if (favExpanded) {
      favorites.forEach(fav => {
        const normPath = normalizePath(fav.path);
        const nodeKey = `favorite-${normPath}`;
        const isArch = isArchivePath(normPath);
        nodes.push({
          id: nodeKey,
          name: fav.name,
          path: normPath,
          depth: 1,
          isDirectory: true,
          isArchive: isArch,
          prefix: 'favorite'
        });

        if (expandedPaths[nodeKey as AnyPath]) {
          addNodes(normPath, 2, 'favorite');
        }
      });
    }

    // Drive/Root Section
    treeRoots.forEach(root => {
      const normPath = normalizePath(root.path);
      const isVirtual = normPath === 'pc' || normPath === 'network';
      const prefix = normPath === 'pc' ? 'pc' : (normPath === 'network' ? 'network' : 'special');
      const nodeKey = `${prefix}-${normPath}`;

      nodes.push({
        id: nodeKey,
        name: isVirtual ? t(`tree.${root.path}` as any) : t(`tree.folders.${root.name}` as any),
        path: normPath,
        depth: 0,
        isDirectory: true,
        isArchive: false,
        isRoot: true,
        isVirtual,
        prefix,
        specialFolderType: root.name
      });

      if (expandedPaths[nodeKey]) {
        addNodes(normPath, 1, prefix);
      }
    });

    return nodes;
  }, [treeRoots, treeChildren, expandedPaths, favorites, favExpanded, t]);

  const parentRef = useRef<HTMLDivElement>(null);
  const ROW_HEIGHT = 22;
  const virtualizer = useVirtualizer({
    count: flatNodes.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10
  });

  useEffect(() => {
    virtualizer.measure();
  }, [flatNodes.length, virtualizer]);

  useEffect(() => {
    setSelectedTreePath(null);
  }, [currentPath, setSelectedTreePath]);

  // Global Handlers
  useEffect(() => {
    const onFolderCreated = (e: Event) => {
      const { parentPath } = (e as CustomEvent).detail;
      if (parentPath) {
        const normParent = normalizePath(parentPath);
        refreshTreeChildren(normParent);
        expandPath(normParent);
      }
    };
    const onFolderRenamed = (e: Event) => {
      const { path } = (e as CustomEvent).detail;
      const parent = getParentPath(path);
      if (parent) {
        const normParent = normalizePath(parent);
        refreshTreeChildren(normParent);
      }
    };
    // For deletions: remove just the deleted entry from treeChildren (no full refresh)
    const onEntryDeleted = (e: Event) => {
      const { path: deletedPath } = (e as CustomEvent).detail;
      if (!deletedPath) return;
      // Suppress auto-scroll so tree scroll position is preserved
      suppressAutoScroll.current = true;
      setTimeout(() => { suppressAutoScroll.current = false; }, 500);
      const normDeleted = normalizePath(deletedPath);
      const parent = getParentPath(deletedPath);
      if (parent) {
        const normParent = normalizePath(parent);
        const ts = useTreeStore.getState();
        const children = ts.treeChildren[normParent as any];
        if (children) {
          useTreeStore.setState((s: any) => ({
            treeChildren: {
              ...s.treeChildren,
              [normParent]: children.filter((c: any) => normalizePath(c.path) !== normDeleted)
            }
          }));
        }
      }
    };
    window.addEventListener('folder-created', onFolderCreated);
    window.addEventListener('folder-renamed', onFolderRenamed);
    window.addEventListener('folder-deleted', onEntryDeleted);
    window.addEventListener('file-deleted', onEntryDeleted);
    return () => {
      window.removeEventListener('folder-created', onFolderCreated);
      window.removeEventListener('folder-renamed', onFolderRenamed);
      window.removeEventListener('folder-deleted', onEntryDeleted);
      window.removeEventListener('file-deleted', onEntryDeleted);
    };
  }, [refreshTreeChildren, expandPath]);

  // Centralized F2 rename handler for tree nodes
  useEffect(() => {
    const handleF2 = (e: KeyboardEvent) => {
      if (e.key !== 'F2') return;
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) return;
      if (!currentPath) return;

      // For archives: currentPath is "xxx.zip!" but the tree node path is "xxx.zip"
      let targetPath = normalizePath(currentPath).toLowerCase();
      // Strip trailing "!" and inner path to get the archive file path
      const archiveMatch = targetPath.match(/^(.+\.(zip|rar|cbz|cbr|7z|7zip|tar|gz|bz2|xz|iso|lzh|lha|lzma))!/i);
      if (archiveMatch) {
        targetPath = archiveMatch[1];
      }

      const node = flatNodes.find(n => normalizePath(n.path).toLowerCase() === targetPath);
      if (!node) return;
      if (node.isFavoriteHeader || node.isVirtual) return;
      if (shouldHideDeleteForFolder(node.path, node.specialFolderType)) return;
      e.preventDefault();
      parentSetEditingNodeId(node.path);
    };
    window.addEventListener('keydown', handleF2);
    return () => window.removeEventListener('keydown', handleF2);
  }, [currentPath, flatNodes, parentSetEditingNodeId]);

  const { isRestoring, isHydrated } = useAppStore(
    useShallow((s) => ({
      isRestoring: s.isRestoring,
      isHydrated: s.isHydrated,
    }))
  );
  const currentLoadId = useNavigationStore((s) => s.currentLoadId);
  const lastProcessedSession = useRef<number>(-1);
  const lastAttemptedAncestor = useRef<string | null>(null);
  const userHasManuallyScrolled = useRef(false);
  const isProgrammaticScroll = useRef(false);
  const suppressAutoScroll = useRef(false);  // Suppress auto-scroll during deletion
  const activeTreePrefix = useLayoutStore((s) => s.activeTreePrefix);
  const showBookshelfPanel = useLayoutStore((s) => s.showBookshelfPanel);

  useEffect(() => {
    userHasManuallyScrolled.current = false;
  }, [currentPath, currentLoadId]);

  // ツリーパネルが再表示された時にリビールを再実行させる
  useEffect(() => {
    if (!showBookshelfPanel) {
      lastProcessedSession.current = -1;
      lastAttemptedAncestor.current = null;
    }
  }, [showBookshelfPanel]);

  const handleTreeScroll = useCallback(() => {
    if (!isProgrammaticScroll.current) {
      userHasManuallyScrolled.current = true;
    }
  }, []);

  // Auto-scroll to active item (and to selected item after rename)
  useEffect(() => {
    if (!isHydrated) return;

    if (suppressAutoScroll.current) return;

    if (userHasManuallyScrolled.current) return;

    // Scroll to selected item when it's set (e.g. after rename) and different from current path
    const normSelected = selectedTreePath ? normalizePath(selectedTreePath).toLowerCase() : null;
    if (normSelected && flatNodes.some((n) => normalizePath(n.path).toLowerCase() === normSelected)) {
      const pathEquals = (nodePath: string, target: string) => {
        const nNorm = normalizePath(nodePath).toLowerCase();
        if (nNorm === target) return true;
        if (isArchivePath(nNorm as AnyPath) && target === nNorm + '!') return true;
        return false;
      };
      const idx = flatNodes.findIndex((n) => pathEquals(n.path, normSelected));
      if (idx >= 0) {
        const container = parentRef.current;
        if (container && container.offsetHeight > 0) {
          const ROW_H = 22;
          const targetTop = idx * ROW_H;
          const targetBottom = targetTop + ROW_H;
          const h = container.offsetHeight;
          const scrollTop = container.scrollTop;
          const viewBottom = scrollTop + h;
          const margin = ROW_H;
          if (targetTop < scrollTop + margin || targetBottom > viewBottom - margin) {
            isProgrammaticScroll.current = true;
            const targetScroll = Math.max(0, Math.min(targetTop - margin, container.scrollHeight - h));
            container.scrollTop = targetScroll;
            virtualizer.scrollToOffset(targetScroll);
            requestAnimationFrame(() => { isProgrammaticScroll.current = false; });
            virtualizer.calculateRange();
          }
        }
        return;
      }
    }

    if (!currentPath) return;

    // If the user is actively scrolling and we already successfully reached the exact target for this session, stay quiet.
    if (virtualizer.isScrolling && lastProcessedSession.current === currentLoadId) return;

    const normCurrent = normalizePath(currentPath).toLowerCase();

    // Stop if we already successfullyReached the exact target for this navigation session
    if (lastProcessedSession.current === currentLoadId) return;

    const pathEquals = (nodePath: string, current: string) => {
      const nNorm = normalizePath(nodePath).toLowerCase();
      const cNorm = normalizePath(current).toLowerCase();
      if (nNorm === cNorm) return true;
      if (isArchivePath(nNorm as AnyPath) && cNorm === nNorm + '!') return true;
      return false;
    };

    const findBestIndex = () => {
      // Priority 1: Exact match (includes archive: "path!" matches "path" when path is archive)
      const exactMatches = flatNodes
        .map((n, i) => ({ n, i }))
        .filter(({ n }) => pathEquals(n.path, normCurrent));

      if (exactMatches.length > 0) {
        const priorityMatch = exactMatches.find(({ n }) => pathEquals(n.path, normCurrent) && n.prefix === activeTreePrefix);
        return { index: priorityMatch ? priorityMatch.i : exactMatches[0].i, isExact: true };
      }

      // Priority 2: Closest ancestor
      let parent = getParentPath(currentPath as AnyPath);
      while (parent) {
        const normParent = normalizePath(parent).toLowerCase();
        const parentMatches = flatNodes
          .map((n, i) => ({ n, i }))
          .filter(({ n }) => pathEquals(n.path, normParent));

        if (parentMatches.length > 0) {
          const priorityMatch = parentMatches.find(({ n }) => pathEquals(n.path, normParent) && n.prefix === activeTreePrefix);
          return { index: priorityMatch ? priorityMatch.i : parentMatches[0].i, isExact: false, path: normParent };
        }
        parent = getParentPath(parent);
      }
      return null;
    };

    const result = findBestIndex();
    if (!result) return;

    // If it's an ancestor and we already scrolled to IT for this session, don't repeat until a better match appears.
    if (!result.isExact && lastAttemptedAncestor.current === `${currentLoadId}:${result.path}`) return;

    const performScroll = () => {
      const container = parentRef.current;
      if (!container || container.offsetHeight <= 0) return;
      const idx = result.index;
      const targetTop = idx * ROW_HEIGHT;
      const targetBottom = targetTop + ROW_HEIGHT;
      const h = container.offsetHeight;
      const scrollTop = container.scrollTop;
      const viewTop = scrollTop;
      const viewBottom = scrollTop + h;
      const margin = ROW_HEIGHT;
      if (targetTop >= viewTop - margin && targetBottom <= viewBottom + margin) return;
      const targetScroll = Math.max(0, Math.min(
        targetTop + ROW_HEIGHT - h + margin,
        container.scrollHeight - h
      ));
      isProgrammaticScroll.current = true;
      container.scrollTop = targetScroll;
      virtualizer.scrollToOffset(targetScroll);
      requestAnimationFrame(() => { isProgrammaticScroll.current = false; });
      virtualizer.calculateRange();
      if (result.isExact) {
        lastProcessedSession.current = currentLoadId;
        lastAttemptedAncestor.current = null;
      } else {
        lastAttemptedAncestor.current = `${currentLoadId}:${result.path}`;
      }
    };

    if (isRestoring) {
      const timer = setTimeout(performScroll, 500);
      return () => clearTimeout(timer);
    }

    const timer = setTimeout(performScroll, 50);
    return () => clearTimeout(timer);
  }, [currentPath, currentLoadId, activeTreePrefix, virtualizer, flatNodes, isHydrated, isRestoring, selectedTreePath]);

  if (treeRoots.length === 0) {
    return (
      <div className="folder-tree">
        <div className="folder-tree-header">{t('tree.header')}</div>
        <div className="folder-tree-content" ref={parentRef}>
          <div className="folder-tree-empty">
            {error ? `⚠ ${error}` : '...'}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="folder-tree">
      <div className="folder-tree-header">{t('tree.header')}</div>
      <div className="folder-tree-content" ref={parentRef} style={{ height: '100%', overflow: 'auto' }} onScroll={handleTreeScroll}>
        <div style={{ height: `${virtualizer.getTotalSize()}px`, width: '100%', position: 'relative' }}>
          {(() => {
            const normCurrent = currentPath ? normalizePath(currentPath).toLowerCase() : null;
            const normSelected = selectedTreePath ? normalizePath(selectedTreePath).toLowerCase() : null;
            const pathMatches = (nodePath: string, useSelected: boolean) => {
              const n = normalizePath(nodePath).toLowerCase();
              const target = useSelected ? normSelected : normCurrent;
              if (!target) return false;
              if (n === target) return true;
              if (isArchivePath(n as AnyPath) && target === n + '!') return true;
              return false;
            };

            return virtualizer.getVirtualItems().map((vItem) => {
              const node = flatNodes[vItem.index];
              const pathMatch = normSelected
                ? pathMatches(node.path, true)
                : (normCurrent ? pathMatches(node.path, false) : false);
              // Only highlight the node in the active tree prefix (avoid dual highlight on favorites + PC)
              const effectivePrefix = activeTreePrefix === 'fav' ? 'favorite' : activeTreePrefix;
              const isSelected = pathMatch && (!effectivePrefix || node.prefix === effectivePrefix);
              // An archive is "active" if it's the root of the current navigation path
              const isActiveArchive = node.isArchive && normCurrent && isArchiveOpened(normCurrent as AnyPath) && normCurrent.startsWith(node.path + '!');

              return (
                <TreeItemRow
                  key={vItem.key}
                  node={node}
                  virtualItem={vItem}
                  isSelected={!!isSelected}
                  isActiveArchive={!!isActiveArchive}
                  isExpanded={!!(expandedPaths[node.id] || (node.isFavoriteHeader && favExpanded))}
                  onToggleFav={handleToggleFav}
                  setSelectedTreePath={setSelectedTreePath}
                  // Optimization: Pass necessary state from parent to avoid per-row store subscriptions
                  loaded={!!treeChildren[node.path as AnyPath]}
                  isLoading={!!loadingPaths[node.path as AnyPath]}
                  hasChildren={node.isVirtual ? true : (treeChildren[node.path as AnyPath]?.length ?? 0) > 0}
                />
              );
            });
          })()}
        </div>
      </div>
    </div>
  );
}

const TreeItemRow = React.memo(function TreeItemRow({
  node,
  virtualItem,
  isSelected,
  isActiveArchive,
  isExpanded,
  onToggleFav,
  setSelectedTreePath,
  loaded,
  isLoading,
  hasChildren
}: {
  node: FlatNode;
  virtualItem: { index: number; start: number; size: number; key: React.Key };
  isSelected: boolean;
  isActiveArchive: boolean;
  isExpanded: boolean;
  onToggleFav: () => void;
  setSelectedTreePath: (path: string | null) => void;
  loaded: boolean;
  isLoading: boolean;
  hasChildren: boolean;
}) {
  const { toggleExpand, ensureTreeChildren, setEditingNodeId, editingNodeId } = useTreeStore(
    useShallow((s) => ({
      toggleExpand: s.toggleExpand,
      ensureTreeChildren: s.ensureTreeChildren,
      setEditingNodeId: s.setEditingNodeId,
      editingNodeId: s.editingNodeId,
    }))
  );

  const setActiveTreePrefix = useLayoutStore((s) => s.setActiveTreePrefix);

  const loadDirectory = useNavigationStore((s) => s.loadDirectory);

  const setHoveredItem = useLayoutStore((s) => s.setHoveredItem);

  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const clickDelayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isExpandable = node.isArchive || !loaded || hasChildren || node.isFavoriteHeader;

  const handleExpand = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    setActiveTreePrefix(node.prefix);
    if (isLoading) return;

    if (node.isFavoriteHeader) {
      onToggleFav();
      return;
    }

    // Toggle IMMEDIATELY for responsiveness
    toggleExpand(node.id);

    const lookupPath = node.isArchive ? node.path + '!' : node.path;
    const wasExpanding = !isExpanded;

    if (node.isArchive && wasExpanding) {
      loadDirectory(node.path, { skipReveal: true });
    }

    // Critical Fix: If it's a virtual root and we are expanding, 
    // force a refresh if it's currently empty to recover from previous failures.
    const isVirtualRoot = node.path === 'pc' || node.path === 'network';
    if (!loaded || (isVirtualRoot && !hasChildren)) {
      ensureTreeChildren(lookupPath).catch(err => {
        console.error('[Tree] Deferred load failed:', err);
      });
    }
  };

  const handleClick = () => {
    if (clickDelayTimerRef.current) {
      clearTimeout(clickDelayTimerRef.current);
      clickDelayTimerRef.current = null;
    }
    const runClickAction = () => {
      setActiveTreePrefix(node.prefix);
      if (node.isFavoriteHeader) {
        handleExpand();
        return;
      }
      setSelectedTreePath(node.path);
      if (!node.isFavoriteHeader && !node.isVirtual) loadDirectory(node.path, { skipReveal: true });
    };
    clickDelayTimerRef.current = setTimeout(runClickAction, 250);
  };

  const handleDoubleClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (clickDelayTimerRef.current) {
      clearTimeout(clickDelayTimerRef.current);
      clickDelayTimerRef.current = null;
    }
    if (node.isFavoriteHeader) return;
    if (isExpandable) {
      const willExpand = !isExpanded;
      handleExpand(e);
      if (willExpand && !node.isFavoriteHeader && !node.isVirtual && !node.isArchive) loadDirectory(node.path, { skipReveal: true });
    }
    setSelectedTreePath(null);
  };

  useEffect(() => () => {
    if (clickDelayTimerRef.current) clearTimeout(clickDelayTimerRef.current);
  }, []);

  const handleContextMenu = (e: React.MouseEvent) => {
    if (node.isFavoriteHeader || node.isVirtual) return;
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({ x: e.clientX, y: e.clientY });
  };

  const handleRenameSubmit = async (newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed || trimmed === node.name) {
      setEditingNodeId(null);
      return;
    }
    const result = node.isDirectory
      ? await FileSystemAPI.renameFolder(node.path, trimmed)
      : await FileSystemAPI.renameFile(node.path, trimmed);

    if (!result.ok) {
      alert(result.error ?? '名前の変更に失敗しました');
      setEditingNodeId(null);
      return;
    }

    const parentPath = getParentPath(node.path as AnyPath);
    const newPath = parentPath ? `${normalizePath(parentPath)}/${trimmed}` : trimmed;
    setSelectedTreePath(newPath);
    window.dispatchEvent(
      new CustomEvent(node.isDirectory ? 'folder-renamed' : 'file-renamed', {
        detail: { path: node.path, newName: trimmed, newPath },
      })
    );
    if (parentPath) {
      const tree = useTreeStore.getState();
      tree.refreshTreeChildren(parentPath);
      await tree.ensureTreeChildren(parentPath);
    }
    setEditingNodeId(null);
  };

  const hoverTimerRef = useRef<any>(null);

  const handleMouseEnter = (e: React.MouseEvent) => {
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    const { clientX, clientY } = e;
    hoverTimerRef.current = setTimeout(() => {
      setHoveredItem(node.path, { x: clientX, y: clientY });
    }, 100);
  };

  const handleMouseLeave = () => {
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    setHoveredItem(null);
  };

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    };
  }, []);

  return (
    <div
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width: '100%',
        height: `${virtualItem.size}px`,
        transform: `translateY(${virtualItem.start}px)`
      }}
    >
      <div
        className="tree-item"
        style={{ paddingLeft: node.depth * 18 + 8 }}
        onContextMenu={!node.isFavoriteHeader && !node.isVirtual ? handleContextMenu : undefined}
      >
        <div className="tree-item-lines" style={{ position: 'absolute', left: 0, top: 0, bottom: 0 }}>
          {Array.from({ length: node.depth + 1 }).map((_, i) => (
            <div
              key={i}
              className="tree-item-line"
              style={{ left: i * 18 + 12 }}
            />
          ))}
          {node.depth > 0 && (
            <div
              className="tree-item-line-horizontal"
              style={{ left: (node.depth - 1) * 18 + 12, width: 18 }}
            />
          )}
        </div>

        <span
          className={`tree-expand ${isExpandable ? '' : 'empty'}`}
          onClick={isExpandable ? handleExpand : undefined}
          role="button"
          style={{ marginRight: 6 }}
        >
          {isExpandable ? (isExpanded ? '-' : '+') : ' '}
        </span>
        <div
          className="tree-item-content"
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
        >
          <span
            onClick={handleClick}
            onDoubleClick={handleDoubleClick}
            style={{ display: 'inline-flex', alignItems: 'center', cursor: 'default' }}
          >
            {node.isFavoriteHeader ? (
              <Heart size={14} style={{ marginRight: 6, color: '#ef4444' }} fill="#ef4444" />
            ) : (
              <FileIcon
                path={node.path}
                isDirectory={node.isDirectory}
                size={16}
                style={{ marginRight: 6 }}
                variant="system"
                uniqueIcon={!!node.specialFolderType}
              />
            )}

            {editingNodeId === node.path ? (
              <input
                autoFocus
                type="text"
                className="tree-rename-input"
                defaultValue={node.name}
                style={{ outline: 'none', border: '1px solid #0078d7', background: '#fff', color: 'inherit', marginLeft: 4, fontFamily: 'inherit', fontSize: 'inherit', minWidth: 200, width: `${Math.max(200, node.name.length * 8 + 20)}px` }}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setEditingNodeId(null);
                  else if (e.key === 'Enter') e.currentTarget.blur();
                }}
                onBlur={(e) => handleRenameSubmit(e.currentTarget.value)}
              />
            ) : (
              <span
                className={`tree-name ${isSelected ? 'selected' : ''} ${isActiveArchive ? 'active-archive' : ''}`}
              >
                {node.name}
              </span>
            )}
          </span>
        </div>
      </div>
      {contextMenu && (
        <FolderContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          path={node.path}
          parentPath={getParentPath(node.path)}
          isVirtual={isArchiveOpened(node.path)}
          hideDelete={node.prefix === 'favorite' || shouldHideDeleteForFolder(node.path, node.specialFolderType)}
          hideCreateFolder={node.isArchive}
          onRequestRename={() => {
            setEditingNodeId(node.path);
            setContextMenu(null);
          }}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
});

