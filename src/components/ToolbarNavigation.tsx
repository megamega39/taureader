import {
    ChevronsLeft,
    ChevronLeft,
    ChevronRight,
    ChevronsRight,
} from 'lucide-react';
import { useMediaStore } from '../stores/mediaStore';
import styles from './ViewerToolbar.module.css';
import { useTranslation } from '../i18n';

export function ToolbarNavigation() {
    const { t } = useTranslation();
    const imageEntries = useMediaStore((s) => s.imageEntries);
    const selectedPath = useMediaStore((s) => s.selectedPath);
    const goToFirst = useMediaStore((s) => s.goToFirst);
    const goPrev = useMediaStore((s) => s.goPrev);
    const goNext = useMediaStore((s) => s.goNext);
    const goToLast = useMediaStore((s) => s.goToLast);

    const currentIndex = imageEntries.findIndex(e => e.path === selectedPath);
    const total = imageEntries.length;
    const pageText = total > 0 ? `${currentIndex + 1} / ${total}` : '0 / 0';

    return (
        <div className={`${styles.btnGroup} ${styles.left}`}>
            <button onClick={goToFirst} title={t('toolbar.firstPage')} className={styles.btn}>
                <ChevronsLeft size={18} />
            </button>
            <button onClick={goPrev} title={t('toolbar.prevPage')} className={styles.btn}>
                <ChevronLeft size={18} />
            </button>

            <div className={styles.pos}>
                {pageText}
            </div>

            <button onClick={goNext} title={t('toolbar.nextPage')} className={styles.btn}>
                <ChevronRight size={18} />
            </button>
            <button onClick={goToLast} title={t('toolbar.lastPage')} className={styles.btn}>
                <ChevronsRight size={18} />
            </button>
        </div>
    );
}
