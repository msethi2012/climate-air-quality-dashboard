import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage, TOKEN_KEY } from './api';
import { AuthScreen } from './AuthScreen';
import { getFrontendModule, registerFrontendModule } from './modules/registry';
import { ClimateDashboard } from './modules/ClimateDashboard';
import { Insights } from './modules/Insights';
import { HistoricalClimate } from './modules/HistoricalClimate';
import type { Health, Location, ModuleInfo, User } from './types';

// Register frontend views to match the backend module ids.
registerFrontendModule({ id: 'climate', shortTitle: 'Weather & Air Quality', icon: '◈', component: ClimateDashboard });
registerFrontendModule({ id: 'insights', shortTitle: 'AI Climate Insights', icon: '✦', component: Insights });
registerFrontendModule({ id: 'history', shortTitle: 'Historical climate trends', icon: '◷', component: HistoricalClimate });

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(() => Boolean(sessionStorage.getItem(TOKEN_KEY)));

  const logout = useCallback(() => {
    sessionStorage.removeItem(TOKEN_KEY);
    setUser(null);
  }, []);

  useEffect(() => {
    window.addEventListener('clearsky:unauthorized', logout);
    let active = true;
    if (sessionStorage.getItem(TOKEN_KEY)) {
      api<{ user: User }>('/auth/me')
        .then((data) => { if (active) setUser(data.user); })
        .catch(() => { if (active) logout(); })
        .finally(() => { if (active) setChecking(false); });
    }
    return () => {
      active = false;
      window.removeEventListener('clearsky:unauthorized', logout);
    };
  }, [logout]);

  if (checking) return <div className="loading-page" role="status">Restoring your session…</div>;
  if (!user) {
    return <AuthScreen onLogin={(token, nextUser) => {
      sessionStorage.setItem(TOKEN_KEY, token);
      setUser(nextUser);
    }} />;
  }
  return <Dashboard key={user.id} user={user} onLogout={logout} />;
}

function Dashboard({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [modules, setModules] = useState<ModuleInfo[]>([]);
  const [active, setActive] = useState('');
  const [cities, setCities] = useState<Location[] | null>(null);
  const [selected, setSelected] = useState<Location | null>(null);
  const [favorites, setFavorites] = useState<Location[]>([]);
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    setError('');
    async function load() {
      try {
        const [{ modules: available }, status] = await Promise.all([
          api<{ modules: ModuleInfo[] }>('/modules', { signal }),
          api<Health>('/health', { signal }),
        ]);
        const supported = available.filter((m) => getFrontendModule(m.id));
        const hasClimate = available.some((m) => m.id === 'climate');
        let locations: Location[] = [{ name: 'Delhi', country: 'India', latitude: 28.6139, longitude: 77.209 }];
        let saved: Location[] = [];
        if (hasClimate) {
          const [cityData, favoriteData] = await Promise.all([
            api<{ cities: Location[] }>('/modules/climate/cities', { signal }),
            api<{ cities: Location[] }>('/modules/climate/favorites', { signal }),
          ]);
          locations = cityData.cities;
          saved = favoriteData.cities;
        }
        if (signal.aborted) return;
        setModules(supported);
        setActive(supported[0]?.id ?? '');
        setCities(locations);
        setSelected(locations[0] ?? null);
        setFavorites(saved);
        setHealth(status);
      } catch (e) {
        if (!signal.aborted) setError(errorMessage(e));
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt]);

  const current = getFrontendModule(active);
  const View = current?.component;

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand light"><span className="brand-mark">✦</span> ClearSky</div>
        <p className="nav-caption">WORKSPACE</p>
        <nav aria-label="Dashboard modules">
          {modules.map((m) => {
            const view = getFrontendModule(m.id)!;
            return (
              <button key={m.id} className={active === m.id ? 'nav-item active' : 'nav-item'}
                aria-current={active === m.id ? 'page' : undefined} onClick={() => setActive(m.id)}>
                <span aria-hidden="true">{view.icon}</span>{m.title}
              </button>
            );
          })}
        </nav>
        <div className="sidebar-bottom">
          {health && <div className="status-box">
            <div><span className="dot" />{health.dataMode === 'live' ? 'Live Open-Meteo data' : 'Recorded demo data'}</div>
            <div><span className="dot" />{health.aiMode === 'live' ? 'Gemini on Vertex AI' : 'Offline AI demo'}</div>
          </div>}
          <div className="profile"><div className="avatar">{user.name.slice(0, 1).toUpperCase()}</div>
            <div className="profile-text"><strong>{user.name}</strong><small>{user.email}</small></div>
          </div>
          <button className="signout" onClick={onLogout}>Sign out</button>
        </div>
      </aside>
      <main className="main">
        <header className="topbar"><span>Climate observatory</span><span>{current?.shortTitle ?? ''}</span></header>
        {error && <div className="error" role="alert">{error} <button className="link" onClick={() => setAttempt((n) => n + 1)}>Retry</button></div>}
        {!error && (!cities || !selected) && <p role="status">Loading dashboard…</p>}
        {cities && selected && View && (
          <View cities={cities} selected={selected} setSelected={setSelected} favorites={favorites}
            setFavorites={setFavorites}
            {...(modules.some((m) => m.id === 'insights') ? { openInsights: () => setActive('insights') } : {})} />
        )}
        {cities && selected && !View && <div className="card">No dashboard modules are enabled.</div>}
        <footer>Data: <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a> · Air quality based on CAMS · Informational use only</footer>
      </main>
    </div>
  );
}
