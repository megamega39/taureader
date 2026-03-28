import { useAppStore } from './appStore';
import { useNavigationStore } from './navigationStore';
import { useTreeStore } from './treeStore';
import { useMediaStore } from './mediaStore';
import { useFavoriteStore } from './favoriteStore';
import { useBookshelfStore } from './bookshelfStore';
import { PersistenceAPI, FileSystemAPI } from '../services/api';
import { VIEWER_KEY, isMediaEntry, normalizePath, ensureOpenedPath, getParentPath } from './viewerStore.utils';
import { toAnyPath } from '../types/paths';

export type ViewerFacade = ReturnType<typeof useAppStore.getState> &
  ReturnType<typeof useNavigationStore.getState> &
  ReturnType<typeof useTreeStore.getState> &
  ReturnType<typeof useMediaStore.getState> &
  ReturnType<typeof useFavoriteStore.getState>;

/**
 * legacy / facade for compatibility
 * We encourage using useAppStore, useNavigationStore, etc. directly.
 */
export function useViewerStore(): ViewerFacade;
export function useViewerStore<T>(selector: (state: ViewerFacade) => T): T;
export function useViewerStore<T>(selector?: (state: ViewerFacade) => T) {
  const app = useAppStore();
  const nav = useNavigationStore();
  const tree = useTreeStore();
  const media = useMediaStore();
  const fav = useFavoriteStore();

  const facade: ViewerFacade = {
    ...app,
    ...nav,
    ...tree,
    ...media,
    ...fav,
  };

  // Guard: if this object is accidentally used as a string (e.g. currentPath.split)
  // we give it a recognizable string value to help debugging,
  // although the actual fix is ensuring the selector works.
  if (typeof (facade as any).toString !== 'function' || (facade as any).toString === Object.prototype.toString) {
    Object.defineProperty(facade, 'toString', {
      value: () => '[ViewerStoreFacadeObject]',
      enumerable: false
    });
  }

  return selector ? selector(facade) : facade;
}

/**
 * Persistence & Side-effects Coordination
 */

export async function loadViewerFromStorage(): Promise<void> {
  try {
    const res = await PersistenceAPI.loadStore();
    if (res.ok) {
      const raw = res.data;
      // Support both new 'viewer' key and legacy 'viewer_state' key for robust restoration.
      const data = (raw[VIEWER_KEY] || raw['viewer_state']) as any;

      if (data) {
        if (Array.isArray(data.history)) useNavigationStore.setState({ history: data.history });
        if (data.historyIndex != null) useNavigationStore.setState({ historyIndex: data.historyIndex });
        if (Array.isArray(data.favorites)) useFavoriteStore.setState({ favorites: data.favorites });
        if (Array.isArray(data.bookshelfNodes)) {
          useBookshelfStore.setState({
            nodes: data.bookshelfNodes,
            // expandedIds は再起動時にリセット（セッション中のみ保持）
          });
        }
        // expandedPaths は復元しない。revealPath が currentPath のアンセストルのみ展開する
        if (data.treeChildren && typeof data.treeChildren === 'object') {
          useTreeStore.setState({ treeChildren: { ...useTreeStore.getState().treeChildren, ...data.treeChildren } });
        }

        // Load paths LAST so reveals happen after dependent data is ready
        if (data.currentPath) useNavigationStore.setState({ currentPath: data.currentPath });
        if (data.selectedPath) useMediaStore.setState({ selectedPath: data.selectedPath });

        useAppStore.setState({ isHydrated: true });
      } else {
        useAppStore.setState({ isHydrated: true });
      }
    } else {
      useAppStore.setState({ isHydrated: true });
    }
  } catch (err) {
    useAppStore.setState({ isHydrated: true });
  }
}

