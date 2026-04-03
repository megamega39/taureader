import { create } from 'zustand';
import { FileSystemAPI } from '../services/api';
import { DirectoryEntry } from '../types';
import { normalizePath, getParentPath, ensureOpenedPath, splitArchivePath, isArchiveOpened, getFileTypeForSort } from './viewerStore.utils';
import { AnyPath, toAnyPath } from '../types/paths';
import { useFavoriteStore } from './favoriteStore';
import { useAppStore } from './appStore';
import { useLayoutStore } from './layoutStore';

function sortTreeChildren(children: DirectoryEntry[]): DirectoryEntry[] {
  const { treeSortBy, treeSortOrder } = useLayoutStore.getState();
  const mul = treeSortOrder === 'asc' ? 1 : -1;
  return children.sort((a, b) => {
    let cmp = 0;
    if (treeSortBy === 'name') {
      cmp = a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
    } else if (treeSortBy === 'size') {
      cmp = (a.size ?? 0) - (b.size ?? 0);
    } else if (treeSortBy === 'mtime') {
      cmp = (a.mtime ?? 0) - (b.mtime ?? 0);
    } else {
      cmp = getFileTypeForSort(a).localeCompare(getFileTypeForSort(b));
      if (cmp === 0) cmp = a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
    }
    return cmp * mul;
  });
}

export interface TreeState {
  treeRoots: { name: string; path: string }[];
  expandedPaths: Record<string, boolean>;
  treeChildren: Record<string, DirectoryEntry[]>;
  loadingPaths: Record<string, boolean>;
  editingNodeId: string | null;
  selectedTreePath: string | null;

  setTreeRoots: (roots: { name: string; path: AnyPath }[]) => void;
  setEditingNodeId: (id: string | AnyPath | null) => void;
  setSelectedTreePath: (path: string | null) => void;
  toggleExpand: (path: AnyPath | string) => void;
  expandPath: (path: AnyPath | string) => void;
  refreshTreeChildren: (path: AnyPath) => void;
  ensureTreeChildren: (idOrPath: AnyPath | string) => Promise<void>;
  initTree: () => Promise<void>;
  expandAncestors: (path: AnyPath) => void;
  initExpandedFolders: () => Promise<void>;
  revealPath: (path: AnyPath) => Promise<void>;
  resortAllChildren: () => void;
  favSectionExpanded: boolean;
  toggleFavSection: () => void;
  setFavSectionExpanded: (v: boolean) => void;
}

