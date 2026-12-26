'use client';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { AlertTriangle, CloudOff, KeyRound, LogOut, RefreshCw } from 'lucide-react';
import { Field } from './ui';
import { Modal } from './Modal';
import { clearError, post, signOut, useCloud } from '../data/cloud';
import { getDb } from '../data/store';

function AuthCard({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <div className="auth-page">
      <div className="auth-card">
        <img src="/icons/icon-192.png" alt="" width={56} height={56} className="auth-logo" />
        <h1 className="auth-title">{title}</h1>
        {subtitle && <p className="auth-sub">{subtitle}</p>}
        {children}
      </div>
    </div>
  );
}

function ErrorLine({ text }: { text: string | null }) {
  return text ? (
    <p className="auth-error" role="alert">
      <AlertTriangle size={15} /> {text}
    </p>
  ) : null;
}

/** Sign-in screen. There is no "create account" — the studio sends invite links. */
export function SignInScreen() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { status, body } = await post('/api/auth/login', { email, password });
      if (status === 200) location.reload();
      else setError(body.error ?? 'Could not sign in.');
    } catch {
      setError('No connection. Check your internet and try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthCard title="Sign in" subtitle="Dance Studio & Costumes">
      <form onSubmit={submit} className="auth-form">
        <Field label="Email">
          <input className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
        </Field>
        <Field label="Password">
          <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        <ErrorLine text={error} />
        <button className="btn btn-primary auth-submit" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <p className="auth-foot">
        New here? The studio office sends each family and staff member a personal sign-up link.
        <br />
        Forgot your password? Ask the office for a reset link.
      </p>
    </AuthCard>
  );
}

/** First-time setup: the owner proves they run the site (setup code) and creates their sign-in. */
export function SetupScreen() {
  const [f, setF] = useState({ name: '', email: '', password: '', confirm: '', setupCode: '', mode: 'device' as 'device' | 'empty' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (f.password !== f.confirm) return setError('The two passwords don’t match.');
    setBusy(true);
    setError(null);
    try {
      const { status, body } = await post('/api/setup', { ...f, confirm: undefined, data: f.mode === 'device' ? getDb() : undefined });
      if (status === 200) location.assign('/');
      else setError(body.error ?? 'Setup failed.');
    } catch {
      setError('No connection. Check your internet and try again.');
    } finally {
      setBusy(false);
    }
  };
  const up = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <AuthCard title="Set up your studio" subtitle="The online database is connected. Create the owner sign-in to finish.">
      <form onSubmit={submit} className="auth-form">
        <Field label="Setup code" hint="The SESSION_SECRET value you saved in Netlify. This proves you run the site; it's only needed once.">
          <input className="input" type="password" autoComplete="off" value={f.setupCode} onChange={up('setupCode')} required />
        </Field>
        <Field label="Your name">
          <input className="input" value={f.name} onChange={up('name')} required />
        </Field>
        <Field label="Email">
          <input className="input" type="email" autoComplete="username" value={f.email} onChange={up('email')} required />
        </Field>
        <Field label="Password" hint="At least 10 characters.">
          <input className="input" type="password" autoComplete="new-password" value={f.password} onChange={up('password')} required />
        </Field>
        <Field label="Password again">
          <input className="input" type="password" autoComplete="new-password" value={f.confirm} onChange={up('confirm')} required />
        </Field>
        <Field label="Starting data">
          <select className="input" value={f.mode} onChange={up('mode')}>
            <option value="device">Copy the data on this device (including any sample data)</option>
            <option value="empty">Start empty</option>
          </select>
        </Field>
        <ErrorLine text={error} />
        <button className="btn btn-primary auth-submit" disabled={busy}>
          {busy ? 'Setting up…' : 'Finish setup'}
        </button>
      </form>
    </AuthCard>
  );
}

