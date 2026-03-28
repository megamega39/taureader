import { create } from 'zustand';
import { DirectoryEntry, MediaType } from '../types';
import { normalizePath, getSortedEntries, VIDEO_EXT, AUDIO_EXT } from './viewerStore.utils';
import { AnyPath } from '../types/paths';
import { useAppStore } from './appStore';
import { useNavigationStore } from './navigationStore';
import { useSettingsStore } from './settingsStore';
import { useLayoutStore } from './layoutStore';
import { getVisibleEntries as calcVisibleEntries } from './layoutCalculator';
import { MediaLoader } from './mediaLoader';
import { MediaAPI } from '../services/api';
import { useMediaCacheStore } from './mediaCacheStore';
import { PrefetchService } from '../services/PrefetchService';

export interface MediaState {
  imageEntries: DirectoryEntry[];
  selectedPath: AnyPath | null;
  selectedPaths: AnyPath[];
  selectedPathsSet: Set<string>; // For O(1) lookups in render loop
  mediaBlobUrl: string | null;
  mediaBlobUrls: string[];
  mediaType: MediaType | null;
  lastLoadId: number;

  setImageEntries: (entries: DirectoryEntry[]) => void;
  setSelectedPath: (path: AnyPath | string | null) => void;
  setSelectedPaths: (paths: (AnyPath | string)[]) => void;
  setMediaBlobUrl: (url: string | null) => void;
  setMediaBlobUrls: (urls: string[]) => void;
  setMediaType: (t: MediaType | null) => void;
  loadMedia: (path: AnyPath | string) => Promise<void>;
  move: (delta: number) => void;
  goPrev: () => void;
  goNext: () => void;
  goPrevPage: () => void;
  goNextPage: () => void;
  goToFirst: () => void;
  goToLast: () => void;
  selectedEntry: () => DirectoryEntry | null;
  prevEntry: () => DirectoryEntry | null;
  nextEntry: () => DirectoryEntry | null;
  getSelectedPosition: () => { pos: number; total: number };
  getPagesPerView: () => number;
  getVisibleEntries: () => DirectoryEntry[];
}

