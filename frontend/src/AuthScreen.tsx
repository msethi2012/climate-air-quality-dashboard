import { useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from './api';
import type { User } from './types';

type Demo = { enabled: boolean; email?: string; password?: string };

export function AuthScreen({ onLogin }: { onLogin: (token: string, user: User) => void }) {
  const [register, setRegister] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [demo, setDemo] = useState<Demo | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    api<Demo>('/auth/demo', { signal: controller.signal })
      .then(setDemo)
      .catch(() => setDemo(null));
    return () => controller.abort();
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api<{ token: string; user: User }>(register ? '/auth/register' : '/auth/login', {
        method: 'POST',
        body: register ? { name, email, password } : { email, password },
      });
      onLogin(result.token, result.user);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-intro">
        <div className="brand light"><span className="brand-mark">✦</span> ClearSky</div>
        <h1>Know the air<br />you're breathing.</h1>
        <p>Explore weather, air quality and five-day forecasts. Find a better time to go outside, compare cities, and ask your climate assistant.</p>
        <div className="auth-decoration" aria-hidden="true">
          <div className="orbit orbit-one" />
          <div className="orbit orbit-two" />
          <div className="sun" />
        </div>
        <small>Weather and air-quality data from Open-Meteo</small>
      </section>
      <section className="auth-panel">
        <form className="auth-card" onSubmit={submit}>
          <p className="eyebrow">CLIMATE & AIR QUALITY</p>
          <h2>{register ? 'Create your account' : 'Welcome back'}</h2>
          <p className="muted">{register ? 'Save the places you care about.' : 'Sign in to see your climate dashboard.'}</p>
          {error && <div className="error" role="alert">{error}</div>}
          {register && (
            <label>Name
              <input autoComplete="name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
          )}
          <label>Email
            <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label>Password
            <input type="password" autoComplete={register ? 'new-password' : 'current-password'} required
              minLength={register ? 8 : 1} maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <button className="primary wide" disabled={busy}>{busy ? 'Please wait…' : register ? 'Create account' : 'Sign in'}</button>
          {!register && demo?.enabled && (
            <button type="button" className="secondary wide" onClick={() => {
              setEmail(demo.email ?? '');
              setPassword(demo.password ?? '');
            }}>Use demo account</button>
          )}
          <p className="switch">
            {register ? 'Already have an account?' : 'New to ClearSky?'}{' '}
            <button type="button" className="link" onClick={() => { setRegister(!register); setError(''); }}>
              {register ? 'Sign in' : 'Create an account'}
            </button>
          </p>
        </form>
      </section>
    </main>
  );
}
