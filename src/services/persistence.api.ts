import { Result } from '../types/result';

export const PersistenceAPI = {
  loadStore: async (): Promise<Result<Record<string, unknown>>> => {
    const data = localStorage.getItem('taureader-store');
    return { ok: true, data: data ? JSON.parse(data) : {} };
  },
  saveStore: async (data: Record<string, unknown>): Promise<Result<void>> => {
    const existing = localStorage.getItem('taureader-store');
    const store = existing ? JSON.parse(existing) : {};
    localStorage.setItem('taureader-store', JSON.stringify({ ...store, ...data }));
    return { ok: true, data: undefined };
  },
};
