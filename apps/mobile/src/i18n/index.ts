import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './en'; import fr from './fr'; import ar from './ar';

export const LANGS = { en: 'English', fr: 'Français', ar: 'العربية' } as const;
export type Lang = keyof typeof LANGS;
export const isRtl = (l: string) => l === 'ar';

export function applyLang(l: Lang) {
  document.documentElement.lang = l;
  document.documentElement.dir = isRtl(l) ? 'rtl' : 'ltr';
  try { localStorage.setItem('lang', l); } catch { /* private mode */ }
}
export function initialLang(): Lang {
  try { const s = localStorage.getItem('lang'); if (s && s in LANGS) return s as Lang; } catch { /* ignore */ }
  const n = (navigator.language ?? 'fr').slice(0, 2);
  return (n in LANGS ? n : 'fr') as Lang;
}
i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, fr: { translation: fr }, ar: { translation: ar } },
  lng: initialLang(), fallbackLng: 'en', interpolation: { escapeValue: false },
});
i18n.on('languageChanged', (l) => applyLang(l as Lang));
export default i18n;
