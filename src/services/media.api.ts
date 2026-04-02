import { Result } from '../types/result';
import { callTauri, constructMediaUrl } from './base.api.ts';
import { invoke } from '@tauri-apps/api/core';

export const MediaAPI = {
  getMediaData: (path: string) => callTauri<number[]>('get_media_data', { path }).then(res => {
    if (!res.ok) return res;
    return { ok: true, data: new Uint8Array(res.data).buffer };
  }),
  getMediaUrl: async (vpath: string, _prefer?: boolean): Promise<Result<string>> => ({ ok: true, data: constructMediaUrl(vpath) }),
  getMediaUrls: async (vpaths: string[], _prefer?: boolean): Promise<Result<string[]>> => ({ ok: true, data: vpaths.map(v => constructMediaUrl(v)) }),
  /** Get full-resolution URL (for zoom > 100%) */
  getFullResUrl: (vpath: string): string => constructMediaUrl(vpath),
  releaseMediaUrl: (_url: string) => { },
  copyImageToClipboard: (path: string) => callTauri<void>('copy_image_to_clipboard', { path }),
  /** Pre-extract archive entries into data_cache for faster page switching */
  prefetchArchiveEntries: (paths: string[]) => {
    const archivePaths = paths.filter(p => p.includes('!'));
    if (archivePaths.length > 0) {
      invoke('prefetch_archive_entries', { paths: archivePaths }).catch(() => {});
    }
  },
};