export const useTreeStore = create<TreeState>((set, get) => ({
  treeRoots: [],
  expandedPaths: {},
  treeChildren: {},
  loadingPaths: {},
  editingNodeId: null,
  selectedTreePath: null,
  favSectionExpanded: false,

  toggleFavSection: () => set((s) => ({ favSectionExpanded: !s.favSectionExpanded })),
  setFavSectionExpanded: (v) => set({ favSectionExpanded: v }),
  resortAllChildren: () => {
    const { treeChildren, ensureTreeChildren } = get();
    const { treeSortBy } = useLayoutStore.getState();
    const needsMeta = treeSortBy === 'size' || treeSortBy === 'mtime';
    const sorted: Record<string, DirectoryEntry[]> = {};
    const staleKeys: string[] = [];

    for (const [key, children] of Object.entries(treeChildren)) {
      if (needsMeta && children.length > 0 && children[0][treeSortBy] === undefined) {
        staleKeys.push(key);
        sorted[key] = children; // preserve stale entries until refetch
      } else {
        sorted[key] = sortTreeChildren([...children]);
      }
    }
    set({ treeChildren: sorted });

    // Refetch entries that lack metadata for the current sort key
    for (const key of staleKeys) {
      ensureTreeChildren(key as AnyPath);
    }
  },
  setEditingNodeId: (id) => set({ editingNodeId: id }),
  setSelectedTreePath: (path) => set({ selectedTreePath: path }),
  setTreeRoots: (roots) => set({ treeRoots: roots }),

  toggleExpand: (nodeId) =>
    set((s) => {
      const isExpanding = !s.expandedPaths[nodeId as AnyPath];
      const nextExpanded = { ...s.expandedPaths };

      if (isExpanding) {
        nextExpanded[nodeId as AnyPath] = true;
      } else {
        // Collapsing: Clean up descendant expansion states to prevent "ghost" expansions
        delete nextExpanded[nodeId as AnyPath];

        // Find and remove descendants
        const descendantPrefix = (nodeId === 'pc-pc') ? 'pc-' :
          (nodeId === 'network-network') ? 'network-' :
            null;

        Object.keys(nextExpanded).forEach(key => {
          if (descendantPrefix) {
            // For virtual roots, anything starting with the prefix (except the root itself) is a descendant
            if (key.startsWith(descendantPrefix) && key !== nodeId) {
              delete nextExpanded[key as AnyPath];
            }
          } else {
            // For normal folders/archives, use path separators
            if (key.startsWith(nodeId + '/') || key.startsWith(nodeId + '!')) {
              delete nextExpanded[key as AnyPath];
            }
          }
        });
      }

      return { expandedPaths: nextExpanded };
    }),

  expandPath: (path) =>
    set((s) => ({
      expandedPaths: { ...s.expandedPaths, [path as AnyPath]: true },
    })),

  refreshTreeChildren: (path) => {
    const resolvedPath = ensureOpenedPath(path);
    set((s) => {
      const next = { ...s.treeChildren };
      delete next[resolvedPath];
      return { treeChildren: next };
    });
  },

  ensureTreeChildren: async (idOrPath) => {
    let rawPath = idOrPath;
    if (idOrPath.startsWith('pc-') || idOrPath.startsWith('special-') || idOrPath.startsWith('favorite-') || idOrPath.startsWith('network-')) {
      const hyphenIdx = idOrPath.indexOf('-');
      rawPath = idOrPath.slice(hyphenIdx + 1);
    }

    const normRaw = normalizePath(rawPath);
    const resolvedPath = ensureOpenedPath(normRaw);
    const finalKey = normalizePath(resolvedPath);

    const { treeChildren, loadingPaths } = get();
    // Allow retry for virtual roots or if the last fetch resulted in empty children
    const isVirtualRoot = finalKey === 'pc' || finalKey === 'network';
    const cached = treeChildren[finalKey];
    const hasCachedChildren = cached && cached.length > 0;
    // Allow refetch if cached data lacks metadata needed for current sort
    const { treeSortBy } = useLayoutStore.getState();
    const needsRefetch = hasCachedChildren && (treeSortBy === 'size' || treeSortBy === 'mtime')
      && cached[0][treeSortBy] === undefined;

    if ((hasCachedChildren && !isVirtualRoot && !needsRefetch) || loadingPaths[finalKey]) return;

    // Set loading state
    set((s) => ({ loadingPaths: { ...s.loadingPaths, [finalKey]: true } }));

    try {
      let children: DirectoryEntry[] = [];
      const lowerResolved = resolvedPath.toLowerCase();

      if (lowerResolved === 'pc') {
        const res = await FileSystemAPI.getDrives();
        if (res.ok) {
          children = res.data.map((d: any) => ({
            name: d.name,
            path: normalizePath(d.path),
            isDirectory: true,
            isArchive: false
          }));
        }
      } else if (lowerResolved === 'network') {
        const res = await FileSystemAPI.getNetworkResources();
        if (res.ok) {
          children = res.data.map((r: any) => ({
            name: r.name,
            path: normalizePath(r.path),
            isDirectory: true,
            isArchive: false
          }));
        }
      } else {
        // Windows Fix: Drives like "C:" need a trailing slash for some readdir implementations
        // although normalizePath removes it, the Backend usually needs it for roots.
        let fetchPath: string = resolvedPath;
        if (fetchPath.match(/^[a-zA-Z]:$/)) {
          fetchPath += '/';
        }

        const result = await FileSystemAPI.listDirectory(fetchPath, { skipStats: true });
        if (!result.ok) {
          throw new Error(result.error);
        }
        const files = Array.isArray(result.data) ? result.data : [];
        children = files
          .filter((e) => e && (e.isDirectory || e.isArchive))
          .map((e) => ({
            name: e.name,
            path: normalizePath(e.path),
            isDirectory: e.isDirectory,
            isArchive: e.isArchive ?? false,
            size: e.size,
            mtime: e.mtime,
          }));
      }
      const sortedChildren = sortTreeChildren(children);

      set((s) => ({
        treeChildren: { ...s.treeChildren, [finalKey]: sortedChildren },
        loadingPaths: { ...s.loadingPaths, [finalKey]: false }
      }));
    } catch (err) {
      console.error(`[TreeStore] Failed to load children for ${finalKey}:`, err);
      set((s) => ({
        treeChildren: { ...s.treeChildren, [finalKey]: [] },
        loadingPaths: { ...s.loadingPaths, [finalKey]: false }
      }));
    }
  },

  initTree: async () => {
    const { treeRoots, setTreeRoots } = get();
    if (treeRoots.length > 0) return;

    const tryInit = async (): Promise<void> => {
      try {
        const res = await FileSystemAPI.getSpecialFolders();
        if (res.ok) {
          const pc = { name: 'PC', path: toAnyPath('pc') };
          const network = { name: 'network', path: toAnyPath('network') };
          const rootsWithPaths = res.data.map((v: any) => ({
            ...v,
            path: normalizePath(v.path)
          }));
          setTreeRoots([...rootsWithPaths, pc, network]);
        } else {
          throw new Error(res.error);
        }
      } catch (err) {
        useAppStore.getState().setError(err instanceof Error ? err.message : String(err));
      }
    };
    await tryInit();
  },

  expandAncestors: (path: AnyPath) => {
    if (!path || path === 'pc') return;
    set((s) => ({ expandedPaths: { ...s.expandedPaths, [path]: true } }));
    const parent = getParentPath(path);
    if (parent) {
      get().expandAncestors(parent);
    }
  },

  initExpandedFolders: async () => {
    const { expandedPaths, ensureTreeChildren } = get();
    const paths = Object.keys(expandedPaths).filter(p => expandedPaths[p as AnyPath]);
    if (paths.some(k => k.startsWith('favorite-'))) {
      set({ favSectionExpanded: true });
    }
    await Promise.all(paths.map(p => ensureTreeChildren(p as AnyPath)));
  },

  revealPath: async (path: string) => {
    if (!path) return;
    const lowerPath = path.toLowerCase();
    if (lowerPath === 'pc' || lowerPath === 'network') return;
    const { treeRoots } = get();
    const favorites = useFavoriteStore.getState().favorites;

    const targetPath = normalizePath(path);
    const targetPathLower = targetPath.toLowerCase();
    const activeTreePrefix = useLayoutStore.getState().activeTreePrefix;

    const roots = [
      ...favorites.map((f: any) => ({ path: f.path, type: 'favorite' as const })),
      ...treeRoots.filter((r: any) => r.path !== 'pc').map((r: any) => ({ path: r.path, type: 'special' as const }))
    ];

    let root: { path: string, type: 'favorite' | 'special' } | null = null;

    // Priority 1: Check if the currently active prefix can handle this path
    if (activeTreePrefix && activeTreePrefix !== 'pc' && activeTreePrefix !== 'network') {
      for (const r of roots) {
        if (r.type === activeTreePrefix) {
          const normR = normalizePath(r.path).toLowerCase();
          if (targetPathLower === normR || targetPathLower.startsWith(normR + '/') || targetPathLower.startsWith(normR + '!')) {
            root = r;
            break;
          }
        }
      }
    }

    // Priority 2: If no active root match, search all favorite/special roots
    if (!root) {
      for (const r of roots) {
        const normR = normalizePath(r.path).toLowerCase();
        if (targetPathLower === normR || targetPathLower.startsWith(normR + '/') || targetPathLower.startsWith(normR + '!')) {
          if (!root || r.path.length > root.path.length) {
            root = r;
          }
        }
      }
      // Auto-switch activeTreePrefix to the matching root type
      if (root) {
        useLayoutStore.getState().setActiveTreePrefix(root.type);
      }
      if (root && root.type === 'favorite') {
        set({ favSectionExpanded: true });
      }
    }

    // Priority 3: If still no root and active prefix is 'pc', force PC branch even if it could be a favorite
    const currentPrefix = useLayoutStore.getState().activeTreePrefix;
    const shouldForcePC = !root || currentPrefix === 'pc';

    const breadcrumbs: string[] = [];
    if (root && !shouldForcePC) {
      const prefix = root.type;
      const rootPath = normalizePath(root.path);
      breadcrumbs.push(`${prefix}-${rootPath}`);

      const sub = targetPath.slice(rootPath.length).replace(/^[/\\]+/, '');
      if (sub) {
        let acc: string = rootPath;
        // Split specifically by '/' for inner structure, but be careful with '!' markers
        const segments = sub.split('/');
        for (const segment of segments) {
          if (!segment) continue;

          const { archivePath, innerPath } = splitArchivePath(toAnyPath(acc + (acc.endsWith('/') || acc.endsWith('!') ? '' : '/') + segment));

          if (innerPath || isArchiveOpened(archivePath)) {
            // We are at or inside an archive
            if (acc.toLowerCase() !== archivePath.toLowerCase()) {
              acc = archivePath;
              breadcrumbs.push(`${prefix}-${normalizePath(acc as AnyPath)}`);
            }
            if (innerPath) {
              // We only add one part at a time because breadcrumbs must represent expansion steps
              // Actually, 'segment' already includes the logic for this loop step.
              // If the segment triggered an archive open, the 'archivePath' is the new acc.
              acc = archivePath + '!' + innerPath;
              breadcrumbs.push(`${prefix}-${normalizePath(acc as AnyPath)}`);
            }
          } else {
            acc += (acc.endsWith('/') ? '' : '/') + segment;
            breadcrumbs.push(`${prefix}-${normalizePath(acc as AnyPath)}`);
          }
        }
      }
    } else {
      useLayoutStore.getState().setActiveTreePrefix('pc');
      breadcrumbs.push('pc-pc');
      let acc: string = '';
      const segments = targetPath.split('/');
      for (const segment of segments) {
        if (!segment) continue;
        const currentPathAcc = toAnyPath(acc + (acc && !acc.endsWith('/') && !acc.endsWith('!') ? '/' : '') + segment);
        const { archivePath, innerPath } = splitArchivePath(currentPathAcc);

        if (innerPath || isArchiveOpened(archivePath)) {
          if (acc.toLowerCase() !== archivePath.toLowerCase()) {
            acc = archivePath;
            breadcrumbs.push(`pc-${normalizePath(acc as AnyPath)}`);
          }
          if (innerPath) {
            acc = archivePath + '!' + innerPath;
            breadcrumbs.push(`pc-${normalizePath(acc as AnyPath)}`);
          }
        } else {
          acc = currentPathAcc;
          breadcrumbs.push(`pc-${normalizePath(acc as AnyPath)}`);
        }
      }
    }

    const uniqueIds = Array.from(new Set(breadcrumbs));
    set((s) => {
      const nextExpanded = { ...s.expandedPaths };

      // Apply breadcrumbs for the current reveal
      uniqueIds.forEach(id => {
        nextExpanded[id as AnyPath] = true;
      });

      return { expandedPaths: nextExpanded };
    });

    // Load children matching the breadcrumbs
    for (const id of uniqueIds) {
      const p = id.includes('-') && (id.startsWith('pc-') || id.startsWith('special-') || id.startsWith('favorite-') || id.startsWith('network-'))
        ? id.slice(id.indexOf('-') + 1)
        : id;
      await get().ensureTreeChildren(normalizePath(p));
    }
  },
}));
