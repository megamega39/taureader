import { create } from 'zustand';
import { PersistenceAPI } from '../services/api';

export type FileListSortBy = 'name' | 'size' | 'type' | 'mtime';
export type FileListSortOrder = 'asc' | 'desc';
export type FileListColumnId = 'name' | 'size' | 'type' | 'mtime';
export type FileListViewMode = 'list' | 'grid';
export type TreeSortBy = 'name' | 'size' | 'type' | 'mtime';
export type TreeSortOrder = 'asc' | 'desc';

const ZOOM_MIN = 0.25;   // 25%
const ZOOM_MAX = 5;     // 500%

interface LayoutState {
  leftPaneWidth: number;
  folderPaneHeight: number;
  isPreviewFullscreen: boolean;
  zoomLevel: number;
  fileListSortBy: FileListSortBy;
  fileListSortOrder: FileListSortOrder;
  fileListColName: number;
  fileListColSize: number;
  fileListColType: number;
  fileListColMtime: number;
  fileListColumnOrder: FileListColumnId[];
  fileListViewMode: FileListViewMode;
  activeTreePrefix: string | null;
  treeSortBy: TreeSortBy;
  treeSortOrder: TreeSortOrder;

  setLeftPaneWidth: (px: number) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  zoomReset: () => void;
  zoomFit: () => void;
  setZoomLevel: (v: number) => void;
  toggleCatalog: () => void;
  togglePreviewFullscreen: () => void;
  setPreviewFullscreen: (v: boolean) => void;
  setFolderPaneHeight: (px: number) => void;
  setFileListSort: (by: FileListSortBy, order?: FileListSortOrder) => void;
  setFileListColName: (px: number) => void;
  setFileListColSize: (px: number) => void;
  setFileListColType: (px: number) => void;
  setFileListColMtime: (px: number) => void;
  setFileListColumnOrder: (order: FileListColumnId[]) => void;
  setFileListViewMode: (mode: FileListViewMode) => void;
  isHydrated: boolean;
  setHydrated: (v: boolean) => void;
  isRestoring: boolean;
  setRestoring: (v: boolean) => void;
  setActiveTreePrefix: (p: string | null) => void;
  setTreeSort: (by: TreeSortBy, order?: TreeSortOrder) => void;

  // Bookshelf panel (Leeyes-style)
  showBookshelfPanel: boolean;
  toggleBookshelfPanel: () => void;

  // History panel
  showHistoryPanel: boolean;
  toggleHistoryPanel: () => void;

  // Image rotation (temporary, 0/90/180/270)
  imageRotation: number;
  rotateCW: () => void;
  rotateCCW: () => void;
  resetRotation: () => void;

  // Hover Preview
  showHoverPreview: boolean;
  toggleHoverPreview: () => void;
  hoveredPath: string | null;
  hoveredPosition: { x: number; y: number } | null;
  setHoveredItem: (path: string | null, pos?: { x: number; y: number } | null) => void;
}

const MIN_LEFT = 40;
const DEFAULT_LEFT = 400; // Wider sidebar by default

const MIN_FOLDER = 40;
const DEFAULT_FOLDER = 400; // Taller tree view by default

const MIN_COL = 30;
const DEFAULT_NAME = 120;
const DEFAULT_SIZE = 70;
const DEFAULT_TYPE = 100;
const DEFAULT_MTIME = 120;

const LAYOUT_KEY = 'layout';

