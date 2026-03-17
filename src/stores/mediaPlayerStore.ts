import { create } from 'zustand';
import { PersistenceAPI } from '../services/api';

const MEDIA_PLAYER_KEY = 'mediaPlayer';

export interface MediaPlayerSettings {
  loopEnabled: boolean;
  playbackRate: number;
  preservesPitch: boolean;
}

interface MediaPlayerState extends MediaPlayerSettings {
  setLoopEnabled: (v: boolean) => void;
  setPlaybackRate: (v: number) => void;
  setPreservesPitch: (v: boolean) => void;
  toggleLoop: () => void;
  changePlaybackRate: (delta: number) => void;
  resetPlaybackRate: () => void;
  loadFromStorage: () => Promise<void>;
  saveToStorage: () => void;
  isHydrated: boolean;
  setHydrated: (v: boolean) => void;
  isRestoring: boolean;
  setRestoring: (v: boolean) => void;
}

const clampRate = (v: number) => Math.max(0.25, Math.min(4, v));

export const useMediaPlayerStore = create<MediaPlayerState>((set, get) => ({
  loopEnabled: false,
  playbackRate: 1,
  preservesPitch: true,
  isHydrated: false,
  isRestoring: false,

  setHydrated: (v) => set({ isHydrated: v }),
  setRestoring: (v) => set({ isRestoring: v }),

  setLoopEnabled: (v) => {
    set({ loopEnabled: v });
    get().saveToStorage();
  },

  setPlaybackRate: (v) => {
    set({ playbackRate: clampRate(v) });
    get().saveToStorage();
  },

  setPreservesPitch: (v) => {
    set({ preservesPitch: v });
    get().saveToStorage();
  },

  toggleLoop: () => {
    set((s) => ({ loopEnabled: !s.loopEnabled }));
    get().saveToStorage();
  },

  changePlaybackRate: (delta) => {
    set((s) => ({ playbackRate: clampRate(s.playbackRate + delta) }));
    get().saveToStorage();
  },

  resetPlaybackRate: () => {
    set({ playbackRate: 1 });
    get().saveToStorage();
  },

  loadFromStorage: async () => {
    try {
      const res = await PersistenceAPI.loadStore();
      if (res.ok) {
        const raw = res.data;
        const state = raw[MEDIA_PLAYER_KEY] as Partial<MediaPlayerSettings> | undefined;
        if (state) {
          set((s) => ({
            loopEnabled: typeof state.loopEnabled === 'boolean' ? state.loopEnabled : s.loopEnabled,
            playbackRate: typeof state.playbackRate === 'number' ? clampRate(state.playbackRate) : s.playbackRate,
            preservesPitch: typeof state.preservesPitch === 'boolean' ? state.preservesPitch : s.preservesPitch,
            isHydrated: true,
          }));
        } else {
          set({ isHydrated: true });
        }
      } else {
        set({ isHydrated: true });
      }
    } catch (err) {
      console.error('[Persistence:MediaPlayer] Failed to load state:', err);
      set({ isHydrated: true });
    }
  },

  saveToStorage: () => {
    const state = get();
    if (state.isRestoring || !state.isHydrated) {
      return;
    }

    const { loopEnabled, playbackRate, preservesPitch } = state;
    const stateToSave = { loopEnabled, playbackRate, preservesPitch };
    PersistenceAPI.saveStore({
      [MEDIA_PLAYER_KEY]: stateToSave,
    });
  },
}));
