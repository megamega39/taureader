import React, { useEffect, useState } from 'react';
import { FileSystemAPI } from '../services/api';

import classicFolder from '../assets/icons/classic-folder.svg?url';
import classicArchive from '../assets/icons/classic-archive.svg?url';

const MAX_ICON_CACHE = 500;
const iconCache = new Map<string, string>();
const pendingRequests = new Map<string, Promise<string | null>>();

function iconCacheSet(key: string, value: string) {
  iconCache.delete(key); // move to end (most recent)
  iconCache.set(key, value);
  if (iconCache.size > MAX_ICON_CACHE) {
    const oldest = iconCache.keys().next().value!;
    iconCache.delete(oldest);
  }
}

function getCacheKey(absPath: string, size: 16 | 20): string {
  return `${absPath.toLowerCase().replace(/\//g, '\\')}@${size}`;
}

/** Logical dedup key: same extension = same icon, normal folders = same icon */
function getLogicalKey(path: string, isDirectory: boolean): string {
  if (!isDirectory) {
    const ext = path.split('.').pop()?.toLowerCase() || '';
    return `ext:${ext}`;
  }
  const norm = path.replace(/\\/g, '/').toLowerCase();
  if (/^[a-z]:\/?$/.test(norm)) return `dir:${norm}`;
  return 'dir:__default__';
}

interface FileIconProps {
  path: string;
  isDirectory?: boolean;
  className?: string;
  size?: number;
  style?: React.CSSProperties;
  variant?: 'system' | 'classic';
  /** When true, use path-based key instead of shared logical key (for special folders) */
  uniqueIcon?: boolean;
}

export const FileIcon = React.memo(function FileIcon({
  path,
  isDirectory = false,
  className = '',
  size = 16,
  style = {},
  variant = 'system',
  uniqueIcon = false,
}: FileIconProps) {
  const iconSizeNum: 16 | 20 = size >= 20 ? 20 : 16;
  const cacheKey = path ? getCacheKey(path, iconSizeNum) : '';
  const [dataUrl, setDataUrl] = useState<string | null>(() =>
    cacheKey ? (iconCache.get(cacheKey) ?? null) : null
  );

  useEffect(() => {
    if (!path || variant === 'classic') return;
    const fullKey = getCacheKey(path, iconSizeNum);
    const logicalKey = uniqueIcon ? fullKey : getLogicalKey(path, isDirectory);

    // Check full path cache
    const cached = iconCache.get(fullKey);
    if (cached) { setDataUrl(cached); return; }

    // Check logical key cache (same ext or default folder)
    const logicalCached = iconCache.get(logicalKey);
    if (logicalCached) {
      // Only promote to fullKey when logicalKey is path-specific (uniqueIcon=true),
      // otherwise a generic 'dir:__default__' icon would contaminate the fullKey
      // and prevent uniqueIcon=true from fetching the correct icon later.
      if (logicalKey === fullKey) iconCacheSet(fullKey, logicalCached);
      setDataUrl(logicalCached);
      return;
    }

    let cancelled = false;

    // Deduplicate: if same logical key is already in-flight, piggyback on it
    let request = pendingRequests.get(logicalKey);
    if (!request) {
      request = FileSystemAPI
        .getFileIcon(path, isDirectory)
        .then((res) => {
          if (res.ok && res.data) {
            iconCacheSet(logicalKey, res.data);
            return res.data;
          }
          return null;
        })
        .catch(() => null)
        .finally(() => { pendingRequests.delete(logicalKey); });
      pendingRequests.set(logicalKey, request);
    }

    request.then((result) => {
      if (!cancelled && result) {
        if (logicalKey === fullKey) iconCacheSet(fullKey, result);
        setDataUrl(result);
      }
    });

    return () => { cancelled = true; };
  }, [path, iconSizeNum, variant, isDirectory, uniqueIcon]);

  const iconSize = size >= 20 ? 20 : 16;

  if (variant === 'classic') {
    const isArchive = !isDirectory && (
      path.toLowerCase().endsWith('.zip') ||
      path.toLowerCase().endsWith('.7z') ||
      path.toLowerCase().endsWith('.rar') ||
      path.toLowerCase().endsWith('.cbz') ||
      path.toLowerCase().endsWith('.cbr')
    );
    return (
      <img
        src={isArchive ? classicArchive : classicFolder}
        alt=""
        width={iconSize}
        height={iconSize}
        style={{ flexShrink: 0, ...style }}
        className={className}
      />
    );
  }

  if (dataUrl) {
    return (
      <img
        src={dataUrl}
        alt=""
        className={className}
        width={iconSize}
        height={iconSize}
        style={{ flexShrink: 0, objectFit: 'contain', ...style }}
      />
    );
  }

  return (
    <span
      className={className}
      style={{
        width: iconSize,
        height: iconSize,
        flexShrink: 0,
        display: 'inline-block',
        ...style
      }}
    />
  );
});
