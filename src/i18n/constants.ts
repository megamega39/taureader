export type LanguageCode =
  | 'ja'
  | 'en'
  | 'zh-CN'
  | 'zh-TW'
  | 'ko'
  | 'es'
  | 'de'
  | 'fr'
  | 'pt-BR'
  | 'ru'
  | 'uk'
  | 'it'
  | 'vi'
  | 'nl'
  | 'pl'
  | 'tr'
  | 'th'
  | 'id'
  | 'hi';

export const VALID_LANGUAGE_CODES = new Set<LanguageCode>([
  'ja', 'en', 'zh-CN', 'zh-TW', 'ko', 'es', 'de', 'fr', 'pt-BR', 'ru', 'uk', 'it', 'vi', 'nl', 'pl', 'tr', 'th', 'id', 'hi',
]);
