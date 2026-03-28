import { Result } from '../types/result';
import { callTauri, constructMediaUrl } from './base.api.ts';

/** Get viewport-based max size for image resize optimization */
function getDisplayMaxSize(): { w: number; h: number } {
  // Use device pixel ratio to ensure crisp display on HiDPI screens
  const dpr = Math.min(window.devicePixelRatio || 1, 2); // Cap at 2x to avoid huge images
  return {
    w: Math.round(window.innerWidth * dpr),
    h: Math.round(window.innerHeight * dpr),
  };
}

export const MediaAPI = {
  getMediaData: (path: string) => callTauri<number[]>('get_media_data', { path }).then(res => {
    if (!res.ok) return res;
    return { ok: true, data: new Uint8Array(res.data).buffer };
  }),
  getMediaUrl: async (vpath: string, _prefer?: boolean): Promise<Result<string>> => ({ ok: true, data: constructMediaUrl(vpath, false, getDisplayMaxSize()) }),
  getMediaUrls: async (vpaths: string[], _prefer?: boolean): Promise<Result<string[]>> => ({ ok: true, data: vpaths.map(v => constructMediaUrl(v, false, getDisplayMaxSize())) }),
  /** Get full-resolution URL (for zoom > 100%) */
  getFullResUrl: (vpath: string): string => constructMediaUrl(vpath),
  releaseMediaUrl: (_url: string) => { },
};
