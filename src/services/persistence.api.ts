import { Result } from '../types/result';

function safeParse(json: string | null): Record<string, unknown> {
  if (!json) return {};
  try { return JSON.parse(json); } catch { return {}; }
}

export const PersistenceAPI = {
  loadStore: async (): Promise<Result<Record<string, unknown>>> => {
    return { ok: true, data: safeParse(localStorage.getItem('taureader-store')) };
  },
  saveStore: async (data: Record<string, unknown>): Promise<Result<void>> => {
    const store = safeParse(localStorage.getItem('taureader-store'));
    localStorage.setItem('taureader-store', JSON.stringify({ ...store, ...data }));
    return { ok: true, data: undefined };
  },
};