export const useMediaStore = create<MediaState>((set, get) => ({
  imageEntries: [],
  selectedPath: null,
  selectedPaths: [],
  selectedPathsSet: new Set<string>(),
  mediaBlobUrl: null,
  mediaBlobUrls: [],
  mediaType: null,
  lastLoadId: 0,

  setImageEntries: (entries: DirectoryEntry[]) => {
    const sorted = getSortedEntries(entries);
    const firstPath = sorted.length > 0 ? sorted[0].path : null;
    const visible = calcVisibleEntries(
      sorted,
      firstPath,
      useMediaCacheStore.getState().imageDimensions,
      useSettingsStore.getState()
    );
    const vPaths = visible.map(e => e.path) as AnyPath[];

    set({
      imageEntries: sorted,
      selectedPath: firstPath,
      selectedPaths: vPaths,
      selectedPathsSet: new Set(vPaths.map(p => normalizePath(p))),
    });

    // Prune cache based on new folder entries
    const paths = new Set(sorted.map(e => e.path));
    useMediaCacheStore.getState().pruneCache(paths);
  },

  setSelectedPath: (pathInput: string | null) => {
    const path = pathInput ? normalizePath(pathInput) : null;
    const visible = calcVisibleEntries(
      get().imageEntries,
      path,
      useMediaCacheStore.getState().imageDimensions,
      useSettingsStore.getState()
    );
    const vPaths = visible.map(e => e.path) as AnyPath[];

    set({
      selectedPath: path as AnyPath,
      selectedPaths: vPaths,
      selectedPathsSet: new Set(vPaths.map(p => normalizePath(p)))
    });
  },

  setSelectedPaths: (pathsInput: string[]) => {
    const normPaths = pathsInput.map(p => normalizePath(p));
    set({
      selectedPaths: normPaths as AnyPath[],
      selectedPathsSet: new Set(normPaths)
    });
  },
  setMediaBlobUrl: (url: string | null) => set({ mediaBlobUrl: url }),
  setMediaBlobUrls: (urls: string[]) => set({ mediaBlobUrls: urls }),
  setMediaType: (t: 'image' | 'video' | 'audio' | null) => set({ mediaType: t }),

  loadMedia: async (pathInput: AnyPath | string) => {
    if (!pathInput) return;
    const path = normalizePath(pathInput);
    const navStore = useNavigationStore.getState();
    const appStore = useAppStore.getState();
    const cacheStore = useMediaCacheStore.getState();

    const currentId = get().lastLoadId + 1;
    set({ lastLoadId: currentId });
    const isCurrent = () => get().lastLoadId === currentId;

    const ext = path.slice(path.lastIndexOf('.')).toLowerCase();
    const isVideo = VIDEO_EXT.includes(ext);
    const isAudio = AUDIO_EXT.includes(ext);
    const isImage = !isVideo && !isAudio;
    const nextMediaType: MediaType = isVideo ? 'video' : (isAudio ? 'audio' : 'image');

    const prevMediaType = get().mediaType;
    const oldUrl = get().mediaBlobUrl;
    const oldUrls = get().mediaBlobUrls;

    appStore.setError(null);

    if (nextMediaType !== prevMediaType || isVideo || isAudio) {
      set({
        mediaType: nextMediaType,
        mediaBlobUrl: null,
        mediaBlobUrls: [],
        selectedPaths: isImage ? get().selectedPaths : [path as AnyPath],
        selectedPathsSet: isImage ? get().selectedPathsSet : new Set([path])
      });
    }

    appStore.setLoading((isVideo || isAudio) && useSettingsStore.getState().autoPlay);

    try {
      if (isVideo || isAudio) {
        await loadVideoOrAudio(path, nextMediaType, oldUrl, oldUrls, isCurrent, appStore);
      } else {
        await loadImages(path, cacheStore, isCurrent, appStore);
      }

      // Preloading
      const allEntries = isImage ? get().imageEntries : navStore.entries;
      const pagesPerView = isImage ? get().getPagesPerView() : 1;
      PrefetchService.startPrefetch(path as string, allEntries as any[], pagesPerView, () => !isCurrent());
    } catch (err) {
      if (isCurrent()) {
        appStore.setLoading(false);
        appStore.setError(err instanceof Error ? err.message : String(err));
        set({ mediaType: null, mediaBlobUrl: null, mediaBlobUrls: [] });
      }
    }
  },

  move: (delta: number) => {
    const { imageEntries: sorted, selectedPath } = get();
    const { wrapNavigation } = useSettingsStore.getState();
    const len = sorted.length;
    if (len === 0) return;
    const idx = sorted.findIndex((e: DirectoryEntry) => normalizePath(e.path) === normalizePath(selectedPath ?? ''));
    const cur = idx < 0 ? 0 : idx;

    if (!wrapNavigation) {
      if (delta > 0 && cur === len - 1) {
        useNavigationStore.getState().nextFolder();
        return;
      }
      if (delta < 0 && cur === 0) {
        useNavigationStore.getState().prevFolder();
        return;
      }
    }

    let newIdx: number;
    if (wrapNavigation) newIdx = ((cur + delta) % len + len) % len;
    else newIdx = Math.max(0, Math.min(len - 1, cur + delta));

    if (newIdx < 0 || newIdx >= len) return;
    const entry = sorted[newIdx];
    if (normalizePath(entry.path) === normalizePath(selectedPath ?? '')) return;
    get().setSelectedPath(entry.path);
    get().loadMedia(entry.path);
  },

  goPrev: () => get().move(-1),
  goNext: () => get().move(1),
  goPrevPage: () => get().move(-get().getPagesPerView()),
  goNextPage: () => get().move(get().getPagesPerView()),
  goToFirst: () => {
    const { imageEntries: sorted } = get();
    if (sorted.length > 0) { get().setSelectedPath(sorted[0].path); get().loadMedia(sorted[0].path); }
  },
  goToLast: () => {
    const { imageEntries: sorted } = get();
    if (sorted.length > 0) { get().setSelectedPath(sorted[sorted.length - 1].path); get().loadMedia(sorted[sorted.length - 1].path); }
  },

  selectedEntry: () => get().imageEntries.find((e: DirectoryEntry) => normalizePath(e.path) === normalizePath(get().selectedPath ?? '')) ?? null,

  prevEntry: () => {
    const { imageEntries: sorted } = get();
    const { wrapNavigation } = useSettingsStore.getState();
    if (sorted.length === 0) return null;
    const idx = sorted.findIndex((e: DirectoryEntry) => normalizePath(e.path) === normalizePath(get().selectedPath ?? ''));
    const cur = idx < 0 ? 0 : idx;
    const len = sorted.length;
    let newIdx = wrapNavigation ? (cur - 1 + len) % len : Math.max(0, cur - 1);
    return newIdx === cur ? null : sorted[newIdx];
  },

  nextEntry: () => {
    const { imageEntries: sorted } = get();
    const { wrapNavigation } = useSettingsStore.getState();
    if (sorted.length === 0) return null;
    const idx = sorted.findIndex((e: DirectoryEntry) => normalizePath(e.path) === normalizePath(get().selectedPath ?? ''));
    const cur = idx < 0 ? 0 : idx;
    const len = sorted.length;
    const step = get().getVisibleEntries().length;
    let newIdx = wrapNavigation ? (cur + step) % len : Math.min(len - 1, cur + step);
    return newIdx === cur ? null : sorted[newIdx];
  },

  getSelectedPosition: () => {
    const { imageEntries: sorted } = get();
    const idx = sorted.findIndex((e: DirectoryEntry) => normalizePath(e.path) === normalizePath(get().selectedPath ?? ''));
    return { pos: idx >= 0 ? idx + 1 : 0, total: sorted.length };
  },

  getPagesPerView: () => get().getVisibleEntries().length || 1,

  getVisibleEntries: () => {
    return calcVisibleEntries(
      get().imageEntries,
      get().selectedPath,
      useMediaCacheStore.getState().imageDimensions,
      useSettingsStore.getState()
    );
  },
}));

