import { invoke } from '@tauri-apps/api/core';
import { Result } from '../types/result';

export async function callTauri<T>(cmd: string, args?: any): Promise<Result<T>> {
  try {
    const data = await invoke<T>(cmd, args);
    return { ok: true, data };
  } catch (e) {
    console.error(`[API] ${cmd} error:`, e);
    return { ok: false, error: String(e) };
  }
}

export const PROTOCOL_ORIGIN = 'http://tra.localhost';

export function constructMediaUrl(vpath: string, isThumb = false): string {
  const normalized = vpath.replace(/\\/g, '/');
  // Encode each segment to handle special characters (!, #, etc.) while preserving the path structure.
  const encoded = normalized.split('/').map(segment => encodeURIComponent(segment).replace(/!/g, '%21')).join('/');

  const baseUrl = `${PROTOCOL_ORIGIN}/${encoded}`;
  return isThumb ? `${baseUrl}?type=thumb` : baseUrl;
}
