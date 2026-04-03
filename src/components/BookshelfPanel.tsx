import { useState, useCallback, useRef, useEffect, useMemo, memo } from 'react';
import { useBookshelfStore, type BookshelfNode } from '../stores/bookshelfStore';
import { useNavigationStore } from '../stores/navigationStore';
import { SystemAPI } from '../services/api';
import { confirmDialog } from '../services/api';
import { useTranslation } from '../i18n';
import { normalizePath, isArchivePath } from '../stores/viewerStore.utils';
import { AnyPath } from '../types/paths';
import {
  BookMarked,
  FolderPlus,
  FilePlus,
  Trash2,
  Pencil,
} from 'lucide-react';
import { RenameOverlay } from './RenameOverlay';
import { FileIcon } from './FileIcon';
import { BookshelfContextMenu } from './BookshelfContextMenu';
import styles from './BookshelfPanel.module.css';
import classicBookshelf from '../assets/icons/classic-bookshelf.svg?url';

export const BookshelfPanel = memo(function BookshelfPanel() {
  const { t } = useTranslation();
  const {
    nodes,
    expandedIds,
    selectedId,
    addCategory,
    addItem,
    removeNode,
    renameNode,
    toggleExpand,
    setSelectedId,
    findNode,
  } = useBookshelfStore();
  const loadDirectory = useNavigationStore((s) => s.loadDirectory);
  const rawCurrentPath = useNavigationStore((s) => s.currentPath);
  const pendingPath = useNavigationStore((s) => s.pendingPath);
  const currentPath = pendingPath ?? rawCurrentPath;

  // Pre-build path→id lookup map + id→parent chain (rebuilt only when nodes change)
  const { pathToIdMap, parentChainMap } = useMemo(() => {
    const pathMap = new Map<string, string>();
    const chainMap = new Map<string, string[]>(); // id → ancestor category ids
    const walk = (list: BookshelfNode[], ancestors: string[]) => {
      for (const n of list) {
        if (n.type === 'item') {
          pathMap.set(normalizePath(n.path).toLowerCase(), n.id);
          chainMap.set(n.id, ancestors);
        } else if (n.type === 'category') {
          chainMap.set(n.id, ancestors);
          walk(n.children, [...ancestors, n.id]);
        }
      }
    };
    walk(nodes, []);
    return { pathToIdMap: pathMap, parentChainMap: chainMap };
  }, [nodes]);

  // Sync selectedId with currentPath and auto-expand parent categories
  useEffect(() => {
    if (!rawCurrentPath) return;
    const normCur = normalizePath(String(rawCurrentPath)).replace(/!$/, '').toLowerCase();
    const matchId = pathToIdMap.get(normCur) ?? null;
    if (matchId && matchId !== selectedId) {
      setSelectedId(matchId);
      // Auto-expand parent categories so the item is visible
      const ancestors = parentChainMap.get(matchId);
      if (ancestors && ancestors.length > 0) {
        const current = useBookshelfStore.getState().expandedIds;
        const missing = ancestors.filter(id => !current.has(id));
        if (missing.length > 0) {
          const next = new Set(current);
          for (const id of missing) next.add(id);
          useBookshelfStore.getState().setExpandedIds(next);
        }
      }
    }
  }, [rawCurrentPath, pathToIdMap, parentChainMap, selectedId, setSelectedId]);

  // Auto-scroll to keep highlighted item visible (lightweight, no re-render)
  useEffect(() => {
    if (!currentPath) return;
    const normCur = normalizePath(String(currentPath)).replace(/!$/, '').toLowerCase();
    const matchId = pathToIdMap.get(normCur) ?? null;
    if (matchId) {
      const el = panelRef.current?.querySelector(`[data-bookshelf-id="${matchId}"]`);
      if (el) el.scrollIntoView({ block: 'nearest' });
    }
  }, [currentPath, pathToIdMap]);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [showCreateCategoryOverlay, setShowCreateCategoryOverlay] = useState(false);
  const [rootExpanded, setRootExpanded] = useState(true);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; node: BookshelfNode } | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const handleNewCategory = useCallback(() => {
    setShowCreateCategoryOverlay(true);
  }, []);

  const onCreateCategorySave = useCallback(
    (name: string) => {
      if (!name.trim()) {
        setShowCreateCategoryOverlay(false);
        return;
      }
      const parentId = selectedId && findNode(selectedId)?.type === 'category' ? selectedId : null;
      addCategory(parentId, name.trim());
      setShowCreateCategoryOverlay(false);
    },
    [selectedId, findNode, addCategory]
  );

  const handleAddFolder = useCallback(async () => {
    setAddMenuOpen(false);
    const res = await SystemAPI.selectFolder();
    if (res.ok && res.data) {
      const path = normalizePath(res.data);
      const name = path.split(/[/\\]/).filter(Boolean).pop() || path;
      const parentId = selectedId && findNode(selectedId)?.type === 'category' ? selectedId : null;
      addItem(parentId, path, name, false);
    }
  }, [selectedId, findNode, addItem]);

  const handleAddFile = useCallback(async () => {
    setAddMenuOpen(false);
    const res = await SystemAPI.selectFile();
    if (res.ok && res.data?.path) {
      const path = normalizePath(res.data.path);
      const name = path.split(/[/\\]/).filter(Boolean).pop() || path;
      const parentId = selectedId && findNode(selectedId)?.type === 'category' ? selectedId : null;
      addItem(parentId, path, name, isArchivePath(path));
    }
  }, [selectedId, findNode, addItem]);

  const handleRemove = useCallback(async () => {
    if (!selectedId) return;
    const node = findNode(selectedId);
    if (!node) return;
    if (node.type === 'category') {
      const ok = await confirmDialog(t('bookshelf.confirmRemoveCategory', { name: node.name }), {
        okLabel: t('bookshelf.removeCategory'),
        cancelLabel: t('common.cancel'),
      });
      if (ok) removeNode(selectedId);
    } else {
      removeNode(selectedId);
    }
  }, [selectedId, findNode, removeNode, t]);

  const handleRename = useCallback(() => {
    if (!selectedId) return;
    const node = findNode(selectedId);
    if (node) setEditingId(node.id);
  }, [selectedId, findNode]);

  const handleRenameSubmit = useCallback(
    (id: string, newName: string) => {
      const trimmed = newName.trim();
      if (!trimmed) {
        setEditingId(null);
        return;
      }
      const node = findNode(id);
      if (node && trimmed !== node.name) {
        renameNode(id, trimmed);
      }
      setEditingId(null);
    },
    [findNode, renameNode]
  );

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== 'F2') return;
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) return;
      if (editingId || showCreateCategoryOverlay) return;
      if (!selectedId) return;
      // 本棚パネル内にフォーカスがあるときだけ F2 でリネーム（ファイル一覧との競合を避ける）
      if (panelRef.current && !panelRef.current.contains(document.activeElement)) return;
      e.preventDefault();
      const node = findNode(selectedId);
      if (node) setEditingId(node.id);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [selectedId, editingId, showCreateCategoryOverlay, findNode]);

  const getRemoveButtonLabel = useCallback(() => {
    if (!selectedId) return t('bookshelf.removeFromBookshelf');
    const node = findNode(selectedId);
    return node?.type === 'category' ? t('bookshelf.removeCategory') : t('bookshelf.removeFromBookshelf');
  }, [selectedId, findNode, t]);

  const handleItemClick = useCallback(
    (node: BookshelfNode) => {
      setSelectedId(node.id);
      if (node.type === 'item') {
        loadDirectory(node.isArchive ? `${node.path}!` : node.path);
      } else if (node.type === 'category') {
        // カテゴリ配下の全アイテムをファイルリストに表示
        type BookshelfItem = Extract<BookshelfNode, { type: 'item' }>;
        const collectItems = (n: BookshelfNode): BookshelfItem[] => {
          if (n.type === 'item') return [n];
          return n.children.flatMap(collectItems);
        };
        const items = collectItems(node);
        if (items.length > 0) {
          const entries = items.map((item) => ({
            name: item.name,
            path: normalizePath(item.path),
            isDirectory: !item.isArchive,
            isArchive: !!item.isArchive,
            size: 0,
            mtime: 0,
          }));
          useNavigationStore.setState({
            currentPath: `bookshelf:${node.id}` as AnyPath,
            entries,
            isLoading: false,
            error: null,
          });
        }
      }
    },
    [setSelectedId, loadDirectory]
  );

  const normCurrentLower = currentPath ? normalizePath(String(currentPath)).replace(/!$/, '').toLowerCase() : null;

  const renderNode = (node: BookshelfNode, depth: number) => {
    if (node.type === 'category') {
      const isExpanded = expandedIds.has(node.id);
      const children = node.children;
      const hasChildren = children.length > 0;
      const isExpandable = hasChildren;
      const isSelected = selectedId === node.id;
      const lineX = depth * 18 + 14;
      return (
        <div key={node.id} className={styles.bookshelfNodeWrap} style={{ position: 'relative' }}>
          <div
            className="tree-item"
            style={{ paddingLeft: depth * 18 + 8, position: 'relative' }}
            onContextMenu={(e) => {
              e.preventDefault();
              setSelectedId(node.id);
              setContextMenu({ x: e.clientX, y: e.clientY, node });
            }}
          >
            <div className={styles.treeItemLines} style={{ position: 'absolute', left: 0, top: 0, height: 'var(--row-height)' }}>
              {depth > 0 && (
                <div
                  className={styles.treeItemLineH}
                  style={{
                    left: (depth - 1) * 18 + 14,
                    width: 16,
                    top: '50%',
                    marginTop: -1,
                  }}
                />
              )}
            </div>
            <span
              className={`tree-expand ${isExpandable ? '' : 'empty'}`}
              onClick={(e) => {
                e.stopPropagation();
                if (isExpandable) {
                  toggleExpand(node.id);
                  setSelectedId(node.id);
                }
              }}
              role="button"
              style={{ marginRight: 6 }}
            >
              {isExpandable ? (isExpanded ? '-' : '+') : ' '}
            </span>
            <div
              className="tree-item-content"
              onClick={() => {
                if (editingId !== node.id) {
                  handleItemClick(node);
                }
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                if (editingId !== node.id && isExpandable) {
                  toggleExpand(node.id);
                }
              }}
            >
              <FileIcon path="" isDirectory size={18} style={{ marginRight: 6 }} variant="classic" />
              {editingId === node.id ? (
                <input
                  autoFocus
                  type="text"
                  className={styles.renameInput}
                  defaultValue={node.name}
                  onClick={(e) => e.stopPropagation()}
                  onFocus={(e) => e.currentTarget.select()}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setEditingId(null);
                    else if (e.key === 'Enter') handleRenameSubmit(node.id, e.currentTarget.value);
                  }}
                  onBlur={(e) => handleRenameSubmit(node.id, e.currentTarget.value)}
                />
              ) : (
                <span className={`tree-name ${isSelected ? 'selected' : ''}`}>{node.name}</span>
              )}
            </div>
          </div>
          {isExpanded && hasChildren && (
            <div className={styles.treeChildrenWithLine} style={{ position: 'relative' }}>
              <div
                className={styles.treeItemLineV}
                style={{ left: lineX, top: 0, bottom: 0 }}
              />
              {children.map((c) => renderNode(c, depth + 1))}
            </div>
          )}
        </div>
      );
    } else {
      const pathMatch = normCurrentLower ? normCurrentLower === normalizePath(node.path).toLowerCase() : false;
      // When pendingPath is active, only use path-based highlight (not stale selectedId)
      const isSelected = pendingPath ? pathMatch : (selectedId === node.id || pathMatch);
      return (
        <div
          key={node.id}
          className={styles.bookshelfNodeWrap}
          style={{ position: 'relative' }}
          data-bookshelf-id={node.id}
        >
          <div
            className="tree-item"
            style={{ paddingLeft: depth * 18 + 8, position: 'relative' }}
            onClick={() => editingId !== node.id && handleItemClick(node)}
            onContextMenu={(e) => {
              e.preventDefault();
              setSelectedId(node.id);
              setContextMenu({ x: e.clientX, y: e.clientY, node });
            }}
          >
            <div className={styles.treeItemLines} style={{ position: 'absolute', left: 0, top: 0, height: 'var(--row-height)' }}>
              {depth > 0 && (
                <div
                  className={styles.treeItemLineH}
                  style={{
                    left: (depth - 1) * 18 + 14,
                    width: 16,
                    top: '50%',
                    marginTop: -1,
                  }}
                />
              )}
            </div>
            <span className="tree-expand empty" style={{ marginRight: 6 }}> </span>
            <div className="tree-item-content" onClick={(e) => editingId === node.id && e.stopPropagation()}>
              <FileIcon path={node.path} isDirectory={!node.isArchive} size={18} style={{ marginRight: 6 }} variant="system" />
              {editingId === node.id ? (
                <input
                  autoFocus
                  type="text"
                  className={styles.renameInput}
                  defaultValue={node.name}
                  onClick={(e) => e.stopPropagation()}
                  onFocus={(e) => e.currentTarget.select()}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setEditingId(null);
                    else if (e.key === 'Enter') handleRenameSubmit(node.id, e.currentTarget.value);
                  }}
                  onBlur={(e) => handleRenameSubmit(node.id, e.currentTarget.value)}
                />
              ) : (
                <span className={`tree-name ${isSelected ? 'selected' : ''}`}>{node.name}</span>
              )}
            </div>
          </div>
        </div>
      );
    }
  };

  return (
    <div ref={panelRef} className="folder-tree" tabIndex={0}>
      <div className={`folder-tree-header ${styles.headerWithActions}`}>
        <BookMarked size={18} className={styles.titleIcon} />
        <span>{t('bookshelf.title')}</span>
        <div className={styles.headerActions}>
          <button className={styles.actionBtn} onClick={handleNewCategory} title={t('bookshelf.newCategory')}>
            <FolderPlus size={14} />
            <span>{t('bookshelf.newCategory')}</span>
          </button>
          <div className={styles.addDropdown}>
            <button
              className={styles.actionBtn}
              onClick={() => setAddMenuOpen(!addMenuOpen)}
              title={t('bookshelf.add')}
            >
              <FilePlus size={14} />
              <span>{t('bookshelf.add')}</span>
            </button>
            {addMenuOpen && (
              <>
                <div className={styles.addDropdownBackdrop} onClick={() => setAddMenuOpen(false)} />
                <div className={styles.addDropdownMenu}>
                  <button onClick={handleAddFolder}>{t('bookshelf.addFolder')}</button>
                  <button onClick={handleAddFile}>{t('bookshelf.addFile')}</button>
                </div>
              </>
            )}
          </div>
          <button
            className={styles.actionBtn}
            onClick={handleRename}
            disabled={!selectedId}
            title={t('bookshelf.rename')}
          >
            <Pencil size={14} />
          </button>
          <button
            className={styles.actionBtn}
            onClick={handleRemove}
            disabled={!selectedId}
            title={getRemoveButtonLabel()}
          >
            <Trash2 size={14} />
          </button>
        </div>
      </div>
      <div
        className="folder-tree-content"
        style={{ flex: 1, overflow: 'auto', minHeight: 0 }}
        onMouseDown={() => panelRef.current?.focus()}
      >
        <div className={styles.bookshelfTree} style={{ padding: '2px 0' }}>
          {/* ルート: 本棚 + アイコン（＋−表示） */}
          <div className={styles.bookshelfNodeWrap} style={{ position: 'relative' }}>
            <div className="tree-item" style={{ paddingLeft: 8 }}>
              <span
                className={`tree-expand ${nodes.length > 0 ? '' : 'empty'}`}
                onClick={(e) => {
                  e.stopPropagation();
                  if (nodes.length > 0) setRootExpanded((v) => !v);
                }}
                role="button"
                style={{ marginRight: 6 }}
              >
                {nodes.length > 0 ? (rootExpanded ? '-' : '+') : ' '}
              </span>
              <div
                className="tree-item-content"
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (nodes.length > 0) setRootExpanded((v) => !v);
                }}
                style={{ cursor: nodes.length > 0 ? 'pointer' : 'default' }}
              >
                <img src={classicBookshelf} alt="" width={18} height={18} style={{ marginRight: 6, flexShrink: 0 }} />
                <span className="tree-name">{t('bookshelf.title')}</span>
              </div>
            </div>
          </div>
          {/* 子ノード（ルート直下の垂直線 + 子要素） */}
          {rootExpanded && nodes.length > 0 && (
            <div className={styles.treeChildrenWithLine} style={{ position: 'relative' }}>
              <div className={styles.treeItemLineV} style={{ left: 14, top: 0, bottom: 0 }} />
              {nodes.map((n) => renderNode(n, 1))}
            </div>
          )}
          {nodes.length === 0 && (
            <div className="folder-tree-empty" style={{ paddingLeft: 8 }}>{t('bookshelf.emptyHint')}</div>
          )}
        </div>
      </div>
      {showCreateCategoryOverlay && (
        <RenameOverlay
          title={t('bookshelf.createCategoryTitle')}
          initialValue={t('bookshelf.newCategoryDefaultName')}
          onSave={onCreateCategorySave}
          onCancel={() => setShowCreateCategoryOverlay(false)}
        />
      )}
      {contextMenu && (
        <BookshelfContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          node={contextMenu.node}
          onRename={() => {
            setEditingId(contextMenu.node.id);
            setContextMenu(null);
          }}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
});
