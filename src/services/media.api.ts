import { Result } from '../types/result';
import { callTauri, constructMediaUrl } from './base.api.ts';

export const MediaAPI = {
  getMediaData: (path: string) => callTauri<number[]>('get_media_data', { path }).then(res => {
    if (!res.ok) return res;
    return { ok: true, data: new Uint8Array(res.data).buffer };
  }),
  getMediaUrl: async (vpath: string, _prefer?: boolean): Promise<Result<string>> => ({ ok: true, data: constructMediaUrl(vpath) }),
  getMediaUrls: async (vpaths: string[], _prefer?: boolean): Promise<Result<string[]>> => ({ ok: true, data: vpaths.map(v => constructMediaUrl(v)) }),
  releaseMediaUrl: (_url: string) => { },
};