export const useLayoutStore = create<LayoutState & { _lastExpandedWidth?: number }>((set) => ({
  leftPaneWidth: DEFAULT_LEFT,
  _lastExpandedWidth: DEFAULT_LEFT,
  folderPaneHeight: DEFAULT_FOLDER,
  isPreviewFullscreen: false,
  zoomLevel: 1,

  zoomIn: () =>
    set((s) => ({ zoomLevel: Math.min(ZOOM_MAX, (Math.floor(s.zoomLevel * 4) + 1) / 4) })),
  zoomOut: () =>
    set((s) => ({ zoomLevel: Math.max(ZOOM_MIN, (Math.floor(s.zoomLevel * 4) - 1) / 4) })),
  zoomReset: () => set({ zoomLevel: 1 }),
  zoomFit: () => set({ zoomLevel: 1 }),
  setZoomLevel: (v) =>
    set({ zoomLevel: Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, v)) }),
  fileListSortBy: 'name',
  fileListSortOrder: 'asc',
  fileListColName: DEFAULT_NAME,
  fileListColSize: DEFAULT_SIZE,
  fileListColType: DEFAULT_TYPE,
  fileListColMtime: DEFAULT_MTIME,
  fileListColumnOrder: ['name', 'size', 'type', 'mtime'],
  fileListViewMode: 'list',
  activeTreePrefix: null,
  treeSortBy: 'name',
  treeSortOrder: 'asc',

  setLeftPaneWidth: (px) =>
    set(() => ({ leftPaneWidth: Math.max(MIN_LEFT, px), _lastExpandedWidth: Math.max(MIN_LEFT, px) })),

  toggleCatalog: () =>
    set((s) => {
      const isCollapsed = s.leftPaneWidth <= MIN_LEFT + 5;
      return {
        leftPaneWidth: isCollapsed
          ? (s._lastExpandedWidth ?? DEFAULT_LEFT)
          : MIN_LEFT,
        _lastExpandedWidth: isCollapsed ? s._lastExpandedWidth : s.leftPaneWidth,
      };
    }),

  setFolderPaneHeight: (px) =>
    set({ folderPaneHeight: Math.max(MIN_FOLDER, px) }),

  togglePreviewFullscreen: () =>
    set((s) => ({ isPreviewFullscreen: !s.isPreviewFullscreen })),

  setPreviewFullscreen: (v) =>
    set({ isPreviewFullscreen: v }),

  setFileListSort: (by, order) =>
    set((s) => ({
      fileListSortBy: by,
      fileListSortOrder:
        order ?? (s.fileListSortBy === by && s.fileListSortOrder === 'asc' ? 'desc' : 'asc'),
    })),

  setFileListColName: (px) =>
    set({ fileListColName: Math.max(MIN_COL, px) }),
  setFileListColSize: (px) =>
    set({ fileListColSize: Math.max(MIN_COL, px) }),
  setFileListColType: (px) =>
    set({ fileListColType: Math.max(MIN_COL, px) }),
  setFileListColMtime: (px) =>
    set({ fileListColMtime: Math.max(MIN_COL, px) }),

  setFileListColumnOrder: (order) =>
    set({ fileListColumnOrder: order }),

  setFileListViewMode: (mode) => set({ fileListViewMode: mode }),

  isHydrated: false,
  setHydrated: (v) => set({ isHydrated: v }),
  isRestoring: false,
  setRestoring: (v) => set({ isRestoring: v }),

  hoveredPath: null,
  hoveredPosition: null,
  setHoveredItem: (path, pos) => set({ hoveredPath: path, hoveredPosition: pos ?? null }),

  imageRotation: 0,
  rotateCW: () => set((s) => ({ imageRotation: (s.imageRotation + 90) % 360 })),
  rotateCCW: () => set((s) => ({ imageRotation: (s.imageRotation + 270) % 360 })),
  resetRotation: () => set({ imageRotation: 0 }),

  showBookshelfPanel: false,
  toggleBookshelfPanel: () => set((s) => ({ showBookshelfPanel: !s.showBookshelfPanel, showHistoryPanel: false })),

  showHistoryPanel: false,
  toggleHistoryPanel: () => set((s) => ({ showHistoryPanel: !s.showHistoryPanel, showBookshelfPanel: false })),

  showHoverPreview: false, // Disabled by default
  toggleHoverPreview: () => set((s) => ({ showHoverPreview: !s.showHoverPreview })),

  setActiveTreePrefix: (p) => set({ activeTreePrefix: p }),

  setTreeSort: (by, order) => {
    set((s) => ({
      treeSortBy: by,
      treeSortOrder: order ?? (s.treeSortBy === by && s.treeSortOrder === 'asc' ? 'desc' : 'asc'),
    }));
    // Re-sort cached tree children (lazy import to avoid circular dependency)
    import('./treeStore').then(({ useTreeStore }) => useTreeStore.getState().resortAllChildren());
  },
}));

export const loadLayoutFromStorage = async () => {
  try {
    const res = await PersistenceAPI.loadStore();
    if (res.ok) {
      const data = res.data[LAYOUT_KEY] as Partial<LayoutState> | undefined;
      if (data) {
        const { zoomLevel: _zoomIgnore, ...rest } = data;
        useLayoutStore.setState((state) => ({
          ...state,
          ...rest,
          isHydrated: true,
        }));
      } else {
        useLayoutStore.getState().setHydrated(true);
      }
    } else {
      useLayoutStore.getState().setHydrated(true);
    }
  } catch (err) {
    useLayoutStore.getState().setHydrated(true);
  }
}

export async function saveLayoutToStorage(): Promise<void> {
  const state = useLayoutStore.getState();
  if (state.isRestoring || !state.isHydrated) {
    return;
  }
  const {
    leftPaneWidth,
    folderPaneHeight,
    isPreviewFullscreen,
    fileListSortBy,
    fileListSortOrder,
    fileListColumnOrder,
    fileListColName,
    fileListColSize,
    fileListColType,
    fileListColMtime,
    fileListViewMode,
    showHoverPreview,
    showBookshelfPanel,
    showHistoryPanel,
    activeTreePrefix,
    treeSortBy,
    treeSortOrder,
  } = state;

  const layoutState = {
    leftPaneWidth,
    folderPaneHeight,
    isPreviewFullscreen,
    fileListSortBy,
    fileListSortOrder,
    fileListColumnOrder,
    fileListColName,
    fileListColSize,
    fileListColType,
    fileListColMtime,
    fileListViewMode,
    showHoverPreview,
    showBookshelfPanel,
    showHistoryPanel,
    activeTreePrefix,
    treeSortBy,
    treeSortOrder,
  };

  await PersistenceAPI.saveStore({
    [LAYOUT_KEY]: layoutState,
  });
}
