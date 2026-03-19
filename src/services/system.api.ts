import { open as openDialog, ask as askDialog } from '@tauri-apps/plugin-dialog';
import { openPath, revealItemInDir } from '@tauri-apps/plugin-opener';
import { callTauri } from './base.api.ts';
import { isArchiveOpened, resolveArchivePath } from '../stores/viewerStore.utils';

function getParentDir(path: string): string | null {
  const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '');
  const idx = normalized.lastIndexOf('/');
  if (idx <= 0) return null;
  const parent = normalized.slice(0, idx);
  return parent || null;
}

/** 確認ダイアログ（Tauri ネイティブ。WebView では window.confirm が動かないため使用） */
export async function confirmDialog(message: string, options?: { okLabel?: string; cancelLabel?: string; title?: string }): Promise<boolean> {
  try {
    return await askDialog(message, {
      title: options?.title ?? '',
      kind: 'warning',
      okLabel: options?.okLabel ?? 'OK',
      cancelLabel: options?.cancelLabel ?? 'キャンセル',
    });
  } catch {
    return window.confirm(message);
  }
}

export const SystemAPI = {
  async openInExplorer(path: string, isDirectory = false): Promise<void> {
    try {
      if (isArchiveOpened(path)) {
        const archivePath = resolveArchivePath(path);
        if (archivePath) await revealItemInDir(archivePath);
        return;
      }
      if (isDirectory) {
        await openPath(path);
      } else {
        const parent = getParentDir(path);
        if (parent) await openPath(parent);
      }
    } catch (e) {
      console.error('[SystemAPI] openInExplorer:', e);
    }
  },
  copyPath: (path: string) => navigator.clipboard.writeText(path),
  copyParentPath: (path: string) => {
    const parts = path.split(/[/\\]/);
    parts.pop();
    navigator.clipboard.writeText(parts.join('/'));
  },
  async showInExplorer(path: string): Promise<void> {
    try {
      const realPath = isArchiveOpened(path) ? resolveArchivePath(path) ?? path : path;
      await revealItemInDir(realPath);
    } catch (e) {
      console.error('[SystemAPI] showInExplorer:', e);
    }
  },
  async openWithDefaultApp(path: string): Promise<void> {
    try {
      const realPath = isArchiveOpened(path) ? resolveArchivePath(path) ?? path : path;
      await openPath(realPath);
    } catch (e) {
      console.error('[SystemAPI] openWithDefaultApp:', e);
    }
  },
  openWithApp: (path: string, appPath: string) => callTauri<void>('open_with_app', { path, appPath }),
  selectFile: () => openDialog({ multiple: false }).then(res => ({ ok: true as const, data: typeof res === 'string' ? { path: res } : null })),
  selectFolder: () =>
    openDialog({ directory: true, multiple: false }).then(res => ({ ok: true as const, data: typeof res === 'string' ? res : null })),
  getPathUserData: () => ({ ok: true as const, data: '' }),
  is7zAvailable: () => ({ ok: true as const, data: true }),
};

export const NotificationAPI = {
  onShowToast: (_cb: (msg: string, type: any, duration?: number) => void) => () => {},
};
