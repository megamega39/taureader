import { create } from 'zustand';
import { startTransition } from 'react';
import { FileSystemAPI, HistoryAPI } from '../services/api';
import { DirectoryEntry, HistoryEntry } from '../types';
import { normalizePath, getParentPath, isArchiveOpened, isArchivePath, ensureOpenedPath, splitArchivePath, isVideoPath, isAudioPath } from './viewerStore.utils';

const MAX_HISTORY = 30;

// Pending target for folder nav: allows rapid key repeat to skip intermediate folders
let pendingFolderTarget: FlatNavItem | null = null;
let pendingPathRaf: number | null = null;
let folderLoadTimer: ReturnType<typeof setTimeout> | null = null;

// Settle the visual state (currentPath) without loading
function settleFolderNav() {
  const t = pendingFolderTarget;
  pendingFolderTarget = null;
  if (!t) {
    useNavigationStore.setState({ pendingPath: null });
    return;
  }
  if (t.prefix) {
    const currentPrefix = useLayoutStore.getState().activeTreePrefix;
    if (t.prefix !== currentPrefix) {
      useLayoutStore.getState().setActiveTreePrefix(t.prefix);
    }
  }
  const destPath = t.skipLoad ? t.path as AnyPath : (t.isArchive ? `${t.path}!` : t.path) as AnyPath;
  useNavigationStore.setState({ currentPath: destPath, pendingPath: null });
  // Schedule loadDirectory after 300ms of inactivity (user stopped navigating)
  if (!t.skipLoad) {
    if (folderLoadTimer) clearTimeout(folderLoadTimer);
    folderLoadTimer = setTimeout(() => {
      folderLoadTimer = null;
      const { loadDirectory } = useNavigationStore.getState();
      loadDirectory(destPath, { pushHistory: true, skipReveal: true });
    }, 300);
  }
}

// Listen for keyup to settle the highlight (loadDirectory is deferred)
if (typeof window !== 'undefined') {
  window.addEventListener('keyup', () => {
    if (pendingFolderTarget) settleFolderNav();
  });
}

function debouncedFolderNav(target: FlatNavItem) {
  pendingFolderTarget = target;
  // Cancel any pending load from a previous settle
  if (folderLoadTimer) { clearTimeout(folderLoadTimer); folderLoadTimer = null; }
  // Batch pendingPath updates to one per animation frame to avoid render thrashing
  if (pendingPathRaf === null) {
    pendingPathRaf = requestAnimationFrame(() => {
      pendingPathRaf = null;
      if (pendingFolderTarget) {
        const destPath = (pendingFolderTarget.isArchive ? `${pendingFolderTarget.path}!` : pendingFolderTarget.path) as AnyPath;
        useNavigationStore.setState({ pendingPath: destPath });
        // Update activeTreePrefix when crossing section boundaries
        if (pendingFolderTarget.prefix) {
          const currentPrefix = useLayoutStore.getState().activeTreePrefix;
          if (pendingFolderTarget.prefix !== currentPrefix) {
            useLayoutStore.getState().setActiveTreePrefix(pendingFolderTarget.prefix);
          }
        }
      }
    });
  }
}

/** Cached flat nav list with O(1) index lookup */
interface FlatNavItem { path: string; pathLower: string; isArchive: boolean; prefix?: string; skipLoad?: boolean }
interface FlatNavCache { list: FlatNavItem[]; indexMap: Map<string, number> }

function buildFlatNavCache(items: FlatNavItem[]): FlatNavCache {
  const indexMap = new Map<string, number>();
  for (let i = 0; i < items.length; i++) {
    const pl = items[i].pathLower;
    if (items[i].prefix) {
      indexMap.set(`${items[i].prefix}:${pl}`, i);
    }
    // Also register without prefix (first-wins, for initial lookup when prefix is unknown)
    if (!indexMap.has(pl)) {
      indexMap.set(pl, i);
    }
  }
  return { list: items, indexMap };
}

// --- Tree flat list ---
let _flatTreeNav: FlatNavCache | null = null;
let _flatTreeDeps: { treeChildren: unknown; expandedPaths: unknown; treeRoots: unknown; favorites: unknown; favSectionExpanded: unknown } | null = null;

