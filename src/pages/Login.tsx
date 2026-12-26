import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Info, LogIn } from 'lucide-react';
import { useDb } from '../data/store';
import { touchAccount } from '../data/studioActions';
import { portalLabels, portalOf, roleLabels } from '../data/studio';
import { findAccountByEmail, setViewer } from '../lib/session';
import { portalHome } from '../lib/nav';
import { InstallAppButton } from '../components/InstallApp';
import { queueInstallOffer } from '../lib/pwa';
import type { UserAccount } from '../data/types';

/** Sign-in page reached from the public website's "Log in" button. */
export function LoginPage() {
  const db = useDb();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const enter = (a: UserAccount) => {
    setViewer(a.id);
    queueInstallOffer();
    try {
      touchAccount(a.id);
    } catch {
      /* ignore */
    }
    navigate(portalHome[portalOf[a.role]]);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (!email.trim()) return setError('Enter the email address the studio has for you.');
    const a = findAccountByEmail(db, email);
    if (!a) return setError("We couldn't find an active account with that email. Please check the spelling, or ask the studio office to set up your login.");
    enter(a);
  };
  const samples = db.accounts.filter((a) => a.active && a.isSample);
  return (
    <div className="public-wrap login-wrap">
      <header className="public-head">
        <a href="#/site">
          <ArrowLeft size={15} /> {db.settings.studioName}
        </a>
      </header>
      <div className="card login-card">
        <div className="login-mark" aria-hidden>
          <img src="./favicon.svg" alt="" width={56} height={56} />
        </div>
        <h1 className="public-title">Log in</h1>
        <p className="center small faint">Parents, dancers, teachers and staff</p>
        <form className="form" onSubmit={submit} noValidate>
          <label className="field">
            <span className="field-label">Email</span>
            <input className="input" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus placeholder="you@example.com" />
          </label>
          {error && (
            <p className="login-error" role="alert">
              {error}
            </p>
          )}
          <button type="submit" className="btn btn-primary login-btn">
            <LogIn size={16} /> Log in
          </button>
        </form>
        <p className="small faint login-note">
          <Info size={13} /> This site currently keeps its data in this browser, so logging in opens your portal on this device without a password. Secure password sign-in arrives once the studio connects its online database.
        </p>
        {samples.length > 0 && (
          <details className="login-samples">
            <summary className="small">Trying the sample studio? Pick a sample account</summary>
            <div className="portal-accounts">
              {samples.map((a) => (
                <button key={a.id} type="button" className="btn btn-ghost btn-sm" onClick={() => enter(a)} title={`${roleLabels[a.role]} · ${portalLabels[portalOf[a.role]]}`}>
                  {a.displayName} <span className="faint">· {roleLabels[a.role]}</span>
                </button>
              ))}
            </div>
          </details>
        )}
      </div>
      <div className="center">
        <InstallAppButton />
      </div>
    </div>
  );
}
