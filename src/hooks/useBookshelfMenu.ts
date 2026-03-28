import { useState, useRef, useCallback } from 'react';
import { useBookshelfStore } from '../stores/bookshelfStore';
import { FileSystemAPI } from '../services/api';

export function useBookshelfMenu(path: string, isArchive: boolean, onClose: () => void) {
  const { addCategory, addItem, getCategoriesForMenu } = useBookshelfStore();
  const [bookshelfSubmenuOpen, setBookshelfSubmenuOpen] = useState(false);
  const [showCreateBookshelfOverlay, setShowCreateBookshelfOverlay] = useState(false);
  const bookshelfSubmenuTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const categories = getCategoriesForMenu();
  const itemName = path.split(/[/\\]/).filter(Boolean).pop() || path;

  const handleAddToBookshelf = useCallback((categoryId: string | null) => {
    addItem(categoryId, path, itemName, isArchive);
    onClose();
  }, [addItem, path, itemName, isArchive, onClose]);

  const handleAddAsCategory = useCallback(async () => {
    const catId = addCategory(null, itemName);
    const res = await FileSystemAPI.listDirectory(path);
    if (res.ok) {
      for (const entry of res.data) {
        if (entry.isArchive || entry.isDirectory) {
          addItem(catId, entry.path, entry.name, entry.isArchive);
        }
      }
    }
    onClose();
  }, [addCategory, addItem, path, itemName, onClose]);

  const handleAddToNewBookshelf = useCallback(() => {
    setBookshelfSubmenuOpen(false);
    setShowCreateBookshelfOverlay(true);
  }, []);

  const onCreateBookshelfSave = useCallback((name: string) => {
    if (!name.trim()) {
      setShowCreateBookshelfOverlay(false);
      onClose();
      return;
    }
    const newId = addCategory(null, name.trim());
    addItem(newId, path, itemName, isArchive);
    setShowCreateBookshelfOverlay(false);
    onClose();
  }, [addCategory, addItem, path, itemName, isArchive, onClose]);

  const scheduleCloseSubmenu = useCallback(() => {
    bookshelfSubmenuTimer.current = setTimeout(() => setBookshelfSubmenuOpen(false), 200);
  }, []);

  const cancelBookshelfTimer = useCallback(() => {
    if (bookshelfSubmenuTimer.current) {
      clearTimeout(bookshelfSubmenuTimer.current);
      bookshelfSubmenuTimer.current = null;
    }
  }, []);

  return {
    categories,
    bookshelfSubmenuOpen,
    setBookshelfSubmenuOpen,
    showCreateBookshelfOverlay,
    setShowCreateBookshelfOverlay,
    handleAddToBookshelf,
    handleAddAsCategory,
    handleAddToNewBookshelf,
    onCreateBookshelfSave,
    scheduleCloseSubmenu,
    cancelBookshelfTimer,
  };
}
