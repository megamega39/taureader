import { useEffect } from 'react';
import { useNavigationStore } from '../stores/navigationStore';
import { useMediaStore } from '../stores/mediaStore';
import { useSettingsStore } from '../stores/settingsStore';
import { useLayoutStore } from '../stores/layoutStore';
import { useShortcutStore, ShortcutAction } from '../stores/shortcutStore';
import { useTreeStore } from '../stores/treeStore';
import { MediaAPI } from '../services/api';

export function useGlobalKeyboardShortcuts(
  handleToggleFullscreen: () => void,
  handleToggleHelp: () => void
) {
  const shortcuts = useShortcutStore((s) => s.shortcuts);

  useEffect(() => {
    // Pre-build reverse lookup map: key combo -> action (O(1) lookup)
    const shortcutMap = new Map<string, ShortcutAction>();
    for (const [action, keys] of Object.entries(shortcuts)) {
      for (const key of keys) {
        shortcutMap.set(key, action as ShortcutAction);
      }
    }

    const handler = (e: KeyboardEvent) => {
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) return;

      if (e.key === 'F1') {
        e.preventDefault();
        handleToggleHelp();
        return;
      }

      // Create a string representation of the key combo
      const mods = [];
      if (e.ctrlKey) mods.push('ctrl');
      if (e.shiftKey) mods.push('shift');
      if (e.altKey) mods.push('alt');

      const key = e.key.toLowerCase();
      // Handle special naming for space to match our store
      const keyName = key === ' ' ? ' ' : key;
      const combo = mods.length > 0 ? [...mods, keyName].join('+') : keyName;

      const foundAction = shortcutMap.get(combo);
      if (!foundAction) return;

      e.preventDefault();

      // Use getState() to avoid subscribing to all store changes
      const nav = useNavigationStore.getState();
      const media = useMediaStore.getState();
      const settings = useSettingsStore.getState();
      const layout = useLayoutStore.getState();

      switch (foundAction) {
        case 'prevPage': media.goPrevPage(); break;
        case 'nextPage': media.goNextPage(); break;
        case 'prevFolder': nav.prevFolder(); break;
        case 'nextFolder': nav.nextFolder(); break;
        case 'firstPage': media.goToFirst(); break;
        case 'lastPage': media.goToLast(); break;
        case 'goUp': nav.goUp(); break;
        case 'goBack': nav.goBack(); break;
        case 'goForward': nav.goForward(); break;
        case 'toggleCatalog': layout.toggleBookshelfPanel(); break;
        case 'viewModeSingle': settings.setViewMode('single'); break;
        case 'viewModeSpread': settings.setViewMode('spread'); break;
        case 'viewModeAuto': settings.setViewMode('auto'); break;
        case 'viewModeToggle':
          settings.setViewMode(settings.viewMode === 'single' ? 'spread' : 'single');
          break;
        case 'toggleBinding':
          settings.setBinding(settings.binding === 'rtl' ? 'ltr' : 'rtl');
          break;
        case 'setBindingLTR': settings.setBinding('ltr'); break;
        case 'setBindingRTL': settings.setBinding('rtl'); break;
        case 'toggleFullscreen': handleToggleFullscreen(); break;
        case 'zoomIn': layout.zoomIn(); break;
        case 'zoomOut': layout.zoomOut(); break;
        case 'zoomReset': layout.zoomReset(); break;
        case 'zoomFit':
          layout.zoomFit();
          settings.setScaleMode('fit-window');
          break;
        case 'refresh': nav.refresh(); break;
        case 'copyImage': {
          const selectedPath = media.selectedPath;
          if (selectedPath && media.mediaType === 'image') {
            MediaAPI.copyImageToClipboard(String(selectedPath));
          }
          break;
        }
        case 'rotateCW': layout.rotateCW(); break;
        case 'rotateCCW': layout.rotateCCW(); break;
        case 'toggleExpandFolder': {
          const cp = nav.currentPath;
          if (cp) {
            const cpStr = String(cp);
            if (cpStr === 'favorites') {
              useTreeStore.getState().toggleFavSection();
            } else {
              const prefix = layout.activeTreePrefix || 'pc';
              const nodeId = `${prefix}-${cpStr}`;
              useTreeStore.getState().toggleExpand(nodeId);
              // Virtual roots (PC, network) need ensureTreeChildren to load drives/shares
              if (cpStr === 'pc' || cpStr === 'network') {
                useTreeStore.getState().ensureTreeChildren(cpStr);
              }
            }
          }
          break;
        }
        default: break; // 旧データの toggleSlideshow 等を無視
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [shortcuts, handleToggleFullscreen, handleToggleHelp]);
}
