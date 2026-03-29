import { create } from 'zustand';
import { FileSystemAPI, HistoryAPI } from '../services/api';
import { DirectoryEntry, HistoryEntry } from '../types';
import { normalizePath, getParentPath, isArchiveOpened, ensureOpenedPath, splitArchivePath } from './viewerStore.utils';

const MAX_HISTORY = 30;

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

export interface NavigationState {
  currentPath: AnyPath | null;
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
  currentPath: null,
  entries: [],
  history: [],
  historyIndex: -1,
  isLoading: false,
  error: null,
  currentLoadId: 0,

  nextFolder: () => {
    const { currentPath, loadDirectory } = get();
    const tree = useTreeStore.getState();
    if (!currentPath || !tree) return;
    const parent = getParentPath(currentPath);
    if (!parent) return;
    const siblings = tree.treeChildren[parent] || [];
    // Strip trailing "!" for archive paths to match tree entries
    const normCurrent = normalizePath(currentPath).replace(/!$/, '');
    const idx = siblings.findIndex((e: any) => normalizePath(e.path) === normCurrent);
    if (idx >= 0 && idx < siblings.length - 1) {
      const next = siblings[idx + 1];
      loadDirectory(next.isArchive ? `${next.path}!` : next.path);
    }
  },

  prevFolder: () => {
    const { currentPath, loadDirectory } = get();
    const tree = useTreeStore.getState();
    if (!currentPath || !tree) return;
    const parent = getParentPath(currentPath);
    if (!parent) return;
    const siblings = tree.treeChildren[parent] || [];
    const normCurrent = normalizePath(currentPath).replace(/!$/, '');
    const idx = siblings.findIndex((e: any) => normalizePath(e.path) === normCurrent);
    if (idx > 0) {
      const prev = siblings[idx - 1];
      loadDirectory(prev.isArchive ? `${prev.path}!` : prev.path);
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

    if (pushHistory && resolvedPath !== get().currentPath) {
      const { history, historyIndex } = get();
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
      // SQLite永続履歴に記録 (fire-and-forget)
      HistoryAPI.addEntry(resolvedPath as string, name, type);
      if (newHistory.length > MAX_HISTORY) {
        newHistory.splice(0, newHistory.length - MAX_HISTORY);
      }
      set({ history: newHistory, historyIndex: newHistory.length - 1 });
    }
    set({ currentPath: resolvedPath, entries: [] });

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
      set({ entries, isLoading: false, error: null });
      if (!skipReveal) await useTreeStore.getState().revealPath(resolvedPath);
    } catch (err) {
      if (get().currentLoadId !== loadId) return;
      set({ entries: [], isLoading: false, error: err instanceof Error ? err.message : String(err) });
    }
  },
}));
