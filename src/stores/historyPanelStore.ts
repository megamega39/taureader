import { create } from 'zustand';
import { HistoryAPI, type DbHistoryEntry } from '../services/history.api';

const PAGE_SIZE = 100;

interface HistoryPanelState {
  entries: DbHistoryEntry[];
  totalCount: number;
  isLoading: boolean;
  hasMore: boolean;

  loadInitial: () => Promise<void>;
  loadMore: () => Promise<void>;
  clearAll: () => Promise<void>;
  removeEntry: (id: number) => Promise<void>;
}

export const useHistoryPanelStore = create<HistoryPanelState>((set, get) => ({
  entries: [],
  totalCount: 0,
  isLoading: false,
  hasMore: true,

  loadInitial: async () => {
    set({ isLoading: true });
    const [entriesRes, countRes] = await Promise.all([
      HistoryAPI.getEntries(0, PAGE_SIZE),
      HistoryAPI.getCount(),
    ]);
    if (entriesRes.ok && countRes.ok) {
      set({
        entries: entriesRes.data,
        totalCount: countRes.data,
        hasMore: entriesRes.data.length >= PAGE_SIZE,
        isLoading: false,
      });
    } else {
      set({ isLoading: false });
    }
  },

  loadMore: async () => {
    const { entries, hasMore, isLoading } = get();
    if (!hasMore || isLoading) return;
    set({ isLoading: true });
    const res = await HistoryAPI.getEntries(entries.length, PAGE_SIZE);
    if (res.ok) {
      set({
        entries: [...entries, ...res.data],
        hasMore: res.data.length >= PAGE_SIZE,
        isLoading: false,
      });
    } else {
      set({ isLoading: false });
    }
  },

  clearAll: async () => {
    const res = await HistoryAPI.clear();
    if (res.ok) {
      set({ entries: [], totalCount: 0, hasMore: false });
    }
  },

  removeEntry: async (id: number) => {
    const res = await HistoryAPI.deleteEntry(id);
    if (res.ok) {
      set((s) => ({
        entries: s.entries.filter((e) => e.id !== id),
        totalCount: s.totalCount - 1,
      }));
    }
  },
}));
