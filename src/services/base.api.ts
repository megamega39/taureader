import { invoke } from '@tauri-apps/api/core';
import { Result } from '../types/result';

function toErrorMessage(e: unknown): string {
  if (typeof e === 'string') return e;
  if (e && typeof e === 'object') {
    // Rust AppError: { type: "NotFound", message: "..." }
    const obj = e as Record<string, unknown>;
    if (typeof obj.message === 'string') return obj.message;
  }
  const s = String(e);
  return s === '[object Object]' ? '読み込めません' : s;
}

export async function callTauri<T>(cmd: string, args?: any): Promise<Result<T>> {
  try {
    const data = await invoke<T>(cmd, args);
    return { ok: true, data };
  } catch (e) {
    console.error(`[API] ${cmd} error:`, e);
    return { ok: false, error: toErrorMessage(e) };
  }
}

export const PROTOCOL_ORIGIN = 'http://tra.localhost';

export function constructMediaUrl(vpath: string, isThumb = false): string {
  const normalized = vpath.replace(/\\/g, '/');
  const encoded = normalized.split('/').map(segment => encodeURIComponent(segment).replace(/!/g, '%21')).join('/');

  const baseUrl = `${PROTOCOL_ORIGIN}/${encoded}`;
  if (isThumb) return `${baseUrl}?type=thumb`;
  return baseUrl;
}
