import { open as openDialog, ask as askDialog } from '@tauri-apps/plugin-dialog';
import { openPath, revealItemInDir } from '@tauri-apps/plugin-opener';
import { isArchiveOpened, isArchivePath, resolveArchivePath } from '../stores/viewerStore.utils';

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
        if (isArchivePath(path)) {
          await revealItemInDir(path);
        } else {
          await openPath(path);
        }
      } else {
        await revealItemInDir(path);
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
  selectFile: () => openDialog({ multiple: false }).then(res => ({ ok: true as const, data: typeof res === 'string' ? { path: res } : null })),
  selectFolder: () =>
    openDialog({ directory: true, multiple: false }).then(res => ({ ok: true as const, data: typeof res === 'string' ? res : null })),
  getPathUserData: () => ({ ok: true as const, data: '' }),
  is7zAvailable: () => ({ ok: true as const, data: true }),
};

export const NotificationAPI = {
  onShowToast: (_cb: (msg: string, type: any, duration?: number) => void) => () => {},
};
