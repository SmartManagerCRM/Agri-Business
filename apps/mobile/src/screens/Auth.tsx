import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, activate, login, apiBase, setApiUrl, validApiUrl, type Session } from '../api/client';
import { Wordmark } from '../brand/Logo';
import { Button, Field, ErrorNote } from '../ui/kit';
import { LangSwitch } from '../ui/LangSwitch';

export function Auth({ onDone }: { onDone: (s: Session) => void }) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<'login' | 'activate'>('login');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const [f, setF] = useState({ token: '', businessId: (() => { try { return localStorage.getItem('businessId') ?? ''; } catch { return ''; } })(), username: '', password: '', fullName: '' });
  const [server, setServer] = useState(apiBase());
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault(); setErr(null);
    if (mode === 'activate' ? !(f.token && f.username && f.password) : !(f.businessId && f.username && f.password)) return setErr(t('errors.missing_fields'));
    if (server !== apiBase()) { if (!validApiUrl(server)) return setErr(t('server.invalid')); setApiUrl(server); }
    setBusy(true);
    try {
      const s = mode === 'activate'
        ? await activate({ licenseToken: f.token.trim(), username: f.username.trim(), password: f.password, fullName: f.fullName })
        : await login({ businessId: f.businessId.trim(), username: f.username.trim(), password: f.password });
      try { localStorage.setItem('businessId', s.user.businessId); } catch { /* ignore */ }
      onDone(s);
    } catch (x) { const c = x instanceof ApiError ? x.code : 'server_error'; setErr(t([`errors.${c}`, 'errors.server_error'])); }
    finally { setBusy(false); }
  }
  return (
    <div className="min-h-full bg-forest bg-[radial-gradient(60rem_30rem_at_50%_-10%,#267A50_0%,transparent_60%)] px-4 pb-8 pt-[max(1.5rem,env(safe-area-inset-top))]">
      <div className="mx-auto flex max-w-md flex-col gap-6">
        <div className="flex items-center justify-between"><Wordmark light /><LangSwitch dark /></div>
        <p className="text-mint/90 text-sm">{t('tagline')}</p>
        <form onSubmit={submit} className="fade-in space-y-4 rounded-3xl bg-white p-6 shadow-card" noValidate>
          <h1 className="text-xl font-semibold text-forest">{mode === 'login' ? t('login.title') : t('activate.title')}</h1>
          {err && <ErrorNote>{err}</ErrorNote>}
          {mode === 'activate'
            ? <><Field label={t('activate.token')} hint={t('activate.tokenHint')} value={f.token} onChange={set('token')} autoComplete="off" spellCheck={false} />
                <Field label={t('activate.fullName')} value={f.fullName} onChange={set('fullName')} /></>
            : <Field label={t('login.businessId')} hint={t('login.businessIdHint')} value={f.businessId} onChange={set('businessId')} autoComplete="off" spellCheck={false} />}
          <Field label={t('login.username')} value={f.username} onChange={set('username')} autoCapitalize="none" autoComplete="username" />
          <Field label={t('login.password')} type="password" value={f.password} onChange={set('password')} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} hint={mode === 'activate' ? t('activate.passwordHint') : undefined} />
          <details className="rounded-xl bg-paper px-4 py-2"><summary className="min-h-11 cursor-pointer py-2.5 text-sm font-medium text-muted">{t('server.advanced')}</summary>
            <div className="pb-3"><Field label={t('server.label')} hint={t('server.hint')} value={server} onChange={(e) => setServer(e.target.value)} inputMode="url" autoCapitalize="none" spellCheck={false} dir="ltr" placeholder="https://" /></div></details>
          <Button type="submit" disabled={busy} className="w-full">{busy ? t('common.loading') : mode === 'login' ? t('login.submit') : t('activate.submit')}</Button>
          {mode === 'login' && <p className="text-xs text-muted">{t('login.forgot')}</p>}
          <button type="button" onClick={() => { setMode(mode === 'login' ? 'activate' : 'login'); setErr(null); }} className="w-full min-h-11 text-sm font-semibold text-leaf">
            {mode === 'login' ? t('activate.needsLicense') : t('activate.haveAccount')}
          </button>
        </form>
      </div>
    </div>
  );
}