/** Invite / password-reset link: the token is in the link's #fragment, so it never reaches server logs. */
export function WelcomeScreen() {
  const [token] = useState(() => (typeof window === 'undefined' ? '' : decodeURIComponent(window.location.hash.replace(/^#/, ''))));
  const [info, setInfo] = useState<{ email: string; name: string; kind: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!token) return void setError('This link is not complete. Copy the whole link from your message.');
    post<{ ok?: boolean; error?: string; email: string; name: string; kind: string }>('/api/auth/accept', { token, check: true })
      .then(({ status, body }) => (status === 200 ? setInfo(body) : setError(body.error ?? 'This link is not valid.')))
      .catch(() => setError('No connection. Check your internet and try again.'));
  }, [token]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== confirm) return setError('The two passwords don’t match.');
    setBusy(true);
    setError(null);
    const { status, body } = await post('/api/auth/accept', { token, password }).catch(() => ({ status: 0, body: { error: 'No connection.' } }));
    setBusy(false);
    if (status === 200) {
      history.replaceState(null, '', '/');
      location.assign('/');
    } else setError(body.error ?? 'Could not save your password.');
  };
  return (
    <AuthCard title={info?.kind === 'reset' ? 'Choose a new password' : 'Welcome!'} subtitle={info ? `${info.name} · ${info.email}` : 'Checking your link…'}>
      {info && (
        <form onSubmit={submit} className="auth-form">
          <Field label="New password" hint="At least 10 characters.">
            <input className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus />
          </Field>
          <Field label="Password again">
            <input className="input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
          </Field>
          <ErrorLine text={error} />
          <button className="btn btn-primary auth-submit" disabled={busy}>
            {busy ? 'Saving…' : info.kind === 'reset' ? 'Save password' : 'Create my sign-in'}
          </button>
        </form>
      )}
      {!info && <ErrorLine text={error} />}
    </AuthCard>
  );
}

/** Sign out / change password, shown in the sidebar in online mode. */
export function AccountControls() {
  const cloud = useCloud();
  const [open, setOpen] = useState(false);
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  if (cloud.mode !== 'cloud' || !cloud.account) return null;
  const change = async () => {
    const { status, body } = await post('/api/auth/password', { current: cur, next });
    setMsg(status === 200 ? 'Password changed. Your other devices were signed out.' : (body.error ?? 'Could not change the password.'));
    if (status === 200) {
      setCur('');
      setNext('');
    }
  };
  return (
    <div className="account-controls">
      <span className="account-name">Signed in as {cloud.account.displayName}</span>
      <div className="account-buttons">
        <button className="btn btn-ghost btn-sm" onClick={() => setOpen(true)}>
          <KeyRound size={14} /> Password
        </button>
        <button className="btn btn-ghost btn-sm" onClick={() => void signOut()}>
          <LogOut size={14} /> Sign out
        </button>
      </div>
      <Modal open={open} onClose={() => setOpen(false)} title="Change password" size="sm" footer={<button className="btn btn-primary" onClick={() => void change()}>Change password</button>}>
        <Field label="Current password">
          <input className="input" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} />
        </Field>
        <Field label="New password" hint="At least 10 characters.">
          <input className="input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
        {msg && <p className="small">{msg}</p>}
      </Modal>
    </div>
  );
}

/** "Saving…", "changes waiting to send", or a refused change. */
export function SyncBanner() {
  const cloud = useCloud();
  if (cloud.mode !== 'cloud') return null;
  if (cloud.error)
    return (
      <div className="status-banner status-error" role="alert">
        <AlertTriangle size={15} />
        <span>{cloud.error}</span>
        <button className="btn btn-ghost btn-sm" onClick={clearError}>
          OK
        </button>
      </div>
    );
  if (cloud.pending > 0 && typeof navigator !== 'undefined' && !navigator.onLine)
    return (
      <div className="status-banner status-offline" role="status">
        <CloudOff size={15} />
        <span>
          {cloud.pending} change{cloud.pending === 1 ? '' : 's'} saved on this device. They'll be sent when you're back online.
        </span>
      </div>
    );
  if (cloud.syncing)
    return (
      <div className="status-banner status-saving" role="status">
        <RefreshCw size={14} className="spin" /> <span>Saving…</span>
      </div>
    );
  return null;
}
