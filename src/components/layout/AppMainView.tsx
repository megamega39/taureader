import { memo } from 'react';
import { ViewerToolbar } from '../ViewerToolbar';
import { MediaView } from '../MediaView';
import { useLayoutStore } from '../../stores/layoutStore';
import styles from '../../App.module.css';

export const AppMainView = memo(() => {
  const isPreviewFullscreen = useLayoutStore((s) => s.isPreviewFullscreen);

  return (
    <div className={styles.appRight}>
      {!isPreviewFullscreen && <ViewerToolbar />}
      <MediaView />
    </div>
  );
});

AppMainView.displayName = 'AppMainView';
