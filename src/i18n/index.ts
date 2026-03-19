import { useSettingsStore } from '../stores/settingsStore';
import type { LanguageCode } from './constants';
import { ja, Translation } from './ja';
import { en } from './en';
import { zhCN } from './zh-CN';
import { zhTW } from './zh-TW';
import { ko } from './ko';
import { es } from './es';
import { de } from './de';
import { fr } from './fr';
import { ptBR } from './pt-BR';
import { ru } from './ru';
import { uk } from './uk';
import { it } from './it';
import { vi } from './vi';
import { nl } from './nl';
import { pl } from './pl';
import { tr } from './tr';
import { th } from './th';
import { id } from './id';
import { hi } from './hi';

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

const translations: Record<LanguageCode, Translation> = {
  ja,
  en,
  'zh-CN': zhCN,
  'zh-TW': zhTW,
  ko,
  es,
  de,
  fr,
  'pt-BR': ptBR,
  ru,
  uk,
  it,
  vi,
  nl,
  pl,
  tr,
  th,
  id,
  hi,
};

export function useTranslation() {
  const language = useSettingsStore((s) => s.language) as LanguageCode;
  const t_data = translations[language] || ja;

  /**
   * Simple translation helper.
   * Usage: t('settings.title')
   * With data: t('contextMenu.openWith', { name: 'App' })
   */
  const t = (path: string, data?: any): string => {
    const keys = path.split('.');
    let current: any = t_data;

    for (const key of keys) {
      if (current[key] === undefined) {
        // Fallback to Japanese if key missing in current language
        let fb: any = ja;
        for (const fbKey of keys) {
          if (fb[fbKey] === undefined) return path;
          fb = fb[fbKey];
        }
        current = fb;
        break;
      }
      current = current[key];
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
