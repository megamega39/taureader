import { memo } from 'react';
import { ViewerToolbar } from '../ViewerToolbar';
import { MediaView } from '../MediaView';
import { useLayoutStore } from '../../stores/layoutStore';
import styles from '../../App.module.css';

export const AppMainView = memo(() => {
  const togglePreviewFullscreen = useLayoutStore((s) => s.togglePreviewFullscreen);
  const isPreviewFullscreen = useLayoutStore((s) => s.isPreviewFullscreen);
  const handleToggleFullscreen = () => {
    togglePreviewFullscreen();
  };

  return (
    <div
      className={styles.appRight}
      onDoubleClick={handleToggleFullscreen}
    >
      {!isPreviewFullscreen && <ViewerToolbar />}
      <MediaView />
    </div>
  );
});

AppMainView.displayName = 'AppMainView';
