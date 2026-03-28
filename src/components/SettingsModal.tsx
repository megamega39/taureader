import { useState } from 'react';
import { useNavigationStore } from '../stores/navigationStore';
import { useSettingsStore } from '../stores/settingsStore';
import { ShortcutSettings } from './ShortcutSettings';
import { useTranslation, LANGUAGE_OPTIONS, VALID_LANGUAGE_CODES } from '../i18n';
import type { LanguageCode } from '../i18n';

interface Props {
    onClose: () => void;
}

type Tab = 'general' | 'shortcuts';

export function SettingsModal({ onClose }: Props) {
    const { t } = useTranslation();
    const [activeTab, setActiveTab] = useState<Tab>('general');

    const settings = useSettingsStore();
    const { currentPath, loadDirectory } = useNavigationStore();

    const [localRecursive, setLocalRecursive] = useState(settings.recursiveMedia);
    const [localWrap, setLocalWrap] = useState(settings.wrapNavigation);
    const [localLanguage, setLocalLanguage] = useState(
        (VALID_LANGUAGE_CODES.has(settings.language as LanguageCode) ? settings.language : 'ja') as LanguageCode
    );
    const [localAutoSpreadCover, setLocalAutoSpreadCover] = useState(settings.autoSpreadCover);
    const [localViewMode, setLocalViewMode] = useState(settings.viewMode);
    const [localBinding, setLocalBinding] = useState(settings.binding);
    const [localScaleMode, setLocalScaleMode] = useState(settings.scaleMode);
    const [localAutoPlay, setLocalAutoPlay] = useState(settings.autoPlay);
    const [localGridSize, setLocalGridSize] = useState(settings.gridThumbnailSize);
    const [localHoverSize, setLocalHoverSize] = useState(settings.hoverPreviewSize);
    const [localSidebarFontSize, setLocalSidebarFontSize] = useState(settings.sidebarFontSize);

    const handleApply = () => {
        settings.setWrapNavigation(localWrap);
        settings.setLanguage(localLanguage);
        settings.setAutoSpreadCover(localAutoSpreadCover);
        settings.setViewMode(localViewMode);
        settings.setBinding(localBinding);
        settings.setScaleMode(localScaleMode);
        settings.setAutoPlay(localAutoPlay);

        const oldRecursive = settings.recursiveMedia;
        settings.setRecursiveMedia(localRecursive);
        settings.setGridThumbnailSize(localGridSize);
        settings.setHoverPreviewSize(localHoverSize);
        settings.setSidebarFontSize(localSidebarFontSize);

        if (localRecursive !== oldRecursive && currentPath) {
            loadDirectory(currentPath, { pushHistory: false });
        }
        onClose();
    };

    return (
        <div className="settings-overlay" onClick={onClose}>
            <div className="settings-modal" onClick={(e) => e.stopPropagation()}>
                <div className="settings-header">
                    <span className="settings-title">{t('settings.title')}</span>
                    <button className="settings-close-btn" onClick={onClose} title={t('common.close')}>✕</button>
                </div>

                <div className="settings-tabs">
                    <button
                        className={`settings-tab-btn ${activeTab === 'general' ? 'active' : ''}`}
                        onClick={() => setActiveTab('general')}
                    >
                        {t('settings.general')}
                    </button>
                    <button
                        className={`settings-tab-btn ${activeTab === 'shortcuts' ? 'active' : ''}`}
                        onClick={() => setActiveTab('shortcuts')}
                    >
                        {t('settings.shortcuts')}
                    </button>
                </div>

                <div className="settings-body">
                    {activeTab === 'general' ? (
                        <>
                            {/* 表示言語 */}
                            <section className="settings-section">
                                <h3 className="settings-section-title">{t('settings.language')}</h3>
                                <div className="settings-field">
                                    <select
                                        className="settings-select"
                                        value={localLanguage}
                                        onChange={(e) => setLocalLanguage(e.target.value as LanguageCode)}
                                    >
                                        {LANGUAGE_OPTIONS.map((opt) => (
                                            <option key={opt.code} value={opt.code}>
                                                {opt.label}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            </section>

                            {/* ナビゲーション */}
                            <section className="settings-section">
                                <h3 className="settings-section-title">{t('settings.navigation')}</h3>
                                <label className="settings-toggle">
                                    <input
                                        type="checkbox"
                                        checked={localWrap}
                                        onChange={(e) => setLocalWrap(e.target.checked)}
                                    />
                                    <span>{t('settings.wrapLoop')}</span>
                                </label>
                                <label className="settings-toggle">
                                    <input
                                        type="checkbox"
                                        checked={localAutoSpreadCover}
                                        onChange={(e) => setLocalAutoSpreadCover(e.target.checked)}
                                    />
                                    <span>{t('settings.autoSpreadCover')}</span>
                                </label>
                            </section>

                            {/* 表示設定 */}
                            <section className="settings-section">
                                <h3 className="settings-section-title">{t('settings.display')}</h3>
                                <div className="settings-field">
                                    <label className="settings-label">{t('settings.viewMode')}</label>
                                    <select
                                        className="settings-select"
                                        value={localViewMode}
                                        onChange={(e) => setLocalViewMode(e.target.value as any)}
                                    >
                                        <option value="single">{t('settings.viewModeSingle')}</option>
                                        <option value="spread">{t('settings.viewModeSpread')}</option>
                                        <option value="auto">{t('settings.viewModeAuto')}</option>
                                    </select>
                                </div>
                                <div className="settings-field">
                                    <label className="settings-label">{t('settings.binding')}</label>
                                    <select
                                        className="settings-select"
                                        value={localBinding}
                                        onChange={(e) => setLocalBinding(e.target.value as any)}
                                    >
                                        <option value="rtl">{t('settings.bindingRTL')}</option>
                                        <option value="ltr">{t('settings.bindingLTR')}</option>
                                    </select>
                                </div>
                                <div className="settings-field">
                                    <label className="settings-label">{t('settings.scaleMode')}</label>
                                    <select
                                        className="settings-select"
                                        value={localScaleMode}
                                        onChange={(e) => setLocalScaleMode(e.target.value as any)}
                                    >
                                        <option value="fit-window">{t('settings.scaleFitWindow')}</option>
                                        <option value="fit-width">{t('settings.scaleFitWidth')}</option>
                                        <option value="fit-height">{t('settings.scaleFitHeight')}</option>
                                        <option value="original">{t('settings.scaleOriginal')}</option>
                                    </select>
                                </div>
                            </section>

                            {/* ファイル読み込み */}
                            <section className="settings-section">
                                <h3 className="settings-section-title">{t('settings.fileLoading')}</h3>
                                <label className="settings-toggle">
                                    <input
                                        type="checkbox"
                                        checked={localRecursive}
                                        onChange={(e) => setLocalRecursive(e.target.checked)}
                                    />
                                    <span>{t('settings.recursive')}</span>
                                </label>
                                <label className="settings-toggle">
                                    <input
                                        type="checkbox"
                                        checked={localAutoPlay}
                                        onChange={(e) => setLocalAutoPlay(e.target.checked)}
                                    />
                                    <span>{t('settings.autoPlay')}</span>
                                </label>
                            </section>

                            {/* サイドバー表示 */}
                            <section className="settings-section">
                                <h3 className="settings-section-title">{t('settings.sidebarView')}</h3>
                                <div className="settings-field">
                                    <label className="settings-label">{t('settings.sidebarFontSize')}</label>
                                    <div className="settings-slider-row">
                                        <input
                                            type="range"
                                            min={10}
                                            max={18}
                                            step={1}
                                            value={localSidebarFontSize}
                                            onChange={(e) => setLocalSidebarFontSize(parseInt(e.target.value))}
                                            className="settings-slider"
                                        />
                                        <span className="settings-slider-val">{localSidebarFontSize}px</span>
                                    </div>
                                </div>
                            </section>

                            {/* グリッド表示設定 */}
                            <section className="settings-section">
                                <h3 className="settings-section-title">{t('settings.gridView')}</h3>
                                <div className="settings-field">
                                    <label className="settings-label">{t('settings.gridSize')}</label>
                                    <div className="settings-slider-row">
                                        <input
                                            type="range"
                                            min={80}
                                            max={500}
                                            step={10}
                                            value={localGridSize}
                                            onChange={(e) => setLocalGridSize(parseInt(e.target.value))}
                                            className="settings-slider"
                                        />
                                        <span className="settings-slider-val">{localGridSize}px</span>
                                    </div>
                                </div>
                                <div className="settings-field">
                                    <label className="settings-label">{t('settings.hoverSize')}</label>
                                    <div className="settings-slider-row">
                                        <input
                                            type="range"
                                            min={160}
                                            max={500}
                                            step={20}
                                            value={localHoverSize}
                                            onChange={(e) => setLocalHoverSize(parseInt(e.target.value))}
                                            className="settings-slider"
                                        />
                                        <span className="settings-slider-val">{localHoverSize}px</span>
                                    </div>
                                </div>
                            </section>
                        </>
                    ) : (
                        <ShortcutSettings />
                    )}
                </div>

                <div className="settings-footer">
                    <button className="settings-btn settings-btn--cancel" onClick={onClose}>{t('common.cancel')}</button>
                    {activeTab === 'general' && (
                        <button className="settings-btn settings-btn--apply" onClick={handleApply}>{t('common.apply')}</button>
                    )}
                    {activeTab !== 'general' && (
                        <button className="settings-btn settings-btn--apply" onClick={onClose}>{t('common.close')}</button>
                    )}
                </div>
            </div>
        </div>
    );
}
