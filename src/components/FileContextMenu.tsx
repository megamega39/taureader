import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { confirmDialog, FileSystemAPI, SystemAPI } from '../services/api';
import { useBookshelfStore } from '../stores/bookshelfStore';
import { isArchivePath, normalizePath } from '../stores/viewerStore.utils';
import { useExternalToolStore } from '../stores/externalToolStore';
import { RenameOverlay } from './RenameOverlay';
import { useTranslation } from '../i18n';

export interface FileContextMenuProps {
  x: number;
  y: number;
  path: string;
  parentPath: string | null;
  isVirtual?: boolean;
  onRequestRename?: () => void;
  onClose: () => void;
  onDeleted?: (path: string) => void;
  onRenamed?: (oldPath: string, newName: string) => void;
}

export function FileContextMenu({
  x,
  y,
  path,
  parentPath,
  isVirtual,
  onRequestRename,
  onClose,
  onDeleted,
  onRenamed,
}: FileContextMenuProps) {
  const { t } = useTranslation();
  const externalTools = useExternalToolStore((s) => s.tools);
  const { addCategory, addItem, getCategoriesForMenu } = useBookshelfStore();
  const [showRename, setShowRename] = useState(false);
  const [bookshelfSubmenuOpen, setBookshelfSubmenuOpen] = useState(false);
  const [showCreateBookshelfOverlay, setShowCreateBookshelfOverlay] = useState(false);
  const bookshelfSubmenuTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const categories = getCategoriesForMenu();
  const itemName = path.split(/[/\\]/).filter(Boolean).pop() || path;
  const isArchive = isArchivePath(path);

  const handleAddToBookshelf = (categoryId: string | null) => {
    addItem(categoryId, path, itemName, isArchive);
    onClose();
  };

  const handleAddToNewBookshelf = () => {
    setBookshelfSubmenuOpen(false);
    setShowCreateBookshelfOverlay(true);
  };

  const onCreateBookshelfSave = (name: string) => {
    if (!name.trim()) {
      setShowCreateBookshelfOverlay(false);
      onClose();
      return;
    }
    const newId = addCategory(null, name.trim());
    addItem(newId, path, itemName, isArchive);
    setShowCreateBookshelfOverlay(false);
    onClose();
  };
  useEffect(() => {
    const h = () => onClose();
    const tid = setTimeout(() => {
      window.addEventListener('mousedown', h);
      window.addEventListener('click', h);
      window.addEventListener('contextmenu', h);
    }, 0);
    return () => {
      clearTimeout(tid);
      window.removeEventListener('mousedown', h);
      window.removeEventListener('click', h);
      window.removeEventListener('contextmenu', h);
    };
  }, [onClose]);

  const handleOpenInExplorer = () => {
    SystemAPI.openInExplorer(path, false);
    onClose();
  };

  const handleCopyPath = () => {
    SystemAPI.copyPath(path);
    onClose();
  };

  const handleCopyParentPath = () => {
    SystemAPI.copyParentPath(path);
    onClose();
  };

  const handleOpenWithDefault = () => {
    SystemAPI.openWithDefaultApp(path);
    onClose();
  };

  const handleRename = () => {
    if (onRequestRename) {
      onRequestRename();
    } else {
      setShowRename(true);
    }
  };

  const onRenameSave = async (newName: string) => {
    try {
      if (!newName || newName === (path.split(/[/\\]/).filter(Boolean).pop() || path)) {
        setShowRename(false);
        onClose();
        return;
      }
      const result = await FileSystemAPI.renameFile(path, newName);
      if (result.ok) {
        onRenamed?.(path, newName);
        const newPath = parentPath ? `${normalizePath(parentPath)}/${newName}` : newName;
        window.dispatchEvent(new CustomEvent('file-renamed', { detail: { path, newName, newPath } }));
      } else {
        alert(result.error);
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    }
    setShowRename(false);
    onClose();
  };

  const handleDelete = async () => {
    try {
      const ok = await confirmDialog(t('dialog.confirmDeleteFile'), {
        okLabel: t('contextMenu.delete'),
        cancelLabel: t('common.cancel'),
      });
      if (!ok) {
        onClose();
        return;
      }
      const result = await FileSystemAPI.deleteFile(path);
      if (result.ok) {
        onDeleted?.(path);
        window.dispatchEvent(new CustomEvent('file-deleted', { detail: { path } }));
      } else {
        alert(result.error);
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : String(err));
    }
    onClose();
  };

  const menuItemProps = (handler: () => void) => ({
    onMouseDown: (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      handler();
    },
  });

  const cancelBookshelfTimer = () => {
    if (bookshelfSubmenuTimer.current) {
      clearTimeout(bookshelfSubmenuTimer.current);
      bookshelfSubmenuTimer.current = null;
    }
  };
  const scheduleCloseSubmenu = () => {
    cancelBookshelfTimer();
    bookshelfSubmenuTimer.current = setTimeout(() => setBookshelfSubmenuOpen(false), 200);
  };

  const MenuItem = ({
    label,
    shortcut,
    onClick,
  }: { label: string; shortcut?: string; onClick: () => void }) => (
    <div className="folder-context-menu-item" {...menuItemProps(onClick)}>
      <span className="folder-context-menu-item-label">{label}</span>
      {shortcut && <span className="folder-context-menu-item-shortcut">{shortcut}</span>}
    </div>
  );

  const menu = (
    <div
      className="file-context-menu folder-context-menu"
      style={{ left: x, top: y }}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <MenuItem label={t('contextMenu.openInExplorer')} onClick={handleOpenInExplorer} />
      <MenuItem label={t('contextMenu.openWithDefault')} onClick={handleOpenWithDefault} />
      {externalTools.length > 0 && (
        <>
          <div className="folder-context-menu-sep" />
          {externalTools.map((tool) => (
            <MenuItem
              key={tool.id}
              label={t('contextMenu.openWith', { name: tool.name })}
              onClick={async () => {
                const result = await SystemAPI.openWithApp(path, tool.appPath);
                if (!result.ok) alert(result.error);
                onClose();
              }}
            />
          ))}
        </>
      )}
      <div className="folder-context-menu-sep" />
      <div
        className="folder-context-menu-item-with-sub-wrapper"
        onMouseEnter={() => {
          cancelBookshelfTimer();
          setBookshelfSubmenuOpen(true);
        }}
        onMouseLeave={scheduleCloseSubmenu}
      >
        <div className="folder-context-menu-item">
          <span className="folder-context-menu-item-label">{t('bookshelf.addToBookshelf')}</span>
          <span className="folder-context-menu-item-arrow">▶</span>
        </div>
        {bookshelfSubmenuOpen && (
          <div
            className="folder-context-submenu"
            onMouseEnter={() => cancelBookshelfTimer()}
            onMouseLeave={scheduleCloseSubmenu}
          >
            {categories.map((cat) => (
              <div
                key={cat.id}
                className="folder-context-menu-item"
                {...menuItemProps(() => handleAddToBookshelf(cat.id))}
              >
                <span className="folder-context-menu-item-label">{cat.displayName}</span>
              </div>
            ))}
            {categories.length > 0 && <div className="folder-context-menu-sep" />}
            <div
              className="folder-context-menu-item"
              {...menuItemProps(handleAddToNewBookshelf)}
            >
              <span className="folder-context-menu-item-label">{t('bookshelf.createNewCategory')}</span>
            </div>
          </div>
        )}
      </div>
      {showCreateBookshelfOverlay && (
        <RenameOverlay
          title={t('bookshelf.createCategoryTitle')}
          initialValue={t('bookshelf.newCategoryDefaultName')}
          onSave={onCreateBookshelfSave}
          onCancel={() => {
            setShowCreateBookshelfOverlay(false);
            onClose();
          }}
        />
      )}
      <div className="folder-context-menu-sep" />
      <MenuItem label={t('contextMenu.copyPath')} onClick={handleCopyPath} />
      {parentPath && <MenuItem label={t('contextMenu.copyParentPath')} onClick={handleCopyParentPath} />}
      {!isVirtual && (
        <>
          <div className="folder-context-menu-sep" />
          <MenuItem label={t('contextMenu.rename')} onClick={handleRename} />
          <MenuItem label={t('contextMenu.delete')} shortcut={t('contextMenu.deleteShortcut')} onClick={handleDelete} />
        </>
      )}
      {showRename && (
        <RenameOverlay
          initialValue={path.split(/[/\\]/).filter(Boolean).pop() || path}
          onSave={onRenameSave}
          onCancel={() => {
            setShowRename(false);
            onClose();
          }}
        />
      )}
    </div>
  );

  const portalRoot = document.getElementById('root') ?? document.body;
  return createPortal(menu, portalRoot);
}
