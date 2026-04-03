import { useEffect, useLayoutEffect, memo, useRef, useMemo } from 'react';
import { useAppStore } from '../stores/appStore';
import { useNavigationStore } from '../stores/navigationStore';
import { useMediaStore } from '../stores/mediaStore';
import { useLayoutStore } from '../stores/layoutStore';
import { useSettingsStore } from '../stores/settingsStore';
import { useMediaPlayerStore } from '../stores/mediaPlayerStore';
import { ImageView } from './ImageView';
import { MediaVideo } from './MediaVideo';
import { MediaAudio } from './MediaAudio';
import styles from './MediaView.module.css';
import { useTranslation } from '../i18n';
import { useShallow } from 'zustand/react/shallow';
import { useMediaCacheStore } from '../stores/mediaCacheStore';
import { useMediaViewNavigation } from '../hooks/useMediaViewNavigation';
import { useImagePan } from '../hooks/useImagePan';
import { ChevronLeft, ChevronRight, ChevronUp, ChevronDown } from 'lucide-react';

export const MediaView = memo(() => {
  const { t } = useTranslation();

  const {
    mediaBlobUrl, mediaBlobUrls, mediaType, selectedPath, selectedPaths,
    selectedEntry, goPrevPage, goNextPage, goNext, nextEntry, prevEntry,
    loadMedia
  } = useMediaStore(
    useShallow((s) => ({
      mediaBlobUrl: s.mediaBlobUrl,
      mediaBlobUrls: s.mediaBlobUrls,
      mediaType: s.mediaType,
      selectedPath: s.selectedPath,
      selectedPaths: s.selectedPaths,
      selectedEntry: s.selectedEntry,
      goPrevPage: s.goPrevPage,
      goNextPage: s.goNextPage,
      goNext: s.goNext,
      nextEntry: s.nextEntry,
      prevEntry: s.prevEntry,
      loadMedia: s.loadMedia,
    }))
  );

  const { error, isLoading } = useAppStore(
    useShallow((s) => ({
      error: s.error,
      isLoading: s.isLoading,
    }))
  );

  const goBack = useNavigationStore((s) => s.goBack);

  const autoPlay = useSettingsStore((s) => s.autoPlay);
  const viewMode = useSettingsStore((s) => s.viewMode);
  const binding = useSettingsStore((s) => s.binding);
  const autoSpreadCover = useSettingsStore((s) => s.autoSpreadCover);

  const isPreviewFullscreen = useLayoutStore((s) => s.isPreviewFullscreen);
  const togglePreviewFullscreen = useLayoutStore((s) => s.togglePreviewFullscreen);
  const zoomLevel = useLayoutStore((s) => s.zoomLevel);

  const loopEnabled = useMediaPlayerStore((s) => s.loopEnabled);
  const toggleLoop = useMediaPlayerStore((s) => s.toggleLoop);
  const changePlaybackRate = useMediaPlayerStore((s) => s.changePlaybackRate);
  const resetPlaybackRate = useMediaPlayerStore((s) => s.resetPlaybackRate);
  const loadFromStorage = useMediaPlayerStore((s) => s.loadFromStorage);

  const setImageDimensions = useMediaCacheStore((s) => s.setImageDimensions);

  const entry = selectedEntry();
  const rawSrcs = mediaBlobUrls.length > 0 ? mediaBlobUrls : mediaBlobUrl ? [mediaBlobUrl] : [];
  const imagePaths = selectedPaths.length > 0 ? selectedPaths : [selectedPath ?? ''];
  const imageSrcs = rawSrcs.slice(0, imagePaths.length);
  const imageSrcsKey = useMemo(() => imageSrcs.join(','), [imageSrcs]);

  const containerRef = useRef<HTMLDivElement>(null!);
  const prevZoomRef = useRef(1);
  const prevScrollRef = useRef({ scrollLeft: 0, scrollTop: 0, clientWidth: 0, clientHeight: 0 });

  const { gestureDirection, gestureHandlers } = useMediaViewNavigation({
    goPrevPage, goNextPage, goNext, goBack, nextEntry, prevEntry,
    toggleLoop, changePlaybackRate, resetPlaybackRate, togglePreviewFullscreen,
    isPreviewFullscreen, error, isLoading, mediaType, containerRef
  });

  const { containerRef: imagePanRef, panHandlers } = useImagePan(
    zoomLevel,
    mediaType === 'image'
  );

  const getCenterScroll = (maxScroll: number) => maxScroll / 2;

  // ズーム時は中心を維持、画像変更時は中央に寄せる
  useLayoutEffect(() => {
    if (mediaType !== 'image' || zoomLevel <= 1) return;
    const el = imagePanRef.current;
    if (!el) return;

    const maxScrollLeft = el.scrollWidth - el.clientWidth;
    const maxScrollTop = el.scrollHeight - el.clientHeight;

    let didZoomMaintain = false;
    if (zoomLevel !== prevZoomRef.current) {
      const prevZoom = prevZoomRef.current;
      const { scrollLeft, scrollTop, clientWidth, clientHeight } = prevScrollRef.current;
      if (prevZoom > 1 && clientWidth > 0 && clientHeight > 0) {
        // ズーム変更: 現在の表示範囲の中心を維持
        const blockScale = (zoomLevel + 1) / (prevZoom + 1);
        const viewCenterX = scrollLeft + clientWidth / 2;
        const viewCenterY = scrollTop + clientHeight / 2;
        let newScrollLeft = viewCenterX * blockScale - el.clientWidth / 2;
        let newScrollTop = viewCenterY * blockScale - el.clientHeight / 2;
        newScrollLeft = Math.max(0, Math.min(maxScrollLeft, newScrollLeft));
        newScrollTop = Math.max(0, Math.min(maxScrollTop, newScrollTop));
        el.scrollLeft = newScrollLeft;
        el.scrollTop = newScrollTop;
        didZoomMaintain = true;
      } else {
        if (maxScrollLeft > 0) el.scrollLeft = getCenterScroll(maxScrollLeft);
        if (maxScrollTop > 0) el.scrollTop = getCenterScroll(maxScrollTop);
      }
      prevZoomRef.current = zoomLevel;
    } else {
      // 画像変更時: 中央に寄せる
      if (maxScrollLeft > 0) el.scrollLeft = getCenterScroll(maxScrollLeft);
      if (maxScrollTop > 0) el.scrollTop = getCenterScroll(maxScrollTop);
    }

    prevScrollRef.current = {
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop,
      clientWidth: el.clientWidth,
      clientHeight: el.clientHeight,
    };

    const t = setTimeout(() => {
      if (!el || didZoomMaintain) return;
      prevScrollRef.current = {
        scrollLeft: el.scrollLeft,
        scrollTop: el.scrollTop,
        clientWidth: el.clientWidth,
        clientHeight: el.clientHeight,
      };
      const mx = el.scrollWidth - el.clientWidth;
      const my = el.scrollHeight - el.clientHeight;
      if (zoomLevel !== prevZoomRef.current) return;
      if (mx > 0) el.scrollLeft = getCenterScroll(mx);
      if (my > 0) el.scrollTop = getCenterScroll(my);
    }, 150);
    return () => clearTimeout(t);
  }, [mediaType, zoomLevel, imageSrcsKey]);

  // ズーム1のときもprevZoomRefを同期（100%→拡大時の中央化のため）
  useLayoutEffect(() => {
    if (mediaType === 'image' && zoomLevel <= 1) {
      prevZoomRef.current = zoomLevel;
    }
  }, [mediaType, zoomLevel]);

  // パン（スクロール）時にprevScrollRefを更新し、ズーム時の中心維持を正確に
  useEffect(() => {
    if (mediaType !== 'image' || zoomLevel <= 1) return;
    const el = imagePanRef.current;
    if (!el) return;
    const onScroll = () => {
      prevScrollRef.current = {
        scrollLeft: el.scrollLeft,
        scrollTop: el.scrollTop,
        clientWidth: el.clientWidth,
        clientHeight: el.clientHeight,
      };
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [mediaType, zoomLevel]);

  useEffect(() => {
    loadFromStorage();
  }, [loadFromStorage]);


  // Reload media only when layout-affecting settings change (not on selectedPath change,
  // which is already handled by move() → loadMedia() in mediaStore).
  const prevSettingsRef = useRef({ viewMode, binding, autoSpreadCover });
  useEffect(() => {
    const prev = prevSettingsRef.current;
    const changed = prev.viewMode !== viewMode || prev.binding !== binding || prev.autoSpreadCover !== autoSpreadCover;
    prevSettingsRef.current = { viewMode, binding, autoSpreadCover };
    if (changed && mediaType === 'image' && selectedPath) {
      loadMedia(selectedPath);
    }
  }, [viewMode, binding, autoSpreadCover, loadMedia, mediaType, selectedPath]);

  const handleMediaEnded = () => {
    if (!loopEnabled && nextEntry()) goNext();
  };

  if (!entry) {
    return (
      <div
        className={`${styles.mediaView} ${styles.empty}`}
        onDoubleClick={togglePreviewFullscreen}
      />
    );
  }

  if (error) {
    return (
      <div
        className={`${styles.mediaView} ${styles.error}`}
        onDoubleClick={togglePreviewFullscreen}
      >
        <div className={styles.errorIcon}>⚠️</div>
        <div className={styles.errorMessage}>{typeof error === 'string' ? error : String(error)}</div>
        <div className={styles.errorActions}>
          <button className={styles.retryButton} onClick={() => selectedPath && loadMedia(selectedPath)}>{t('common.retry')}</button>
          <button className={styles.backButton} onClick={() => goBack()}>{t('common.back')}</button>
        </div>
      </div>
    );
  }

  if (isLoading && mediaType !== 'image' && autoPlay) {
    return (
      <div
        className={`${styles.mediaView} ${styles.loading}`}
        onDoubleClick={togglePreviewFullscreen}
      >
        <div className={styles.spinner} />
      </div>
    );
  }

  const mergedHandlers =
    mediaType === 'image'
      ? {
          ...gestureHandlers,
          onMouseDown: (e: React.MouseEvent) => {
            gestureHandlers.onMouseDown?.(e);
            panHandlers.onMouseDown(e);
          },
        }
      : gestureHandlers;

  return (
    <div
      className={`${styles.mediaView} ${!entry ? styles.empty : styles[`mediaView--${mediaType}`] || ''} ${mediaType ? `media-view--${mediaType}` : ''}`}
      ref={containerRef}
      onDoubleClick={togglePreviewFullscreen}
      {...mergedHandlers}
    >
      {gestureDirection && (
        <div className={styles.gestureOverlay}>
          {gestureDirection === 'left' && <ChevronLeft size={64} />}
          {gestureDirection === 'right' && <ChevronRight size={64} />}
          {gestureDirection === 'up' && <ChevronUp size={64} />}
          {gestureDirection === 'down' && <ChevronDown size={64} />}
        </div>
      )}
      {!entry || !mediaType ? (
        <div className={styles.placeholder} />
      ) : mediaType === 'audio' ? (
        <MediaAudio
          key={mediaBlobUrl}
          src={mediaBlobUrl ?? ''}
          autoPlay={autoPlay}
          loop={loopEnabled}
          onEnded={handleMediaEnded}
        />
      ) : mediaType === 'video' ? (
        <MediaVideo
          key={mediaBlobUrl}
          src={mediaBlobUrl ?? ''}
          filePath={selectedPath ? String(selectedPath) : undefined}
          autoPlay={autoPlay}
          loop={loopEnabled}
          onEnded={handleMediaEnded}
        />
      ) : (
        <div
          ref={imagePanRef}
          className={`${styles.mediaImageWrap} ${zoomLevel > 1 ? styles.mediaImageWrapPannable : ''}`}
          style={{
            position: 'absolute',
            inset: 0,
            overflow: zoomLevel !== 1 ? 'auto' : 'hidden',
            display: zoomLevel > 1 ? 'block' : 'flex',
            alignItems: zoomLevel > 1 ? undefined : 'center',
            justifyContent: zoomLevel > 1 ? undefined : 'center',
          }}
        >
          {zoomLevel > 1 ? (
            /* 拡大時: transform scaleで確実に倍率を適用、中央配置 */
            (() => {
              const extra = 100;
              const total = 100 * zoomLevel + extra;
              const basePct = (100 / total) * 100;
              const marginPct = (100 - basePct) / 2;
              return (
                <div
                  style={{
                    width: `${total}%`,
                    height: `${total}%`,
                    minWidth: '100%',
                    minHeight: '100%',
                  }}
                >
                  <div
                    style={{
                      width: `${basePct}%`,
                      height: `${basePct}%`,
                      marginLeft: `${marginPct}%`,
                      marginTop: `${marginPct}%`,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      transform: `scale(${zoomLevel})`,
                      transformOrigin: 'center center',
                    }}
                  >
                    <ImageView
                      srcs={imageSrcs}
                      alt={entry.name}
                      paths={imagePaths}
                      onDimensions={(path, w, h) => setImageDimensions(path, { w, h })}
                    />
                  </div>
                </div>
              );
            })()
          ) : (
            /* 100%以下: flexで中央表示 */
            <div
              style={{
                width: `${100 * zoomLevel}%`,
                height: `${100 * zoomLevel}%`,
                flexShrink: 0,
                minWidth: zoomLevel < 1 ? undefined : '100%',
                minHeight: zoomLevel < 1 ? undefined : '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
            <ImageView
              srcs={imageSrcs}
              alt={entry.name}
              paths={imagePaths}
              onDimensions={(path, w, h) => setImageDimensions(path, { w, h })}
            />
            </div>
          )}
        </div>
      )}
    </div>
  );
});
