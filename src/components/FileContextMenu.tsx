import { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { confirmDialog, FileSystemAPI, SystemAPI } from '../services/api';
import { isArchivePath, normalizePath } from '../stores/viewerStore.utils';
import { RenameOverlay } from './RenameOverlay';
import { useTranslation } from '../i18n';
import { useBookshelfMenu } from '../hooks/useBookshelfMenu';
import { useMenuAccessKeys } from '../hooks/useMenuAccessKeys';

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
  const [showRename, setShowRename] = useState(false);
  const isArchive = isArchivePath(path);
  const {
    categories, bookshelfSubmenuOpen, setBookshelfSubmenuOpen,
    showCreateBookshelfOverlay, setShowCreateBookshelfOverlay,
    handleAddToBookshelf, handleAddToNewBookshelf, onCreateBookshelfSave,
    scheduleCloseSubmenu, cancelBookshelfTimer,
  } = useBookshelfMenu(path, isArchive, onClose);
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

  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setPos({
      left: Math.min(x, window.innerWidth - rect.width - 4),
      top: Math.min(y, window.innerHeight - rect.height - 4),
    });
  }, [x, y]);

  // Access keys: press the letter in parentheses to execute
  useMenuAccessKeys({
    'L': handleOpenInExplorer,
    'A': handleOpenWithDefault,
    'H': () => setBookshelfSubmenuOpen(true),
    'V': handleCopyPath,
    'E': parentPath ? handleCopyParentPath : undefined,
    'M': !isVirtual ? handleRename : undefined,
    'D': !isVirtual ? handleDelete : undefined,
  });

  const menu = (
    <div
      ref={menuRef}
      className="file-context-menu folder-context-menu"
      style={{ left: pos.left, top: pos.top }}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <MenuItem label={t('contextMenu.openInExplorer')} onClick={handleOpenInExplorer} />
      <MenuItem label={t('contextMenu.openWithDefault')} onClick={handleOpenWithDefault} />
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
          <div className="folder-context-menu-sep" />
          <MenuItem label={t('contextMenu.properties')} onClick={() => { FileSystemAPI.showProperties(path); onClose(); }} />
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
