import { useTranslation } from 'react-i18next';
import { LANGS, type Lang } from '../i18n';

export function LangSwitch({ dark = false }: { dark?: boolean }) {
  const { i18n, t } = useTranslation();
  return (
    <div role="group" aria-label={t('common.language')} className={`flex rounded-full p-1 ${dark ? 'bg-white/10' : 'bg-mint'}`}>
      {(Object.keys(LANGS) as Lang[]).map((l) => (
        <button key={l} onClick={() => i18n.changeLanguage(l)} aria-pressed={i18n.language === l} lang={l}
          className={`min-h-9 min-w-10 rounded-full px-3 text-xs font-semibold ${i18n.language === l ? 'bg-white text-forest' : dark ? 'text-mint' : 'text-forest'}`}>{l.toUpperCase()}</button>
      ))}
    </div>
  );
}