function getFlatTreeNav(): FlatNavCache {
  const tree = useTreeStore.getState();
  const { treeChildren, expandedPaths, treeRoots, favSectionExpanded } = tree;
  const favorites = useFavoriteStore.getState().favorites;
  if (_flatTreeNav && _flatTreeDeps &&
      _flatTreeDeps.treeChildren === treeChildren &&
      _flatTreeDeps.expandedPaths === expandedPaths &&
      _flatTreeDeps.treeRoots === treeRoots &&
      _flatTreeDeps.favorites === favorites &&
      _flatTreeDeps.favSectionExpanded === favSectionExpanded) {
    return _flatTreeNav;
  }
  const result: FlatNavItem[] = [];
  const walk = (parentPath: string, prefix: string) => {
    const normParent = normalizePath(parentPath);
    const lookupPath = isArchivePath(normParent) && !isArchiveOpened(normParent)
      ? normalizePath(normParent + '!') : normParent;
    const children = treeChildren[lookupPath];
    if (!children) return;
    for (const child of children) {
      const normPath = normalizePath(child.path);
      const nodeKey = `${prefix}-${normPath}`;
      const isArch = !!(child.isArchive ?? isArchivePath(normPath));
      result.push({ path: normPath, pathLower: normPath.toLowerCase(), isArchive: isArch, prefix });
      const isExpanded = expandedPaths[nodeKey]
        || (isArch && expandedPaths[`${prefix}-${normPath}!`]);
      if (isExpanded) walk(normPath, prefix);
    }
  };

  // 1. Favorites header (always navigable)
  result.push({ path: 'favorites', pathLower: 'favorites', isArchive: false, prefix: 'fav', skipLoad: true });

  // 2. Favorites items (only when section is expanded)
  if (favSectionExpanded && favorites.length > 0) {
    for (const fav of favorites) {
      const normPath = normalizePath(fav.path);
      const nodeKey = `favorite-${normPath}`;
      const isArch = isArchivePath(normPath);
      result.push({ path: normPath, pathLower: normPath.toLowerCase(), isArchive: isArch, prefix: 'favorite' });
      if (expandedPaths[nodeKey as string]) walk(normPath, 'favorite');
    }
  }

  // 3. Regular tree roots (always included)
  for (const root of treeRoots) {
    const normPath = normalizePath(root.path);
    const isVirtual = normPath === 'pc' || normPath === 'network';
    const prefix = normPath === 'pc' ? 'pc' : (normPath === 'network' ? 'network' : 'special');
    const nodeKey = `${prefix}-${normPath}`;
    result.push({ path: normPath, pathLower: normPath.toLowerCase(), isArchive: false, prefix, skipLoad: isVirtual });
    if (expandedPaths[nodeKey]) walk(normPath, prefix);
  }

  _flatTreeNav = buildFlatNavCache(result);
  _flatTreeDeps = { treeChildren, expandedPaths, treeRoots, favorites, favSectionExpanded };
  return _flatTreeNav;
}

// --- Bookshelf flat list ---
let _flatBookshelfNav: FlatNavCache | null = null;
let _flatBookshelfDeps: { nodes: unknown; expandedIds: unknown } | null = null;

function getFlatBookshelfNav(): FlatNavCache {
  const { nodes, expandedIds } = useBookshelfStore.getState();
  if (_flatBookshelfNav && _flatBookshelfDeps &&
      _flatBookshelfDeps.nodes === nodes && _flatBookshelfDeps.expandedIds === expandedIds) {
    return _flatBookshelfNav;
  }
  const result: FlatNavItem[] = [];
  const walk = (list: BookshelfNode[]) => {
    for (const n of list) {
      if (n.type === 'item') {
        const p = normalizePath(n.path);
        result.push({ path: p, pathLower: p.toLowerCase(), isArchive: !!n.isArchive });
      } else if (n.type === 'category') {
        if (expandedIds.has(n.id)) walk(n.children);
      }
    }
  };
  walk(nodes);
  _flatBookshelfNav = buildFlatNavCache(result);
  _flatBookshelfDeps = { nodes, expandedIds };
  return _flatBookshelfNav;
}

// --- History flat list ---
let _flatHistoryNav: FlatNavCache | null = null;
let _flatHistoryDeps: unknown = null;

function getFlatHistoryNav(): FlatNavCache {
  const entries = useHistoryPanelStore.getState().entries;
  if (_flatHistoryNav && _flatHistoryDeps === entries) return _flatHistoryNav;
  _flatHistoryNav = buildFlatNavCache(entries.map(e => {
    const p = e.path.replace(/!$/, '');
    return { path: p, pathLower: p.toLowerCase(), isArchive: e.entry_type === 'archive' };
  }));
  _flatHistoryDeps = entries;
  return _flatHistoryNav;
}

/** Get cached flat nav for the currently active panel */
function getCurrentFlatNav(): FlatNavCache {
  const layout = useLayoutStore.getState();
  if (layout.showHistoryPanel) return getFlatHistoryNav();
  if (layout.showBookshelfPanel) return getFlatBookshelfNav();
  return getFlatTreeNav();
}

