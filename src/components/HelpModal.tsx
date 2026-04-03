import { useState } from 'react';
import styles from './HelpModal.module.css';
import { useTranslation } from '../i18n';
import { openUrl } from '@tauri-apps/plugin-opener';
import packageJson from '../../package.json';

interface Props {
  onClose: () => void;
}

type Tab = 'basics' | 'shortcuts' | 'features' | 'about';

export function HelpModal({ onClose }: Props) {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<Tab>('basics');

  const renderBasics = () => (
    <div className={styles.helpContent}>
      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>{t('help.basics.mouse')}</h3>
        <ul className={styles.list}>
          <li><strong>{t('help.basics.clickLabel')}</strong>: {t('help.basics.click')}</li>
          <li><strong>{t('help.basics.doubleClickLabel')}</strong>: {t('help.basics.doubleClick')}</li>
          <li><strong>{t('help.basics.rightClickLabel')}</strong>: {t('help.basics.rightClick')}</li>
          <li><strong>{t('help.basics.wheelLabel')}</strong>: {t('help.basics.wheel')}</li>
        </ul>
      </section>
      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>{t('help.basics.gesturesTitle')}</h3>
        <p className={styles.description}>{t('help.basics.gesturesDesc')}</p>
        <ul className={styles.list}>
          <li>{t('help.basics.gestureLeft')}</li>
          <li>{t('help.basics.gestureRight')}</li>
          <li>{t('help.basics.gestureUp')}</li>
          <li>{t('help.basics.gestureDown')}</li>
        </ul>
      </section>
      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>{t('help.basics.navTitle')}</h3>
        <p>{t('help.basics.navDesc')}</p>
      </section>
    </div>
  );

  const renderShortcuts = () => (
    <div className={styles.helpContent}>
      <p className={styles.shortcutNote}>{t('help.shortcuts.note')}</p>

      <h4 className={styles.shortcutCategory}>{t('help.shortcuts.navCategory')}</h4>
      <div className={styles.shortcutGrid}>
        <div className={styles.shortcutItem}><kbd>Space</kbd> / <kbd>Backspace</kbd><span>{t('help.shortcuts.pagePrevNext')}</span></div>
        <div className={styles.shortcutItem}><kbd>←</kbd> / <kbd>→</kbd><span>{t('help.shortcuts.prevNext')}</span></div>
        <div className={styles.shortcutItem}><kbd>Home</kbd> / <kbd>End</kbd><span>{t('help.shortcuts.firstLast')}</span></div>
        <div className={styles.shortcutItem}><kbd>PageUp</kbd> / <kbd>PageDown</kbd><span>{t('help.shortcuts.prevNextFolder')}</span></div>
        <div className={styles.shortcutItem}><kbd>Alt</kbd>+<kbd>←</kbd> / <kbd>→</kbd><span>{t('help.shortcuts.history')}</span></div>
        <div className={styles.shortcutItem}><kbd>Alt</kbd>+<kbd>↑</kbd><span>{t('help.shortcuts.upDir')}</span></div>
      </div>

      <h4 className={styles.shortcutCategory}>{t('help.shortcuts.viewCategory')}</h4>
      <div className={styles.shortcutGrid}>
        <div className={styles.shortcutItem}><kbd>1</kbd> / <kbd>2</kbd> / <kbd>3</kbd><span>{t('help.shortcuts.viewModes')}</span></div>
        <div className={styles.shortcutItem}><kbd>V</kbd><span>{t('help.shortcuts.viewModeToggle')}</span></div>
        <div className={styles.shortcutItem}><kbd>F</kbd> / <kbd>F11</kbd><span>{t('help.shortcuts.fullscreen')}</span></div>
        <div className={styles.shortcutItem}><kbd>+</kbd> / <kbd>Ctrl</kbd>+<kbd>↑</kbd><span>{t('help.shortcuts.zoomIn')}</span></div>
        <div className={styles.shortcutItem}><kbd>-</kbd> / <kbd>Ctrl</kbd>+<kbd>↓</kbd><span>{t('help.shortcuts.zoomOut')}</span></div>
        <div className={styles.shortcutItem}><kbd>0</kbd><span>{t('help.shortcuts.zoomReset')}</span></div>
        <div className={styles.shortcutItem}><kbd>W</kbd><span>{t('help.shortcuts.zoomFit')}</span></div>
        <div className={styles.shortcutItem}><kbd>B</kbd><span>{t('help.shortcuts.binding')}</span></div>
        <div className={styles.shortcutItem}><kbd>L</kbd> / <kbd>R</kbd><span>{t('help.shortcuts.bindingLR')}</span></div>
        <div className={styles.shortcutItem}><kbd>C</kbd><span>{t('help.shortcuts.toggleCatalog')}</span></div>
        <div className={styles.shortcutItem}><kbd>F5</kbd><span>{t('help.shortcuts.refresh')}</span></div>
        <div className={styles.shortcutItem}><kbd>Ctrl</kbd>+<kbd>C</kbd><span>{t('help.shortcuts.copyImage')}</span></div>
        <div className={styles.shortcutItem}><kbd>Ctrl</kbd>+<kbd>R</kbd><span>{t('help.shortcuts.rotateCW')}</span></div>
        <div className={styles.shortcutItem}><kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>R</kbd><span>{t('help.shortcuts.rotateCCW')}</span></div>
        <div className={styles.shortcutItem}><kbd>End</kbd><span>{t('help.shortcuts.toggleExpandFolder')}</span></div>
      </div>

      <h4 className={styles.shortcutCategory}>{t('help.shortcuts.fileCategory')}</h4>
      <div className={styles.shortcutGrid}>
        <div className={styles.shortcutItem}><kbd>F2</kbd><span>{t('help.shortcuts.rename')}</span></div>
        <div className={styles.shortcutItem}><kbd>Del</kbd><span>{t('help.shortcuts.deleteFile')}</span></div>
      </div>

      <h4 className={styles.shortcutCategory}>{t('help.shortcuts.otherCategory')}</h4>
      <div className={styles.shortcutGrid}>
        <div className={styles.shortcutItem}><kbd>F1</kbd><span>{t('help.shortcuts.help')}</span></div>
      </div>
    </div>
  );

  const renderFeatures = () => (
    <div className={styles.helpContent}>
      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>{t('help.features.filterTitle')}</h3>
        <p>{t('help.features.filterDesc')}</p>
      </section>
      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>{t('help.features.archiveTitle')}</h3>
        <p>{t('help.features.archiveDesc')}</p>
      </section>
      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>{t('help.features.bookshelfTitle')}</h3>
        <p>{t('help.features.bookshelfDesc')}</p>
      </section>
      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>{t('help.features.videoTitle')}</h3>
        <p>{t('help.features.videoDesc')}</p>
      </section>
      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>{t('help.features.hoverPreviewTitle')}</h3>
        <p>{t('help.features.hoverPreviewDesc')}</p>
      </section>
    </div>
  );

  const renderAbout = () => (
    <div className={styles.aboutContent}>
      <img src="/tauri.svg" alt="TauReader" className={styles.aboutIcon} />
      <h2 className={styles.aboutAppName}>TauReader</h2>
      <p className={styles.aboutVersion}>v{packageJson.version}</p>
      <p className={styles.aboutDesc}>{t('help.about.description')}</p>
      <table className={styles.aboutTable}>
        <tbody>
          <tr><th>{t('help.about.techStack')}</th><td>Tauri + React + Vite</td></tr>
          <tr><th>{t('help.about.author')}</th><td>shimao</td></tr>
          <tr><th>{t('help.about.license')}</th><td>MIT License</td></tr>
          <tr>
            <th>GitHub</th>
            <td>
              <a
                className={styles.aboutLink}
                onClick={(e) => { e.preventDefault(); openUrl('https://github.com/megamega39/taureader'); }}
                href="#"
              >
                megamega39/taureader
              </a>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );

  return (
    <div className={styles.overlay} onClick={onClose}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        <div className={styles.header}>
          <span className={styles.title}>{t('help.title')}</span>
          <button className={styles.closeBtn} onClick={onClose}>✕</button>
        </div>

        <div className={styles.tabs}>
          <button
            className={`${styles.tabBtn} ${activeTab === 'basics' ? styles.active : ''}`}
            onClick={() => setActiveTab('basics')}
          >
            {t('help.tabs.basics')}
          </button>
          <button
            className={`${styles.tabBtn} ${activeTab === 'shortcuts' ? styles.active : ''}`}
            onClick={() => setActiveTab('shortcuts')}
          >
            {t('help.tabs.shortcuts')}
          </button>
          <button
            className={`${styles.tabBtn} ${activeTab === 'features' ? styles.active : ''}`}
            onClick={() => setActiveTab('features')}
          >
            {t('help.tabs.features')}
          </button>
          <button
            className={`${styles.tabBtn} ${activeTab === 'about' ? styles.active : ''}`}
            onClick={() => setActiveTab('about')}
          >
            {t('help.tabs.about')}
          </button>
        </div>

        <div className={styles.body}>
          {activeTab === 'basics' && renderBasics()}
          {activeTab === 'shortcuts' && renderShortcuts()}
          {activeTab === 'features' && renderFeatures()}
          {activeTab === 'about' && renderAbout()}
        </div>

        <div className={styles.footer}>
          <button className={styles.okBtn} onClick={onClose}>{t('common.close')}</button>
        </div>
      </div>
    </div>
  );
}
