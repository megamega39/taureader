import { memo, lazy, Suspense } from 'react';
import { NavigationBar } from '../NavigationBar';
import { AddressBar } from '../AddressBar';
import styles from '../../App.module.css';

const SettingsModal = lazy(() => import('../SettingsModal').then((m) => ({ default: m.SettingsModal })));
const HelpModal = lazy(() => import('../HelpModal').then((m) => ({ default: m.HelpModal })));

interface AppHeaderProps {
  showSettings: boolean;
  setShowSettings: (v: boolean) => void;
  showHelp: boolean;
  setShowHelp: (v: boolean) => void;
}

export const AppHeader = memo(({ showSettings, setShowSettings, showHelp, setShowHelp }: AppHeaderProps) => {
  return (
    <div className={styles.appHeaderArea}>
      <NavigationBar 
        setShowSettings={setShowSettings}
        setShowHelp={setShowHelp}
      />
      {showSettings && (
        <Suspense fallback={null}>
          <SettingsModal onClose={() => setShowSettings(false)} />
        </Suspense>
      )}
      {showHelp && (
        <Suspense fallback={null}>
          <HelpModal onClose={() => setShowHelp(false)} />
        </Suspense>
      )}
      <AddressBar />
    </div>
  );
});

AppHeader.displayName = 'AppHeader';
