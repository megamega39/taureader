import {
    Maximize,
    StretchHorizontal,
    StretchVertical,
    Maximize2,
    BookOpen,
    Book,
    Wand2,
    ArrowLeft,
    ArrowRight,
    ZoomIn,
    ZoomOut,
} from 'lucide-react';
import { useSettingsStore } from '../stores/settingsStore';
import { useLayoutStore } from '../stores/layoutStore';
import { useMediaStore } from '../stores/mediaStore';
import { useShallow } from 'zustand/react/shallow';
import styles from './ViewerToolbar.module.css';
import { useTranslation } from '../i18n';

export function ToolbarLayout() {
    const { t } = useTranslation();
    const { scaleMode, setScaleMode, viewMode, setViewMode, binding, setBinding } = useSettingsStore(
        useShallow((s) => ({
            scaleMode: s.scaleMode,
            setScaleMode: s.setScaleMode,
            viewMode: s.viewMode,
            setViewMode: s.setViewMode,
            binding: s.binding,
            setBinding: s.setBinding,
        }))
    );
    const zoomIn = useLayoutStore((s) => s.zoomIn);
    const zoomOut = useLayoutStore((s) => s.zoomOut);
    const zoomReset = useLayoutStore((s) => s.zoomReset);
    const zoomLevel = useLayoutStore((s) => s.zoomLevel);
    const mediaType = useMediaStore((s) => s.mediaType);
    const showZoom = mediaType !== 'video' && mediaType !== 'audio';
    const showImageLayout = mediaType === 'image';
    return (
        <div className={`${styles.btnGroup} ${styles.right}`}>
            {showImageLayout && (
            <>
            {/* スケーリング */}
            <button
                onClick={() => setScaleMode('fit-window')}
                title={t('statusBar.scaleFitWindow')}
                className={`${styles.btn} ${scaleMode === 'fit-window' ? styles.btnActive : ''}`}
            >
                <Maximize size={18} />
            </button>
            <button
                onClick={() => setScaleMode('fit-width')}
                title={t('statusBar.scaleFitWidth')}
                className={`${styles.btn} ${scaleMode === 'fit-width' ? styles.btnActive : ''}`}
            >
                <StretchHorizontal size={18} />
            </button>
            <button
                onClick={() => setScaleMode('fit-height')}
                title={t('statusBar.scaleFitHeight')}
                className={`${styles.btn} ${scaleMode === 'fit-height' ? styles.btnActive : ''}`}
            >
                <StretchVertical size={18} />
            </button>
            <button
                onClick={() => setScaleMode('original')}
                title={t('statusBar.scaleOriginal')}
                className={`${styles.btn} ${scaleMode === 'original' ? styles.btnActive : ''}`}
            >
                <Maximize2 size={18} />
            </button>

            {showZoom && (
                <>
                    <div className={styles.sep} />
                    <button onClick={zoomIn} title={t('shortcuts.zoomIn')} className={styles.btn}>
                        <ZoomIn size={18} />
                    </button>
                    <button onClick={zoomOut} title={t('shortcuts.zoomOut')} className={styles.btn}>
                        <ZoomOut size={18} />
                    </button>
                    <button
                        onClick={zoomReset}
                        title={t('shortcuts.zoomReset')}
                        className={`${styles.btn} ${styles.btnSm} ${styles.btnZoomLevel} ${zoomLevel === 1 ? styles.btnActive : ''}`}
                    >
                        {Math.round(zoomLevel * 100)}%
                    </button>
                    <div className={styles.sep} />
                </>
            )}

            {/* 綴じ方向 */}
            <button
                onClick={() => setBinding(binding === 'rtl' ? 'ltr' : 'rtl')}
                title={binding === 'rtl' ? t('toolbar.bindingLTR') : t('toolbar.bindingRTL')}
                className={styles.btn}
            >
                {binding === 'rtl' ? <ArrowLeft size={18} /> : <ArrowRight size={18} />}
            </button>

            <div className={styles.sep} />

            {/* モード切り替え */}
            <button
                onClick={() => setViewMode('auto')}
                title={t('toolbar.scaleAuto')}
                className={`${styles.btn} ${viewMode === 'auto' ? styles.btnActive : ''}`}
            >
                <Wand2 size={18} />
            </button>

            <button
                onClick={() => setViewMode('single')}
                title={t('toolbar.scaleSingle')}
                className={`${styles.btn} ${viewMode === 'single' ? styles.btnActive : ''}`}
            >
                <Book size={18} />
            </button>
            <button
                onClick={() => setViewMode('spread')}
                title={t('toolbar.scaleSpread')}
                className={`${styles.btn} ${viewMode === 'spread' ? styles.btnActive : ''}`}
            >
                <BookOpen size={18} />
            </button>
            </>
            )}
        </div>
    );
}
