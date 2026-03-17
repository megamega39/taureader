import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { callTauri } from './base.api.ts';

export const SystemAPI = {
  openInExplorer: (_path: string) => {},
  copyPath: (path: string) => navigator.clipboard.writeText(path),
  copyParentPath: (path: string) => {
    const parts = path.split(/[/\\]/);
    parts.pop();
    navigator.clipboard.writeText(parts.join('/'));
  },
  showInExplorer: (_path: string) => {},
  openWithApp: (path: string, appPath: string) => callTauri<void>('open_with_app', { path, appPath }),
  selectFile: () => openDialog({ multiple: false }).then(res => ({ ok: true as const, data: typeof res === 'string' ? { path: res } : null })),
  getPathUserData: () => ({ ok: true as const, data: '' }),
  is7zAvailable: () => ({ ok: true as const, data: true }),
};

export const NotificationAPI = {
  onShowToast: (_cb: (msg: string, type: any, duration?: number) => void) => () => {},
};