export async function saveViewerToStorage(): Promise<void> {
  const appState = useAppStore.getState();
  if (appState.isRestoring || !appState.isHydrated) return;

  const nav = useNavigationStore.getState();
  const media = useMediaStore.getState();
  const fav = useFavoriteStore.getState();
  const tree = useTreeStore.getState();

  const expandedArr = Object.keys(tree.expandedPaths).filter((p) => tree.expandedPaths[p as any]);
  const treeChildrenForExpanded: Record<string, { name: string; path: string; isDirectory: boolean; isArchive: boolean }[]> = {};
  const maxPaths = 150;

  const toChildrenKey = (p: string): string => {
    let raw: string = p;
    if (/^(pc|special|favorite|network)-/.test(p)) raw = p.slice(p.indexOf('-') + 1);
    return normalizePath(ensureOpenedPath(toAnyPath(raw)));
  };

  const priorityPaths = new Set<string>();
  const addAncestors = (path: string | null | undefined) => {
    let p: string | null = path ? toChildrenKey(path) : null;
    while (p) {
      priorityPaths.add(p);
      const next = getParentPath(toAnyPath(p));
      p = next != null ? (normalizePath(ensureOpenedPath(toAnyPath(next))) as string) : null;
    }
  };
  addAncestors(nav.currentPath != null ? String(nav.currentPath) : null);
  for (const f of fav.favorites) addAncestors(f.path);

  const orderedExpanded = [...expandedArr].sort((a, b) => {
    const aPri = priorityPaths.has(toChildrenKey(a));
    const bPri = priorityPaths.has(toChildrenKey(b));
    if (aPri && !bPri) return -1;
    if (!aPri && bPri) return 1;
    return 0;
  });

  for (let i = 0; i < Math.min(orderedExpanded.length, maxPaths); i++) {
    const p = orderedExpanded[i];
    const key = toChildrenKey(p);
    const children = tree.treeChildren[key as any];
    if (children && Array.isArray(children) && children.length > 0) {
      treeChildrenForExpanded[key] = children.map((c) => ({
        name: c.name,
        path: c.path,
        isDirectory: c.isDirectory,
        isArchive: c.isArchive ?? false,
      }));
    }
  }

  const bookshelf = useBookshelfStore.getState();
  const data = {
    currentPath: nav.currentPath,
    selectedPath: media.selectedPath,
    history: nav.history,
    historyIndex: nav.historyIndex,
    favorites: fav.favorites,
    expandedPaths: tree.expandedPaths,
    treeChildren: treeChildrenForExpanded,
    bookshelfNodes: bookshelf.nodes,
    bookshelfExpandedIds: [...bookshelf.expandedIds],
  };

  await PersistenceAPI.saveStore({
    [VIEWER_KEY]: data,
  });
}

/**
 * Store subscriptions - coordinating side-effects between stores.
 * All subscriptions are grouped here for maintainability.
 */
let saveTimer: ReturnType<typeof setTimeout> | null = null;
function debouncedSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveViewerToStorage();
  }, 500);
}

function initStoreSubscriptions() {
  // Favorites change -> Save
  useFavoriteStore.subscribe((state, prevState) => {
    if (state.favorites !== prevState.favorites) debouncedSave();
  });

  // Bookshelf change -> Save
  useBookshelfStore.subscribe((state, prevState) => {
    if (state.nodes !== prevState.nodes || state.expandedIds !== prevState.expandedIds) debouncedSave();
  });

  // Navigation changed -> Watcher & Save
  useNavigationStore.subscribe((state, prevState) => {
    if (state.currentPath && state.currentPath !== prevState.currentPath) {
      const strPath = state.currentPath as string;
      const norm = strPath.toLowerCase();
      if (!strPath.includes('!') && norm !== 'pc' && norm !== 'network') {
        FileSystemAPI.watchDirectory(strPath);
      }
      debouncedSave();
    }
  });

  // Directory load result -> Sync tree & media stores
  useNavigationStore.subscribe((state, prevState) => {
    if (state.entries !== prevState.entries && state.currentPath) {
      const { entries, currentPath } = state;
      const pathChanged = currentPath !== prevState.currentPath;

      // Sync Tree: only on path change or full reload (not on removeEntry)
      if (pathChanged) {
        const dirEntries = entries
          .filter(e => e.isDirectory || e.isArchive)
          .map(e => ({ name: e.name, path: e.path, isDirectory: e.isDirectory, isArchive: e.isArchive }));
        if (dirEntries.length > 0) {
          useTreeStore.setState((s: any) => ({
            treeChildren: { ...s.treeChildren, [currentPath as any]: dirEntries }
          }));
        }
      }

      // Sync Media
      const mediaEntries = entries.filter(isMediaEntry);
      const mediaStore = useMediaStore.getState();

      if (mediaEntries.length > 0 && (pathChanged || mediaStore.imageEntries.length === 0)) {
        mediaStore.setImageEntries(mediaEntries);
        const newSelected = useMediaStore.getState().selectedPath;
        if (newSelected) mediaStore.loadMedia(newSelected);
      } else if (mediaEntries.length === 0) {
        useMediaStore.setState(
          state.isLoading
            ? { imageEntries: mediaEntries }
            : {
                imageEntries: mediaEntries, selectedPath: null, selectedPaths: [],
                selectedPathsSet: new Set(), mediaBlobUrl: null, mediaBlobUrls: [], mediaType: null,
              }
        );
      }
    }
  });

  // Global file watcher (suppressed briefly after app-initiated deletions)
  let watcherSuppressedUntil = 0;
  window.addEventListener('file-deleted', () => { watcherSuppressedUntil = Date.now() + 1000; });
  window.addEventListener('folder-deleted', () => { watcherSuppressedUntil = Date.now() + 1000; });

  FileSystemAPI.onFileSystemChanged(({ path }) => {
    if (typeof path !== 'string') return;
    if (Date.now() < watcherSuppressedUntil) return;
    const nav = useNavigationStore.getState();
    if (nav.currentPath === path && !nav.isLoading) {
      nav.loadDirectory(path, { pushHistory: false });
    }
  });
}

// Auto-initialize subscriptions on module load
initStoreSubscriptions();
