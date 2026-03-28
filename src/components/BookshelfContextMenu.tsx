import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useBookshelfStore, type BookshelfNode } from '../stores/bookshelfStore';
import { confirmDialog, SystemAPI } from '../services/api';
import { useTranslation } from '../i18n';

export interface BookshelfContextMenuProps {
  x: number;
  y: number;
  node: BookshelfNode;
  onRename: () => void;
  onClose: () => void;
}

export function BookshelfContextMenu({ x, y, node, onRename, onClose }: BookshelfContextMenuProps) {
  const { t } = useTranslation();
  const { removeNode } = useBookshelfStore();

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

  const menuItemProps = (onClick: () => void) => ({
    onMouseDown: (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
    },
    onClick: () => {
      onClick();
      onClose();
    },
  });

  const MenuItem = ({ label, onClick }: { label: string; onClick: () => void }) => (
    <div className="folder-context-menu-item" {...menuItemProps(onClick)}>
      <span className="folder-context-menu-item-label">{label}</span>
    </div>
  );

  const handleRemove = async () => {
    if (node.type === 'category') {
      const ok = await confirmDialog(t('bookshelf.confirmRemoveCategory', { name: node.name }), {
        okLabel: t('bookshelf.removeCategory'),
        cancelLabel: t('common.cancel'),
      });
      if (ok) removeNode(node.id);
    } else {
      removeNode(node.id);
    }
    onClose();
  };

  const RemoveItem = () => (
    <div
      className="folder-context-menu-item"
      onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
      onClick={() => handleRemove()}
    >
      <span className="folder-context-menu-item-label">
        {node.type === 'category' ? t('bookshelf.removeCategory') : t('bookshelf.removeFromBookshelf')}
      </span>
    </div>
  );

  if (node.type === 'category') {
    return createPortal(
      <div
        className="folder-context-menu"
        style={{ left: x, top: y }}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <MenuItem label={t('bookshelf.rename')} onClick={onRename} />
        <div className="folder-context-menu-sep" />
        <RemoveItem />
      </div>,
      document.getElementById('root') ?? document.body
    );
  }

  // item (folder or file)
  const handleOpenInExplorer = () => {
    SystemAPI.openInExplorer(node.path, !node.isArchive);
    onClose();
  };

  const handleCopyPath = () => {
    SystemAPI.copyPath(node.path);
    onClose();
  };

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

  return createPortal(
    <div
      ref={menuRef}
      className="folder-context-menu"
      style={{ left: pos.left, top: pos.top }}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <MenuItem label={t('contextMenu.openInExplorer')} onClick={handleOpenInExplorer} />
      <MenuItem label={t('contextMenu.copyPath')} onClick={handleCopyPath} />
      <div className="folder-context-menu-sep" />
      <MenuItem label={t('bookshelf.rename')} onClick={onRename} />
      <div className="folder-context-menu-sep" />
      <RemoveItem />
    </div>,
    document.getElementById('root') ?? document.body
  );
}
