import { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useFavoriteStore } from '../stores/favoriteStore';
import { normalizePath, isArchivePath } from '../stores/viewerStore.utils';
import { confirmDialog, FileSystemAPI, SystemAPI } from '../services/api';
import { RenameOverlay } from './RenameOverlay';
import { useTranslation } from '../i18n';
import { useBookshelfMenu } from '../hooks/useBookshelfMenu';
import { useMenuAccessKeys } from '../hooks/useMenuAccessKeys';

export interface FolderContextMenuProps {
  x: number;
  y: number;
  path: string;
  parentPath: string | null;
  isVirtual: boolean;
  /** 削除・名前変更を非表示にする（ドライブ、PC、特殊フォルダ用） */
  hideDelete?: boolean;
  /** フォルダ作成を非表示にする（書庫ファイル用） */
  hideCreateFolder?: boolean;
  onRequestRename?: () => void;
  extraItems?: { label: string; onClick: () => void }[];
  onClose: () => void;
}

export function FolderContextMenu({
  x,
  y,
  path,
  parentPath,
  isVirtual,
  hideDelete = false,
  hideCreateFolder = false,
  onRequestRename,
  extraItems,
  onClose,
}: FolderContextMenuProps) {
  const { t } = useTranslation();
  const [showRename, setShowRename] = useState(false);
  const [showCreateFolderOverlay, setShowCreateFolderOverlay] = useState(false);
  const { addFavorite, removeFavorite, isFavorite } = useFavoriteStore();
  const isFav = isFavorite(path);
  const folderName = path.split(/[/\\]/).filter(Boolean).pop() || path;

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

  const isArchive = isArchivePath(path);

  const {
    categories, bookshelfSubmenuOpen, setBookshelfSubmenuOpen,
    showCreateBookshelfOverlay, setShowCreateBookshelfOverlay,
    handleAddToBookshelf, handleAddAsCategory, handleAddToNewBookshelf, onCreateBookshelfSave,
    scheduleCloseSubmenu, cancelBookshelfTimer,
  } = useBookshelfMenu(path, isArchive, onClose);

  const handleOpenInExplorer = () => {
    SystemAPI.openInExplorer(path, true);
    onClose();
  };

  const handleOpenWithDefault = () => {
    SystemAPI.openWithDefaultApp(path);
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


  const handleCreateFolder = () => {
    window.dispatchEvent(new CustomEvent('start-create-folder'));
    onClose();
  };

  const onCreateFolderSave = async (name: string) => {
    if (!name.trim()) {
      setShowCreateFolderOverlay(false);
      onClose();
      return;
    }
    const result = await FileSystemAPI.createFolder(path, name.trim());
    if (result.ok) {
      window.dispatchEvent(new CustomEvent('folder-created', { detail: { parentPath: path } }));
    } else {
      alert(result.error);
    }
    setShowCreateFolderOverlay(false);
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
      const result = await FileSystemAPI.renameFolder(path, newName);
      if (result.ok) {
        const newPath = parentPath ? `${normalizePath(parentPath)}/${newName}` : newName;
        window.dispatchEvent(new CustomEvent('folder-renamed', { detail: { path, newName, newPath } }));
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
    const ok = await confirmDialog(t('dialog.confirmDeleteFolder'), {
      okLabel: t('contextMenu.delete'),
      cancelLabel: t('common.cancel'),
    });
    if (!ok) {
      onClose();
      return;
    }
    const result = await FileSystemAPI.deleteFolder(path);
    if (result.ok) {
      window.dispatchEvent(new CustomEvent('folder-deleted', { detail: { path } }));
    } else {
      alert(result.error);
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
    disabled,
  }: { label: string; shortcut?: string; onClick: () => void; disabled?: boolean }) => (
    <div
      className={`folder-context-menu-item ${disabled ? 'context-menu-disabled' : ''}`}
      {...(disabled ? {} : menuItemProps(onClick))}
    >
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

  useMenuAccessKeys({
    'L': handleOpenInExplorer,
    'A': isArchive ? handleOpenWithDefault : undefined,
    'F': () => { if (isFav) removeFavorite(path); else addFavorite(path, folderName); onClose(); },
    'H': () => setBookshelfSubmenuOpen(true),
    'V': handleCopyPath,
    'E': parentPath ? handleCopyParentPath : undefined,
    'C': (!hideCreateFolder && !isVirtual) ? handleCreateFolder : undefined,
    'M': !hideDelete ? handleRename : undefined,
    'D': !hideDelete ? handleDelete : undefined,
  });

  const menu = (
    <div
      ref={menuRef}
      className="folder-context-menu"
      style={{ left: pos.left, top: pos.top }}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <MenuItem label={t('contextMenu.openInExplorer')} onClick={handleOpenInExplorer} />
      {isArchive && <MenuItem label={t('contextMenu.openWithDefault')} onClick={handleOpenWithDefault} />}
      <MenuItem
        label={isFav ? t('contextMenu.removeFavorite') : t('contextMenu.addFavorite')}
        onClick={() => { if (isFav) removeFavorite(path); else addFavorite(path, folderName); onClose(); }}
      />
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
          {!isArchive && (
            <div
              className="folder-context-menu-item"
              {...menuItemProps(handleAddAsCategory)}
            >
              <span className="folder-context-menu-item-label">{t('bookshelf.addAsCategory')}</span>
            </div>
          )}
          <div
            className="folder-context-menu-item"
            {...menuItemProps(handleAddToNewBookshelf)}
          >
            <span className="folder-context-menu-item-label">{t('bookshelf.createNewCategory')}</span>
          </div>
          </div>
        )}
      </div>
      <div className="folder-context-menu-sep" />
      <MenuItem label={t('contextMenu.copyPath')} onClick={handleCopyPath} />
      {parentPath && <MenuItem label={t('contextMenu.copyParentPath')} onClick={handleCopyParentPath} />}
      <div className="folder-context-menu-sep" />
      {!hideCreateFolder && !isVirtual && <MenuItem label={t('contextMenu.createFolder')} onClick={handleCreateFolder} />}
      {(!hideDelete || onRequestRename) && <MenuItem label={t('contextMenu.rename')} onClick={handleRename} />}
      {!hideDelete && (
        <MenuItem label={t('contextMenu.delete')} shortcut={t('contextMenu.deleteShortcut')} onClick={handleDelete} />
      )}
      {extraItems && extraItems.length > 0 && (
        <>
          <div className="folder-context-menu-sep" />
          {extraItems.map((item, i) => (
            <MenuItem key={i} label={item.label} onClick={item.onClick} />
          ))}
        </>
      )}
      {!isVirtual && (
        <>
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
      {showCreateFolderOverlay && (
        <RenameOverlay
          title={t('dialog.createFolderTitle')}
          initialValue={t('dialog.newFolderDefaultName')}
          onSave={onCreateFolderSave}
          onCancel={() => {
            setShowCreateFolderOverlay(false);
            onClose();
          }}
        />
      )}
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
    </div>
  );

  const portalRoot = document.getElementById('root') ?? document.body;
  return createPortal(menu, portalRoot);
}