function stripPathPrefix(p: string): string {
  for (const prefix of ['pc-', 'special-', 'favorite-', 'network-']) {
    if (p.startsWith(prefix)) {
      const rest = p.slice(prefix.length);
      // Only strip if result looks like absolute path (avoid turning "special-Desktop" -> "Desktop")
      if (/^[a-zA-Z]:[/\\]/.test(rest) || rest.startsWith('/') || rest.startsWith('\\\\')) {
        return rest;
      }
    }
  }
  return p;
}
import { AnyPath } from '../types/paths';
import { useAppStore } from './appStore';
import { useSettingsStore } from './settingsStore';
import { useTreeStore } from './treeStore';
import { useLayoutStore } from './layoutStore';
import { useHistoryPanelStore } from './historyPanelStore';
import { useBookshelfStore, type BookshelfNode } from './bookshelfStore';
import { useFavoriteStore } from './favoriteStore';

export interface NavigationState {
  currentPath: AnyPath | null;
  /** Lightweight pending path for highlight-only during key repeat (no side effects) */
  pendingPath: AnyPath | null;
  entries: DirectoryEntry[];
  history: HistoryEntry[];
  historyIndex: number;
  isLoading: boolean;
  error: string | null;
  currentLoadId: number;

  loadDirectory: (path: AnyPath | string, opts?: { pushHistory?: boolean; skipSelect?: boolean; selectedPath?: AnyPath; skipReveal?: boolean }) => Promise<void>;
  setCurrentPath: (path: AnyPath | string | null) => void;
  goBack: () => void;
  goForward: () => void;
  goUp: () => void;
  refresh: () => Promise<void>;
  jumpToHistory: (index: number) => void;
  removeEntry: (path: string) => void;
  nextFolder: () => void;
  prevFolder: () => void;
  canGoBack: () => boolean;
  canGoForward: () => boolean;
  canGoUp: () => boolean;
}

