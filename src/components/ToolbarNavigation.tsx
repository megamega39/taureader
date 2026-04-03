import {
    ChevronsLeft,
    ChevronLeft,
    ChevronRight,
    ChevronsRight,
} from 'lucide-react';
import { memo } from 'react';
import { useMediaStore } from '../stores/mediaStore';
import { useShallow } from 'zustand/react/shallow';
import styles from './ViewerToolbar.module.css';
import { useTranslation } from '../i18n';

export const ToolbarNavigation = memo(function ToolbarNavigation() {
    const { t } = useTranslation();
    const { selectedIndex, total, goToFirst, goPrev, goNext, goToLast } = useMediaStore(
        useShallow((s) => ({
            selectedIndex: s.selectedIndex,
            total: s.imageEntries.length,
            goToFirst: s.goToFirst,
            goPrev: s.goPrev,
            goNext: s.goNext,
            goToLast: s.goToLast,
        }))
    );
    const pageText = total > 0 ? `${selectedIndex + 1} / ${total}` : '0 / 0';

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
});
