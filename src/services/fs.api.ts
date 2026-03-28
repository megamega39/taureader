import { Result } from '../types/result';
import { isArchivePath } from '../stores/viewerStore.utils';
import { callTauri, constructMediaUrl } from './base.api.ts';

export const FileSystemAPI = {
  getDrives: () => callTauri<any[]>('get_drives'),
  getNetworkResources: () => callTauri<{ path: string; name: string; is_dir: boolean }[]>('get_network_resources'),
  getSpecialFolders: () => callTauri<{ name: string; path: string }[]>('get_special_folders'),
  listDirectory: async (path: string, _options?: any): Promise<Result<any[]>> => {
    const res = await callTauri<any[]>('list_entries', { path });
    if (!res.ok) return res;
    return {
      ok: true,
      data: res.data.map(f => ({
        path: f.path,
        name: f.name,
        isDirectory: f.is_dir,
        size: f.size,
        mtime: f.mtime,
        isArchive: isArchivePath(f.path),
      }))
    };
  },
  /** 複数パスをまとめて取得。IPC 回数を減らす。 */
  listDirectoryBatch: async (paths: string[]): Promise<Result<any[][]>> => {
    if (paths.length === 0) return { ok: true, data: [] };
    const res = await callTauri<any[][]>('list_entries_batch', { paths });
    if (!res.ok) return res;
    return {
      ok: true,
      data: res.data.map(entries =>
        entries.map((f: { path: string; name: string; is_dir: boolean; size: number; mtime: number }) => ({
          path: f.path,
          name: f.name,
          isDirectory: f.is_dir,
          size: f.size,
          mtime: f.mtime,
          isArchive: isArchivePath(f.path),
        }))
      ),
    };
  },
  getFileIcon: (absPath: string, isDirectory = false) => callTauri<string>('get_file_icon', { path: absPath, isDirectory }),
  createFolder: (parentPath: string, name: string) => callTauri<void>('create_dir', { path: `${parentPath}/${name}` }),
  renameFolder: (path: string, newName: string) => callTauri<void>('rename_file', { path, newName }),
  renameFile: (path: string, newName: string) => callTauri<void>('rename_file', { path, newName }),
  deleteFolder: (path: string) => callTauri<void>('delete_file', { path }),
  deleteFile: (path: string) => callTauri<void>('delete_file', { path }),
  showProperties: (path: string) => callTauri<void>('show_properties', { path }),
  getThumbnail: async (path: string, _w?: number, _h?: number): Promise<Result<string | null>> => ({ ok: true, data: constructMediaUrl(path, true) }),
  watchDirectory: (_path: string) => { },
  onFileSystemChanged: (_cb: (e: any) => void) => () => { },
};
