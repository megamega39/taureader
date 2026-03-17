import { useState } from 'react';
import { useSettingsStore } from '../stores/settingsStore';

export function useTemporarySettings() {
  const settings = useSettingsStore();
  const [temp, setTemp] = useState({
    viewMode: settings.viewMode,
    binding: settings.binding,
    autoThreshold: settings.autoThreshold,
    recursiveMedia: settings.recursiveMedia,
    wrapNavigation: settings.wrapNavigation,
    autoPlay: settings.autoPlay,
    language: settings.language,
    autoSpreadCover: settings.autoSpreadCover,
    gridThumbnailSize: settings.gridThumbnailSize,
    hoverPreviewSize: settings.hoverPreviewSize,
  });

  const update = (patch: Partial<typeof temp>) => setTemp(prev => ({ ...prev, ...patch }));

  const apply = () => {
    settings.setViewMode(temp.viewMode);
    settings.setBinding(temp.binding);
    settings.setAutoThreshold(temp.autoThreshold);
    settings.setRecursiveMedia(temp.recursiveMedia);
    settings.setWrapNavigation(temp.wrapNavigation);
    settings.setAutoPlay(temp.autoPlay);
    settings.setLanguage(temp.language as any);
    settings.setAutoSpreadCover(temp.autoSpreadCover);
    settings.setGridThumbnailSize(temp.gridThumbnailSize);
    settings.setHoverPreviewSize(temp.hoverPreviewSize);
  };

  return { temp, update, apply, original: settings };
}
