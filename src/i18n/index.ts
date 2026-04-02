import { useEffect, useState } from 'react';
import { useSettingsStore } from '../stores/settingsStore';
import type { LanguageCode } from './constants';
import type { Translation } from './ja';
import { ja } from './ja';

export type { LanguageCode } from './constants';
export { VALID_LANGUAGE_CODES } from './constants';

export const LANGUAGE_OPTIONS: { code: LanguageCode; label: string }[] = [
  { code: 'ja', label: '日本語' },
  { code: 'en', label: 'English' },
  { code: 'zh-CN', label: '简体中文' },
  { code: 'zh-TW', label: '繁體中文' },
  { code: 'ko', label: '한국어' },
  { code: 'es', label: 'Español' },
  { code: 'de', label: 'Deutsch' },
  { code: 'fr', label: 'Français' },
  { code: 'pt-BR', label: 'Português (Brasil)' },
  { code: 'ru', label: 'Русский' },
  { code: 'uk', label: 'Українська' },
  { code: 'it', label: 'Italiano' },
  { code: 'vi', label: 'Tiếng Việt' },
  { code: 'nl', label: 'Nederlands' },
  { code: 'pl', label: 'Polski' },
  { code: 'tr', label: 'Türkçe' },
  { code: 'th', label: 'ไทย' },
  { code: 'id', label: 'Bahasa Indonesia' },
  { code: 'hi', label: 'हिन्दी' },
];

const translationCache: Partial<Record<LanguageCode, Translation>> = { ja };

async function loadTranslation(code: LanguageCode): Promise<Translation> {
  const cached = translationCache[code];
  if (cached) return cached;

  const mod = await (async () => {
    switch (code) {
      case 'en': return import('./en');
      case 'zh-CN': return import('./zh-CN');
      case 'zh-TW': return import('./zh-TW');
      case 'ko': return import('./ko');
      case 'es': return import('./es');
      case 'de': return import('./de');
      case 'fr': return import('./fr');
      case 'pt-BR': return import('./pt-BR');
      case 'ru': return import('./ru');
      case 'uk': return import('./uk');
      case 'it': return import('./it');
      case 'vi': return import('./vi');
      case 'nl': return import('./nl');
      case 'pl': return import('./pl');
      case 'tr': return import('./tr');
      case 'th': return import('./th');
      case 'id': return import('./id');
      case 'hi': return import('./hi');
      default: return Promise.resolve({ [code]: ja } as Record<string, Translation>);
    }
  })();

  const t = (mod as Record<string, Translation>)[code] ?? ja;
  translationCache[code] = t;
  return t;
}

export function useTranslation() {
  const language = useSettingsStore((s) => s.language) as LanguageCode;
  const [t_data, setTData] = useState<Translation>(() =>
    language === 'ja' ? ja : translationCache[language] ?? ja
  );

  useEffect(() => {
    if (language === 'ja') {
      setTData(ja);
      return;
    }
    if (translationCache[language]) {
      setTData(translationCache[language]!);
      return;
    }
    loadTranslation(language).then(setTData).catch(() => setTData(ja));
  }, [language]);

  const t = (path: string, data?: Record<string, unknown>): string => {
    const keys = path.split('.');
    let current: unknown = t_data;

    for (const key of keys) {
      if (current && typeof current === 'object' && key in current) {
        current = (current as Record<string, unknown>)[key];
      } else {
        let fb: unknown = ja;
        for (const fbKey of keys) {
          if (!fb || typeof fb !== 'object' || !(fbKey in (fb as object))) return path;
          fb = (fb as Record<string, unknown>)[fbKey];
        }
        current = fb;
        break;
      }
    }

    if (typeof current === 'string') {
      let res = current;
      if (data) {
        Object.keys(data).forEach((k) => {
          res = res.replace(`{${k}}`, String(data[k]));
        });
      }
      return res;
    }

    return path;
  };

  return { t, language };
}