// Synchronize with sort order changes: re-sort imageEntries so move() follows file list order
useLayoutStore.subscribe((state, prevState) => {
  if (state.fileListSortBy !== prevState.fileListSortBy || state.fileListSortOrder !== prevState.fileListSortOrder) {
    const store = useMediaStore.getState();
    if (store.imageEntries.length > 0) {
      const resorted = getSortedEntries(store.imageEntries);
      useMediaStore.setState({ imageEntries: resorted });
    }
  }
});

// Synchronize with settings changes synchronously to prevent flicker during View Mode switching
useSettingsStore.subscribe((state, prevState) => {
  const needsSync =
    state.viewMode !== prevState.viewMode ||
    state.binding !== prevState.binding ||
    state.autoSpreadCover !== prevState.autoSpreadCover;

  if (needsSync) {
    const store = useMediaStore.getState();
    if (store.mediaType === 'image' && store.selectedPath) {
      const visible = store.getVisibleEntries();
      const nextPaths = visible.map(e => e.path) as AnyPath[];
      useMediaStore.setState({
        selectedPaths: nextPaths,
        selectedPathsSet: new Set(nextPaths.map(p => normalizePath(p))),
      });
    }
  }
});

// --- Helper functions for loadMedia ---

async function loadVideoOrAudio(
  path: string,
  mediaType: MediaType,
  oldUrl: string | null,
  oldUrls: string[],
  isCurrent: () => boolean,
  appStore: ReturnType<typeof useAppStore.getState>,
) {
  const res = await MediaAPI.getMediaUrl(path, true);

  if (!isCurrent()) {
    if (res.ok && res.data?.startsWith('media://')) MediaAPI.releaseMediaUrl(res.data);
    return;
  }
  if (!res.ok) {
    appStore.setLoading(false);
    appStore.setError(res.error);
    return;
  }

  if (oldUrl?.startsWith('media://')) MediaAPI.releaseMediaUrl(oldUrl);
  oldUrls.filter(u => u.startsWith('media://')).forEach(u => MediaAPI.releaseMediaUrl(u));

  useMediaStore.setState({ mediaBlobUrl: res.data, mediaBlobUrls: [], mediaType });
  appStore.setLoading(false);
}

async function loadImages(
  path: string,
  cacheStore: ReturnType<typeof useMediaCacheStore.getState>,
  isCurrent: () => boolean,
  appStore: ReturnType<typeof useAppStore.getState>,
) {
  const store = useMediaStore.getState();
  // Use already-calculated selectedPaths from setSelectedPath() to avoid redundant calcVisibleEntries()
  const visiblePaths = store.selectedPaths as string[];

  // Instant update from cache if available
  const cachedUrls = visiblePaths.map(p => cacheStore.getMediaUrl(p)).filter(Boolean) as string[];
  if (cachedUrls.length > 0 && cachedUrls.length === visiblePaths.length && isCurrent()) {
    const currentPaths = store.selectedPaths;
    const needsSync = currentPaths.length <= 1 || !currentPaths.includes(path as AnyPath);
    const nextPaths = (needsSync ? visiblePaths : currentPaths) as AnyPath[];
    useMediaStore.setState({
      mediaBlobUrl: cachedUrls[0],
      mediaBlobUrls: cachedUrls,
      mediaType: 'image',
      selectedPaths: nextPaths,
      selectedPathsSet: new Set(nextPaths.map(p => normalizePath(p))),
    });
  }

  const res = await MediaAPI.getMediaUrls(visiblePaths as string[], true);
  if (!isCurrent()) return;

  if (!res.ok) {
    appStore.setError(res.error);
    return;
  }
  const urls = res.data;

  urls.forEach((url, i) => { if (url) cacheStore.setMediaUrl(visiblePaths[i], url); });

  if (urls.length > 0) {
    await Promise.all(urls.map(url => MediaLoader.decodeImage(url)));
  }
  if (!isCurrent()) return;

  const currentPaths = useMediaStore.getState().selectedPaths;
  const needsSync = visiblePaths.length !== currentPaths.length
    || visiblePaths.some((p, i) => p !== currentPaths[i])
    || !currentPaths.includes(path as AnyPath);
  const nextPaths = (needsSync ? visiblePaths : currentPaths) as AnyPath[];

  useMediaStore.setState({
    mediaBlobUrl: urls[0] ?? null,
    mediaBlobUrls: urls,
    mediaType: 'image',
    selectedPaths: nextPaths,
    selectedPathsSet: new Set(nextPaths.map(p => normalizePath(p))),
  });

  urls.forEach((url: string, i: number) => cacheStore.ensureImageDimension(visiblePaths[i], url));
}
