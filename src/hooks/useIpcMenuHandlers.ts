import { useEffect } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { listen } from '@tauri-apps/api/event';

/**
 * Listens for IPC events from the native menu bar.
 * When menu items (Fullscreen, Settings, Help) are clicked, the corresponding handlers are invoked.
 */
export function useIpcMenuHandlers(
  handleToggleFullscreen: () => void,
  setShowSettings: (v: boolean) => void,
  setShowHelp: Dispatch<SetStateAction<boolean>>
) {
  useEffect(() => {
    const unsubs: (() => void)[] = [];

    listen('menu-toggle-fullscreen', () => {
      handleToggleFullscreen();
    }).then((u) => unsubs.push(u));

    listen('menu-settings', () => {
      setShowSettings(true);
    }).then((u) => unsubs.push(u));

    listen('menu-help', () => {
      setShowHelp((prev) => !prev);
    }).then((u) => unsubs.push(u));

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [handleToggleFullscreen, setShowSettings, setShowHelp]);
}
