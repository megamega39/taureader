import { memo } from 'react';
import { FolderTree } from '../FolderTree';
import { BookshelfPanel } from '../BookshelfPanel';
import { FileList } from '../FileList';
import { ResizableDivider } from '../ResizableDivider';
import { useLayoutStore } from '../../stores/layoutStore';
import { useSettingsStore } from '../../stores/settingsStore';
import styles from '../../App.module.css';

export const AppSidebar = memo(() => {
  const leftPaneWidth = useLayoutStore((s) => s.leftPaneWidth);
  const folderPaneHeight = useLayoutStore((s) => s.folderPaneHeight);
  const setFolderPaneHeight = useLayoutStore((s) => s.setFolderPaneHeight);
  const showBookshelfPanel = useLayoutStore((s) => s.showBookshelfPanel);
  const sidebarFontSize = useSettingsStore((s) => s.sidebarFontSize);

  return (
    <div
      className={styles.appLeft}
      style={{
        width: leftPaneWidth,
        minWidth: leftPaneWidth,
        maxWidth: leftPaneWidth,
        ['--sidebar-font-size' as string]: `${sidebarFontSize}px`,
      }}
    >
      <div className={styles.appLeftPanes}>
        <div
          className={styles.appFolderPane}
          style={{ height: folderPaneHeight, minHeight: folderPaneHeight }}
        >
          {showBookshelfPanel ? <BookshelfPanel /> : <FolderTree />}
        </div>
        <ResizableDivider
          orientation="vertical"
          onResize={(delta) => setFolderPaneHeight(folderPaneHeight + delta)}
        />
        <div className={styles.appFilePane}>
          <FileList />
        </div>
      </div>
    </div>
  );
});

AppSidebar.displayName = 'AppSidebar';
