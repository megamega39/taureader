import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useTreeStore } from '../stores/treeStore';
import { useFavoriteStore } from '../stores/favoriteStore';
import { useNavigationStore } from '../stores/navigationStore';
import { useAppStore } from '../stores/appStore';
import { normalizePath, isArchivePath, getParentPath, isArchiveOpened } from '../stores/viewerStore.utils';
import { FileIcon } from './FileIcon';
import { useLayoutStore } from '../stores/layoutStore';
import { FolderContextMenu } from './FolderContextMenu';
import { FileSystemAPI } from '../services/api';
import {
  Heart,
  Home,
  FileText,
  Download,
  Image as ImageIcon,
  Video,
  Monitor,
  Network,
  FolderOpen
} from 'lucide-react';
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

  const { treeRoots, treeChildren, expandedPaths, loadingPaths, refreshTreeChildren, expandPath } = useTreeStore(
    useShallow((s) => ({
      treeRoots: s.treeRoots,
      treeChildren: s.treeChildren,
      expandedPaths: s.expandedPaths,
      loadingPaths: s.loadingPaths,
      refreshTreeChildren: s.refreshTreeChildren,
      expandPath: s.expandPath,
    }))
  );

  const { favorites } = useFavoriteStore(
    useShallow((s) => ({
      favorites: s.favorites,
    }))
  );

  const { currentPath } = useNavigationStore(
    useShallow((s) => ({
      currentPath: s.currentPath,
    }))
  );

  const { error } = useAppStore(
    useShallow((s) => ({
      error: s.error,
    }))
  );

  const [favExpanded, setFavExpanded] = useState(true);
  const handleToggleFav = useCallback(() => setFavExpanded(prev => !prev), []);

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
        const isExpanded = (expandedPaths as any)[nodeKey];

        nodes.push({
          id: nodeKey,
          name: child.name,
          path: normPath,
          depth,
          isDirectory: child.isDirectory,
          isArchive: !!(child.isArchive ?? isArchivePath(normPath)),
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

      if ((expandedPaths as any)[nodeKey]) {
        addNodes(normPath, 1, prefix);
      }
    });

    return nodes;
  }, [treeRoots, treeChildren, expandedPaths, favorites, favExpanded, t]);

  const parentRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: flatNodes.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 22,
    overscan: 10
  });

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
    const onFolderDeleted = (e: Event) => {
      const { path } = (e as CustomEvent).detail;
      const parent = getParentPath(path);
      if (parent) {
        const normParent = normalizePath(parent);
        refreshTreeChildren(normParent);
      }
    };
    window.addEventListener('folder-created', onFolderCreated);
    window.addEventListener('folder-renamed', onFolderRenamed);
    window.addEventListener('folder-deleted', onFolderDeleted);
    return () => {
      window.removeEventListener('folder-created', onFolderCreated);
      window.removeEventListener('folder-renamed', onFolderRenamed);
      window.removeEventListener('folder-deleted', onFolderDeleted);
    };
  }, [refreshTreeChildren, expandPath]);

  const { isRestoring, isHydrated, currentLoadId } = useAppStore(
    useShallow((s) => ({
      isRestoring: s.isRestoring,
      isHydrated: s.isHydrated,
      currentLoadId: useNavigationStore.getState().currentLoadId
    }))
  );
  const lastProcessedSession = useRef<number>(-1);
  const lastAttemptedAncestor = useRef<string | null>(null);
  const activeTreePrefix = useLayoutStore((s) => s.activeTreePrefix);

  // Auto-scroll to active item
  useEffect(() => {
    if (!currentPath || !isHydrated) return;

    // If the user is actively scrolling and we already successfully reached the exact target for this session, stay quiet.
    if (virtualizer.isScrolling && lastProcessedSession.current === currentLoadId) return;

    const normCurrent = normalizePath(currentPath).toLowerCase();

    // Stop if we already successfullyReached the exact target for this navigation session
    if (lastProcessedSession.current === currentLoadId) return;

    const findBestIndex = () => {
      // Priority 1: Exact match
      const exactMatches = flatNodes
        .map((n, i) => ({ n, i }))
        .filter(({ n }) => normalizePath(n.path).toLowerCase() === normCurrent);

      if (exactMatches.length > 0) {
        const priorityMatch = exactMatches.find(({ n }) => n.prefix === activeTreePrefix);
        return { index: priorityMatch ? priorityMatch.i : exactMatches[0].i, isExact: true };
      }

      // Priority 2: Closest ancestor
      let parent = getParentPath(currentPath as AnyPath);
      while (parent) {
        const normParent = normalizePath(parent).toLowerCase();
        const parentMatches = flatNodes
          .map((n, i) => ({ n, i }))
          .filter(({ n }) => normalizePath(n.path).toLowerCase() === normParent);

        if (parentMatches.length > 0) {
          const priorityMatch = parentMatches.find(({ n }) => n.prefix === activeTreePrefix);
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
      virtualizer.scrollToIndex(result.index, {
        align: result.isExact ? 'center' : 'auto'
      });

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

    performScroll();
  }, [currentPath, currentLoadId, activeTreePrefix, virtualizer, flatNodes, isHydrated, isRestoring]);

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
      <div className="folder-tree-content" ref={parentRef} style={{ height: '100%', overflow: 'auto' }}>
        <div style={{ height: `${virtualizer.getTotalSize()}px`, width: '100%', position: 'relative' }}>
          {(() => {
            const normCurrent = currentPath ? normalizePath(currentPath) : null;

            return virtualizer.getVirtualItems().map((vItem) => {
              const node = flatNodes[vItem.index];
              const isSelected = normCurrent === node.path;
              // An archive is "active" if it's the root of the current navigation path
              const isActiveArchive = node.isArchive && normCurrent && isArchiveOpened(normCurrent) && normCurrent.startsWith(node.path + '!');

              return (
                <TreeItemRow
                  key={vItem.key}
                  node={node}
                  virtualItem={vItem}
                  isSelected={!!isSelected}
                  isActiveArchive={!!isActiveArchive}
                  isExpanded={!!((expandedPaths as any)[node.id] || (node.isFavoriteHeader && favExpanded))}
                  onToggleFav={handleToggleFav}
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

const SPECIAL_ICON_COLORS: Record<string, string> = {
  desktop: '#3b82f6',
  documents: '#f59e0b',
  downloads: '#22c55e',
  pictures: '#ec4899',
  videos: '#a855f7',
  pc: '#64748b',
  network: '#06b6d4',
};

function SpecialFolderIcon({
  type,
  size = 18,
  style
}: {
  type: string;
  size?: number;
  style?: React.CSSProperties;
}) {
  const t = type.toLowerCase();
  const color = SPECIAL_ICON_COLORS[t] ?? '#64748b';
  const iconStyle = { flexShrink: 0, color, ...style };
  if (t === 'desktop') return <Home size={size} style={iconStyle} />;
  if (t === 'documents') return <FileText size={size} style={iconStyle} />;
  if (t === 'downloads') return <Download size={size} style={iconStyle} />;
  if (t === 'pictures') return <ImageIcon size={size} style={iconStyle} />;
  if (t === 'videos') return <Video size={size} style={iconStyle} />;
  if (t === 'pc') return <Monitor size={size} style={iconStyle} />;
  if (t === 'network') return <Network size={size} style={iconStyle} />;
  return <FolderOpen size={size} style={iconStyle} />;
}

const TreeItemRow = React.memo(function TreeItemRow({
  node,
  virtualItem,
  isSelected,
  isActiveArchive,
  isExpanded,
  onToggleFav,
  loaded,
  isLoading,
  hasChildren
}: {
  node: FlatNode;
  virtualItem: any;
  isSelected: boolean;
  isActiveArchive: boolean;
  isExpanded: boolean;
  onToggleFav: () => void;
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

  const { loadDirectory } = useNavigationStore(
    useShallow((s) => ({
      loadDirectory: s.loadDirectory,
    }))
  );

  const setHoveredItem = useLayoutStore((s) => s.setHoveredItem);

  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);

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

    if (node.isArchive) {
      loadDirectory(node.path);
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
    setActiveTreePrefix(node.prefix);
    if (node.isFavoriteHeader) {
      handleExpand();
      return;
    }
    // 展開中だったらクリックで折りたたむ
    if (isExpandable && isExpanded) {
      toggleExpand(node.id);
      return;
    }
    loadDirectory(node.path);
    if (node.isArchive || node.isVirtual) handleExpand();
  };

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
    if (parentPath) {
      const tree = useTreeStore.getState();
      tree.refreshTreeChildren(parentPath);
      await tree.ensureTreeChildren(parentPath);
    }
    setEditingNodeId(null);
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) return;
      if (e.key === 'F2' && isSelected && !node.path.includes('!')) {
        e.preventDefault();
        setEditingNodeId(node.path as AnyPath);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isSelected, node.path, setEditingNodeId]);

  const hoverTimerRef = useRef<any>(null);

  const handleMouseEnter = (e: React.MouseEvent) => {
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    const { clientX, clientY } = e;
    hoverTimerRef.current = setTimeout(() => {
      setHoveredItem(node.path as AnyPath, { x: clientX, y: clientY });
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
      >
        <div className="tree-item-lines" style={{ position: 'absolute', left: 0, top: 0, bottom: 0 }}>
          {Array.from({ length: node.depth }).map((_, i) => (
            <div
              key={i}
              className="tree-item-line"
              style={{ left: i * 18 + 14 }}
            />
          ))}
          {node.depth > 0 && (
            <div
              className="tree-item-line-horizontal"
              style={{ left: (node.depth - 1) * 18 + 14 }}
            />
          )}
        </div>

        <div
          className={`tree-item-content ${isSelected ? 'selected' : ''} ${isActiveArchive ? 'active-archive' : ''}`}
          onClick={handleClick}
          onContextMenu={handleContextMenu}
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
        >
          <span
            className={`tree-expand ${isExpandable ? '' : 'empty'}`}
            onClick={isExpandable ? handleExpand : undefined}
            role="button"
            style={{ marginRight: 6 }}
          >
            {isExpandable ? (isExpanded ? '-' : '+') : ' '}
          </span>
          {node.isFavoriteHeader ? (
            <Heart size={14} style={{ marginRight: 6, color: '#ef4444' }} fill="#ef4444" />
          ) : node.specialFolderType ? (
            <SpecialFolderIcon type={node.specialFolderType} size={18} style={{ marginRight: 6 }} />
          ) : (
            <FileIcon
              path={node.path}
              isDirectory={node.isDirectory}
              size={18}
              style={{ marginRight: 6 }}
              variant="classic"
            />
          )}

          {editingNodeId === node.path ? (
            <input
              autoFocus
              type="text"
              className="tree-rename-input"
              defaultValue={node.name}
              style={{ outline: 'none', border: '1px solid #0078d7', background: 'transparent', color: 'inherit', marginLeft: 4, fontFamily: 'inherit', fontSize: 'inherit', minWidth: 80 }}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setEditingNodeId(null);
                else if (e.key === 'Enter') e.currentTarget.blur();
              }}
              onBlur={(e) => handleRenameSubmit(e.currentTarget.value)}
            />
          ) : (
            <span className="tree-name">{node.name}</span>
          )}
        </div>

        <div className="tree-item-spacer" aria-hidden="true" />
      </div>
      {contextMenu && (
        <FolderContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          path={node.path as AnyPath}
          parentPath={getParentPath(node.path as AnyPath)}
          isVirtual={node.path.includes('!')}
          onExpand={async () => {
            if (!loaded) await ensureTreeChildren(node.path);
            toggleExpand(node.id);
          }}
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

