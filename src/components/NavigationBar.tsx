import { useState, useRef, memo } from 'react';
import { ArrowLeft, ArrowRight, CornerLeftUp, RefreshCw, ChevronDown, LayoutGrid, List, Eye, EyeOff, Settings, HelpCircle, BookMarked, History } from 'lucide-react';
import { useNavigationStore } from '../stores/navigationStore';
import { useLayoutStore, saveLayoutToStorage } from '../stores/layoutStore';
import { useShallow } from 'zustand/react/shallow';
import { HistoryDropdown } from './HistoryDropdown';
import styles from './NavigationBar.module.css';
import { useTranslation } from '../i18n';

interface NavigationBarProps {
    setShowSettings?: (v: boolean) => void;
    setShowHelp?: (v: boolean) => void;
}

export const NavigationBar = memo(({ setShowSettings, setShowHelp }: NavigationBarProps) => {
    const { t } = useTranslation();
    const goBack = useNavigationStore((s) => s.goBack);
    const goForward = useNavigationStore((s) => s.goForward);
    const goUp = useNavigationStore((s) => s.goUp);
    const refresh = useNavigationStore((s) => s.refresh);
    const canGoBack = useNavigationStore((s) => s.historyIndex > 0);
    const canGoForward = useNavigationStore((s) => s.historyIndex < s.history.length - 1);
    const canGoUp = useNavigationStore((s) => {
        const p = s.currentPath as string | null;
        if (!p) return false;
        if (p === 'pc' || p === 'network') return false;
        if (p.includes('!')) return true;
        return p.split(/[/\\]/).filter(Boolean).length > 1;
    });

    const { fileListViewMode, setFileListViewMode, showHoverPreview, toggleHoverPreview, showBookshelfPanel, toggleBookshelfPanel, showHistoryPanel, toggleHistoryPanel } = useLayoutStore(
        useShallow((s) => ({
            fileListViewMode: s.fileListViewMode,
            setFileListViewMode: s.setFileListViewMode,
            showHoverPreview: s.showHoverPreview,
            toggleHoverPreview: s.toggleHoverPreview,
            showBookshelfPanel: s.showBookshelfPanel,
            toggleBookshelfPanel: s.toggleBookshelfPanel,
            showHistoryPanel: s.showHistoryPanel,
            toggleHistoryPanel: s.toggleHistoryPanel,
        }))
    );

    const [backMenuOpen, setBackMenuOpen] = useState(false);
    const [forwardMenuOpen, setForwardMenuOpen] = useState(false);
    const backBtnRef = useRef<HTMLDivElement>(null);
    const forwardBtnRef = useRef<HTMLDivElement>(null);

    return (
        <div className={styles.navigationBar}>
            <div className={styles.navGroup}>
                <div className={styles.itemWithMenu} ref={backBtnRef}>
                    <button
                        className={styles.navBtn}
                        onClick={goBack}
                        disabled={!canGoBack}
                        title={`${t('navigation.back')} (Alt+←)`}
                    >
                        <ArrowLeft size={24} />
                        <span className={styles.navBtnText}>{t('navigation.back')}</span>
                    </button>
                    <button
                        className={styles.dropdownBtn}
                        title={t('navigation.history')}
                        onClick={() => setBackMenuOpen(!backMenuOpen)}
                    >
                        <ChevronDown size={18} />
                    </button>
                </div>

                <div className={styles.itemWithMenu} ref={forwardBtnRef}>
                    <button
                        className={styles.navBtn}
                        onClick={goForward}
                        disabled={!canGoForward}
                        title={`${t('navigation.forward')} (Alt+→)`}
                    >
                        <ArrowRight size={24} />
                    </button>
                    <button
                        className={styles.dropdownBtn}
                        title={t('navigation.history')}
                        onClick={() => setForwardMenuOpen(!forwardMenuOpen)}
                    >
                        <ChevronDown size={18} />
                    </button>
                </div>

                <button
                    className={styles.navBtn}
                    onClick={goUp}
                    disabled={!canGoUp}
                    title={`${t('navigation.up')} (Alt+↑)`}
                >
                    <CornerLeftUp size={24} />
                </button>

                <button
                    className={styles.navBtn}
                    onClick={refresh}
                    title={`${t('navigation.refresh')} (F5)`}
                >
                    <RefreshCw size={22} />
                </button>

                <button
                    className={`${styles.navBtn} ${showHoverPreview ? styles.active : ''}`}
                    onClick={() => {
                        toggleHoverPreview();
                        saveLayoutToStorage();
                    }}
                    title={showHoverPreview ? t('navigation.disableHoverPreview') : t('navigation.enableHoverPreview')}
                >
                    {showHoverPreview ? <Eye size={22} /> : <EyeOff size={22} />}
                </button>

                <div className={styles.sep} />

                <button
                    className={`${styles.navBtn} ${showBookshelfPanel ? styles.active : ''}`}
                    onClick={() => {
                        toggleBookshelfPanel();
                        saveLayoutToStorage();
                    }}
                    title={t('tree.bookshelf')}
                >
                    <BookMarked size={22} />
                </button>

                <button
                    className={`${styles.navBtn} ${showHistoryPanel ? styles.active : ''}`}
                    onClick={() => {
                        toggleHistoryPanel();
                        saveLayoutToStorage();
                    }}
                    title={t('navigation.historyPanel')}
                >
                    <History size={22} />
                </button>

                <div className={styles.sep} />

                <button
                    className={`${styles.navBtn} ${fileListViewMode === 'list' ? styles.active : ''}`}
                    onClick={() => setFileListViewMode('list')}
                    title={t('navigation.viewList')}
                >
                    <List size={22} />
                </button>
                <button
                    className={`${styles.navBtn} ${fileListViewMode === 'grid' ? styles.active : ''}`}
                    onClick={() => setFileListViewMode('grid')}
                    title={t('navigation.viewGrid')}
                >
                    <LayoutGrid size={22} />
                </button>

                <div className={styles.sep} />

                {setShowSettings && (
                    <button
                        className={styles.navBtn}
                        onClick={() => setShowSettings(true)}
                        title={t('navigation.settings')}
                    >
                        <Settings size={22} />
                    </button>
                )}

                {setShowHelp && (
                    <button
                        className={styles.navBtn}
                        onClick={() => setShowHelp(true)}
                        title={t('navigation.help')}
                    >
                        <HelpCircle size={22} />
                    </button>
                )}
            </div>

            {backMenuOpen && (
                <HistoryDropdown
                    direction="back"
                    onClose={() => setBackMenuOpen(false)}
                    anchorRect={backBtnRef.current?.getBoundingClientRect() || null}
                />
            )}
            {forwardMenuOpen && (
                <HistoryDropdown
                    direction="forward"
                    onClose={() => setForwardMenuOpen(false)}
                    anchorRect={forwardBtnRef.current?.getBoundingClientRect() || null}
                />
            )}
        </div>
    );
});
