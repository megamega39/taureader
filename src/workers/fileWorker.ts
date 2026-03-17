import { DirectoryEntry } from '../types';

interface WorkerMessage {
  entries: DirectoryEntry[];
  sortBy: string;
  sortOrder: 'asc' | 'desc';
  filter: string;
}

const getFileTypeForSort = (e: DirectoryEntry): string => {
  if (e.isDirectory) return '_DIR';
  if (e.isArchive) return e.name.slice(e.name.lastIndexOf('.')).toUpperCase();
  const ext = e.name.slice(e.name.lastIndexOf('.')).toLowerCase();
  const map: Record<string, string> = {
    '.jpg': 'a', '.jpeg': 'b', '.png': 'c', '.gif': 'd', '.webp': 'e', '.bmp': 'f',
    '.mp4': 'g', '.webm': 'h', '.avi': 'i', '.mkv': 'j', '.mov': 'k', '.wmv': 'l', '.m4v': 'm',
    '.mp3': 'n', '.wav': 'o', '.ogg': 'p', '.flac': 'q', '.m4a': 'r', '.aac': 's',
  };
  return map[ext] ?? ext;
};

self.onmessage = (e: MessageEvent<WorkerMessage>) => {
  const { entries, sortBy, sortOrder, filter } = e.data;
  
  let result = [...entries];

  // Filtering
  if (filter) {
    const f = filter.toLowerCase();
    result = result.filter(item => 
      item.name.toLowerCase().includes(f) || 
      item.path.toLowerCase().includes(f)
    );
  }

  // Sorting
  const mul = sortOrder === 'asc' ? 1 : -1;
  result.sort((a, b) => {
    let cmp = 0;
    if (sortBy === 'name') {
      cmp = a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
    } else if (sortBy === 'size') {
      cmp = (a.size || 0) - (b.size || 0);
    } else if (sortBy === 'mtime') {
      cmp = (a.mtime || 0) - (b.mtime || 0);
    } else if (sortBy === 'type') {
      const ta = getFileTypeForSort(a);
      const tb = getFileTypeForSort(b);
      cmp = ta.localeCompare(tb);
      if (cmp === 0) {
        cmp = a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
      }
    }
    
    // Always put directories first if not sorting by name/type
    if (sortBy !== 'name' && sortBy !== 'type') {
        if (a.isDirectory && !b.isDirectory) return -1;
        if (!a.isDirectory && b.isDirectory) return 1;
    }

    return cmp * mul;
  });

  self.postMessage(result);
};
