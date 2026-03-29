import { callTauri } from './base.api';

export interface DbHistoryEntry {
  id: number;
  path: string;
  name: string;
  entry_type: string;
  last_accessed: number;
}

export const HistoryAPI = {
  addEntry: (path: string, name: string, entryType: string) =>
    callTauri<void>('add_history_entry', { path, name, entryType }),

  getEntries: (offset: number, limit: number) =>
    callTauri<DbHistoryEntry[]>('get_history_entries', { offset, limit }),

  getCount: () =>
    callTauri<number>('get_history_count'),

  clear: () =>
    callTauri<void>('clear_history'),

  deleteEntry: (id: number) =>
    callTauri<void>('delete_history_entry', { id }),
};
