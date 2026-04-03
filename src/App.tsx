import { useEffect, useState, useCallback } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { invoke } from '@tauri-apps/api/core';
import { useLayoutStore } from './stores/layoutStore';
import { ResizableDivider } from './components/ResizableDivider';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PersistenceManager } from './components/PersistenceManager';
import { ToastContainer } from './components/ToastContainer';
import { lazy, Suspense } from 'react';

const HoverPreview = lazy(() => import('./components/HoverPreview').then((m) => ({ default: m.HoverPreview })));

function HoverPreviewLazyWrapper() {
  const showHoverPreview = useLayoutStore((s) => s.showHoverPreview);
  if (!showHoverPreview) return null;
  return <HoverPreviewInner />;
}
function HoverPreviewInner() {
  const hoveredPath = useLayoutStore((s) => s.hoveredPath);
  if (!hoveredPath) return null;
  return (
    <Suspense fallback={null}>
      <HoverPreview />
    </Suspense>
  );
}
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

  // 右クリック時の開発者モード（Inspect Element等）メニューを無効化
  useEffect(() => {
    const handler = (e: MouseEvent) => e.preventDefault();
    document.addEventListener('contextmenu', handler);
    return () => document.removeEventListener('contextmenu', handler);
  }, []);

  const handleToggleFullscreen = useCallback(() => {
    togglePreviewFullscreen();
  }, [togglePreviewFullscreen]);

  useGlobalKeyboardShortcuts(handleToggleFullscreen, () => setShowHelp(prev => !prev));

  // Note: useIpcMenuHandlers will need significant adjustment or stubbing
  useIpcMenuHandlers(handleToggleFullscreen, setShowSettings, setShowHelp);

  if (isPreviewFullscreen) {
    return (
      <ErrorBoundary>
        <PersistenceManager />
        <div className={styles.fullscreenRoot}>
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

        <HoverPreviewLazyWrapper />
        <ToastContainer />
      </div>
    </ErrorBoundary>
  );
}