export const useNavigationStore = create<NavigationState>((set, get) => ({
  pendingPath: null,
  currentPath: null,
  entries: [],
  history: [],
  historyIndex: -1,
  isLoading: false,
  error: null,
  currentLoadId: 0,

  nextFolder: () => {
    const { list, indexMap } = getCurrentFlatNav();
    if (list.length === 0) return;
    const pathLower = pendingFolderTarget
      ? pendingFolderTarget.pathLower
      : normalizePath(get().currentPath).replace(/!$/, '').toLowerCase();
    const prefix = pendingFolderTarget?.prefix ?? useLayoutStore.getState().activeTreePrefix ?? undefined;
    const idx = (prefix ? indexMap.get(`${prefix}:${pathLower}`) : undefined) ?? indexMap.get(pathLower);
    if (idx !== undefined && idx < list.length - 1) {
      debouncedFolderNav(list[idx + 1]);
    } else if (idx === undefined && list.length > 0) {
      // Current path not in list (e.g. bookshelf category selected) — start from first item
      debouncedFolderNav(list[0]);
    }
  },

  prevFolder: () => {
    const { list, indexMap } = getCurrentFlatNav();
    if (list.length === 0) return;
    const pathLower = pendingFolderTarget
      ? pendingFolderTarget.pathLower
      : normalizePath(get().currentPath).replace(/!$/, '').toLowerCase();
    const prefix = pendingFolderTarget?.prefix ?? useLayoutStore.getState().activeTreePrefix ?? undefined;
    const idx = (prefix ? indexMap.get(`${prefix}:${pathLower}`) : undefined) ?? indexMap.get(pathLower);
    if (idx !== undefined && idx > 0) {
      debouncedFolderNav(list[idx - 1]);
    } else if (idx === undefined && list.length > 0) {
      // Current path not in list — start from last item
      debouncedFolderNav(list[list.length - 1]);
    }
  },

  canGoBack: () => get().historyIndex > 0,
  canGoForward: () => get().historyIndex < get().history.length - 1,
  removeEntry: (entryPath: string) => {
    const norm = normalizePath(entryPath);
    set((s) => ({
      entries: s.entries.filter((e) => normalizePath(e.path) !== norm),
    }));
  },

  canGoUp: () => {
    const { currentPath } = get();
    if (!currentPath) return false;
    const str = currentPath as string;
    if (str === 'pc' || str === 'network') return false;
    if (str.includes('!')) return true; // Inside archive
    // Simple check for root like C: or / (Linux)
    return str.split(/[/\\]/).filter(Boolean).length > 1;
  },

  setCurrentPath: (path) => set({ currentPath: path != null ? (path as AnyPath) : null }),

  goBack: () => {
    const { historyIndex, history, loadDirectory } = get();
    if (historyIndex <= 0) return;
    const newIdx = historyIndex - 1;
    set({ historyIndex: newIdx });
    loadDirectory(history[newIdx].path, { pushHistory: false });
  },

  goForward: () => {
    const { historyIndex, history, loadDirectory } = get();
    if (historyIndex >= history.length - 1) return;
    const newIdx = historyIndex + 1;
    set({ historyIndex: newIdx });
    loadDirectory(history[newIdx].path, { pushHistory: false });
  },

  goUp: () => {
    const { currentPath, loadDirectory } = get();
    if (!currentPath) return;
    
    const normalized = normalizePath(currentPath);
    const { archivePath, innerPath } = splitArchivePath(normalized);
    
    if (innerPath) {
      if (innerPath === '') {
        const parent = getParentPath(archivePath);
        if (parent) loadDirectory(parent);
      } else {
        const parent = getParentPath(normalized);
        if (parent) loadDirectory(parent);
      }
    } else if (isArchiveOpened(normalized)) {
      const parent = getParentPath(normalized);
      if (parent) loadDirectory(parent);
    } else {
      const parent = getParentPath(currentPath);
      if (parent) loadDirectory(parent);
    }
  },

  refresh: async () => {
    const { currentPath, loadDirectory } = get();
    if (!currentPath) return;
    // We'll need to coordinate with mediaStore to restore selection
    // For now, simple refresh
    await loadDirectory(currentPath, { pushHistory: false });
  },

  jumpToHistory: (index: number) => {
    const { history, loadDirectory } = get();
    if (index < 0 || index >= history.length) return;
    set({ historyIndex: index });
    loadDirectory(history[index].path, { pushHistory: false });
  },

  loadDirectory: async (path, opts = {}) => {
    // Cancel any pending deferred load from keyboard navigation
    if (folderLoadTimer) { clearTimeout(folderLoadTimer); folderLoadTimer = null; }
    const { pushHistory = true, skipReveal = false } = opts;
    const appStore = useAppStore.getState();
    const { currentLoadId } = get();
    const loadId = currentLoadId + 1;
    appStore.setFileListFilter('');
    set({ isLoading: true, error: null, currentLoadId: loadId });

    const normPath = normalizePath(path as string);
    const normPathNoPrefix = stripPathPrefix(normPath);
    const resolvedPath = ensureOpenedPath(normPathNoPrefix);
    if (normPath !== normPathNoPrefix) {
      console.debug('[loadDirectory] stripped prefix', { original: path, cleaned: normPathNoPrefix });
    }

    const { history, historyIndex } = get();
    const lastHistoryPath = historyIndex >= 0 && historyIndex < history.length ? history[historyIndex].path : null;
    if (pushHistory && resolvedPath !== lastHistoryPath) {
      const newHistory = history.slice(0, historyIndex + 1);
      // 重複排除: 同じパスの古いエントリを削除
      const dupIdx = newHistory.findIndex(h => h.path === resolvedPath);
      if (dupIdx >= 0) {
        newHistory.splice(dupIdx, 1);
      }
      let type: 'folder' | 'archive' | 'pc' | 'network' | 'other' = 'folder';
      const strNorm = resolvedPath as string;
      if (strNorm === 'pc') type = 'pc';
      else if (strNorm === 'network') type = 'network';
      else if (isArchiveOpened(resolvedPath)) type = 'archive';

      const name = strNorm === 'pc' ? 'PC' :
                   strNorm === 'network' ? 'Network' :
                   (strNorm.split(/[/\\]/).pop() || strNorm).replace('!', '');
      newHistory.push({ path: resolvedPath, name, type });
      // SQLite永続履歴に記録 (書庫・動画・音声のみ、フォルダは記録しない)
      if (type === 'archive' || isVideoPath(strNorm) || isAudioPath(strNorm)) {
        HistoryAPI.addEntry(resolvedPath as string, name, type);
      }
      if (newHistory.length > MAX_HISTORY) {
        newHistory.splice(0, newHistory.length - MAX_HISTORY);
      }
      set({ history: newHistory, historyIndex: newHistory.length - 1 });
    }
    set({ currentPath: resolvedPath });

    try {
      const isArchive = isArchiveOpened(resolvedPath);
      const recursive = useSettingsStore.getState().recursiveMedia && isArchive;
      const result = await FileSystemAPI.listDirectory(resolvedPath, { recursive });
      
      const current = get();
      if (current.currentLoadId !== loadId) {
        return;
      }

      if (!result.ok) {
        const errMsg = typeof result.error === 'string' ? result.error : String(result.error);
        set({ entries: [], error: errMsg || 'データの読み込みに失敗しました', isLoading: false });
        return;
      }

      const rawEntries = Array.isArray(result.data) ? result.data : [];
      const entries = rawEntries.map(e => ({
        ...e,
        path: normalizePath(e.path) as AnyPath
      }));
      startTransition(() => {
        set({ entries, isLoading: false, error: null });
      });
      if (!skipReveal && !pendingFolderTarget) useTreeStore.getState().revealPath(resolvedPath);
    } catch (err) {
      if (get().currentLoadId !== loadId) return;
      set({ entries: [], isLoading: false, error: err instanceof Error ? err.message : String(err) });
    }
  },
}));
