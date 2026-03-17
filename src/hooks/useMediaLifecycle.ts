import { useEffect, RefObject } from 'react';
import { useMediaPlayerStore } from '../stores/mediaPlayerStore';
import { MediaAPI } from '../services/api';

interface MediaLifecycleOptions {
  loop?: boolean;
}

/**
 * useMediaLifecycle hook
 * manages media element settings (playbackRate, preservesPitch) 
 * and handles resource cleanup (URL revocation, legacy release).
 */
export function useMediaLifecycle(
  mediaRef: RefObject<HTMLMediaElement | null>,
  src: string,
  options: MediaLifecycleOptions = {}
) {
  const { playbackRate, preservesPitch } = useMediaPlayerStore();

  // Apply playback settings whenever they change or when src changes
  useEffect(() => {
    const el = mediaRef.current;
    if (!el) return;

    if (options.loop !== undefined) {
      el.loop = options.loop;
    }

    // Applying playback settings
    el.playbackRate = playbackRate;

    // Handle cross-browser preservesPitch
    if ('preservesPitch' in el) {
      (el as any).preservesPitch = preservesPitch;
    } else if ('webkitPreservesPitch' in el) {
      (el as any).webkitPreservesPitch = preservesPitch;
    } else if ('mozPreservesPitch' in el) {
      (el as any).mozPreservesPitch = preservesPitch;
    }

  }, [mediaRef, playbackRate, preservesPitch, options.loop, src]);

  // Handle resource cleanup on unmount or src change
  useEffect(() => {
    return () => {
      if (src) {
        // Handle legacy release for old electron-style URLs
        if (src.startsWith('media://') || (src.includes('127.0.0.1') && src.includes('id='))) {
          MediaAPI.releaseMediaUrl(src).catch(err => {
            console.warn('[MediaLifecycle] Failed to release legacy media URL:', err);
          });
        }

        // Handle object URLs
        if (src.startsWith('blob:')) {
          URL.revokeObjectURL(src);
          // console.log('[MediaLifecycle] Revoked object URL:', src);
        }
      }
    };
  }, [src]);
}
