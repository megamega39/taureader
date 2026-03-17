import { useEffect, useState, useCallback } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { invoke } from '@tauri-apps/api/core';
import { useViewerStore } from './stores/viewerStore';
import { useLayoutStore } from './stores/layoutStore';
import { useSettingsStore } from './stores/settingsStore';
import { ResizableDivider } from './components/ResizableDivider';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PersistenceManager } from './components/PersistenceManager';
import { ToastContainer } from './components/ToastContainer';
import { HoverPreview } from './components/HoverPreview';
import { StatusBar } from './components/StatusBar';
import { useGlobalKeyboardShortcuts } from './hooks/useGlobalKeyboardShortcuts';
import { useIpcMenuHandlers } from './hooks/useIpcMenuHandlers';
import { useSystemNotifications } from './hooks/useSystemNotifications';
import { MediaView } from './components/MediaView';

// Islands
import { AppHeader } from './components/layout/AppHeader';
import { AppSidebar } from './components/layout/AppSidebar';
import { AppMainView } from './components/layout/AppMainView';

import styles from './App.module.css';
import './styles/variables.css';

export default function App() {
  const [showSettings, setShowSettings] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  // High-frequency state extracted to sub-components
  const setLeftPaneWidth = useLayoutStore((s) => s.setLeftPaneWidth);
  const leftPaneWidth = useLayoutStore((s) => s.leftPaneWidth);
  const isPreviewFullscreen = useLayoutStore((s) => s.isPreviewFullscreen);
  const togglePreviewFullscreen = useLayoutStore((s) => s.togglePreviewFullscreen);

  useEffect(() => {
    const toggleFullscreen = async () => {
      const win = getCurrentWindow();
      try {
        await win.setFullscreen(isPreviewFullscreen);

        if (isPreviewFullscreen) {
          document.documentElement.classList.add('is-fullscreen');
        } else {
          document.documentElement.classList.remove('is-fullscreen');
        }

        // Native menu visibility
        await invoke('set_menu_visible', { visible: !isPreviewFullscreen });
      } catch (err) {
        console.error('[App] Window API Error:', err);
      }
    };

    toggleFullscreen();
  }, [isPreviewFullscreen]);

  useSystemNotifications();

  const handleToggleFullscreen = useCallback(() => {
    togglePreviewFullscreen();
  }, [togglePreviewFullscreen]);

  useGlobalKeyboardShortcuts(handleToggleFullscreen, () => setShowHelp(prev => !prev));

  // Note: useIpcMenuHandlers will need significant adjustment or stubbing
  useIpcMenuHandlers(handleToggleFullscreen, setShowSettings, setShowHelp);

  // Slideshow Logic
  const goNext = useViewerStore((s) => s.goNext);
  const slideshowActive = useViewerStore((s) => s.slideshowActive);
  const slideshowInterval = useSettingsStore((s) => s.slideshowInterval);

  useEffect(() => {
    if (!slideshowActive) return;
    const timer = setInterval(() => {
      goNext();
    }, slideshowInterval * 1000);
    return () => clearInterval(timer);
  }, [slideshowActive, slideshowInterval, goNext]);

  if (isPreviewFullscreen) {
    return (
      <ErrorBoundary>
        <PersistenceManager />
        <div
          className={styles.fullscreenRoot}
          onDoubleClick={handleToggleFullscreen}
        >
          <MediaView />
        </div>
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <PersistenceManager />
      <div
        className={styles.app}
        data-fullscreen="false"
      >
        <AppHeader
          showSettings={showSettings}
          setShowSettings={setShowSettings}
          showHelp={showHelp}
          setShowHelp={setShowHelp}
        />

        <div className={styles.appContent}>
          <AppSidebar />

          <ResizableDivider
            orientation="horizontal"
            onResize={(delta) => setLeftPaneWidth(leftPaneWidth + delta)}
          />

          <AppMainView />
        </div>

        <div className={styles.statusBarWrapper}>
          <StatusBar />
        </div>

        <HoverPreview />
        <ToastContainer />
      </div>
    </ErrorBoundary>
  );
}
