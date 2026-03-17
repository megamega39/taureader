import { memo, useEffect } from 'react';
import styles from './MediaView.module.css';
import { useSettingsStore } from '../stores/settingsStore';
import { invoke } from '@tauri-apps/api/core';

interface ImageViewProps {
  srcs: (string | null)[];
  alt: string;
  onDimensions?: (path: string, w: number, h: number) => void;
  paths?: string[];
}

export const ImageView = memo(({ srcs, alt, onDimensions, paths }: ImageViewProps) => {
  const validSrcs = srcs.filter((s): s is string => !!s);

  useEffect(() => {
    validSrcs.forEach(src => {
      invoke('log_to_terminal', { msg: `Attempting to load: ${src}` });
    });
  }, [validSrcs.join(',')]);

  const scaleMode = useSettingsStore((s) => s.scaleMode);
  const isSpread = validSrcs.length > 1;

  return (
    <div className={`${styles.imageView} ${isSpread ? styles.imageViewSpread : styles.imageViewSingle} ${styles[`scale-${scaleMode}`] || ''}`}>
      {validSrcs.map((src, i) => {
        const path = paths?.[i] || src;
        // Use index as key to ensure DOM is reused during src changes, preventing flicker
        return (
          <div key={i} className={styles.imageViewPage}>
            <img
              src={src}
              alt={alt}
              className={styles.imageViewImg}
              onLoad={(e) => {
                const img = e.currentTarget;
                const w = img.naturalWidth;
                const h = img.naturalHeight;
                invoke('log_to_terminal', { msg: `Image loaded: ${src} (${w}x${h})` });
                if (paths?.[i] && onDimensions && w > 0 && h > 0) {
                  onDimensions(paths[i], w, h);
                }
              }}
              onError={() => {
                const msg = `Failed to load image: ${path} (src: ${src})`;
                console.error(`[ImageView] ${msg}`);
                invoke('log_to_terminal', { msg: `ERROR: ${msg}` });
              }}
            />
          </div>
        );
      })}
    </div>
  );
});
