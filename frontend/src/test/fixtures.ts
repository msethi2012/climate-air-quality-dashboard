import { vi } from 'vitest';
import type { ClimateReport, Insight, Location } from '../types';

export const delhi: Location = { name: 'Delhi', country: 'India', latitude: 28.6139, longitude: 77.209 };
export const london: Location = { name: 'London', country: 'United Kingdom', latitude: 51.5072, longitude: -0.1276 };
export const user = { id: 'u1', name: 'Demo User', email: 'demo@example.com' };
const category = { label: 'Moderate', level: 'moderate', advice: 'Generally acceptable.' };

export function report(location: Location = delhi): ClimateReport {
  return {
    location, source: 'recorded', observedAt: '2026-12-31T10:00', timezone: 'Asia/Kolkata',
    weather: { temperature: location.name === 'Delhi' ? 13 : 8, apparentTemperature: 11, humidity: 70, precipitation: 0, windSpeed: 6, condition: 'Clear sky' },
    air: { usAqi: 75, europeanAqi: 40, pm25: 20, pm10: 30, carbonMonoxide: 200, nitrogenDioxide: 10, sulphurDioxide: 5, ozone: 40, category },
    hourly: [
      { time: '2026-12-31T10:00', temperature: 13, humidity: 70, precipitationProbability: 0, pm25: 20, pm10: 30, usAqi: 75 },
      { time: '2026-12-31T11:00', temperature: 14, humidity: 70, precipitationProbability: 0, pm25: 18, pm10: 29, usAqi: 65 },
    ],
    daily: [{ date: '2026-12-31', condition: 'Clear sky', minTemperature: 8, maxTemperature: 18, precipitation: 0, uvIndex: 2 }],
    bestWindow: { time: '2026-12-31T11:00', usAqi: 65, temperature: 14 },
  };
}

export function installBackend(initiallySignedIn = false) {
  if (initiallySignedIn) sessionStorage.setItem('clearsky.token', 'token');
  const state = { favorites: [] as Location[], insights: [] as Insight[] };
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost');
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
    const path = url.pathname;
    if (path === '/api/auth/demo') return json({ enabled: true, email: user.email, password: 'ClimateDemo123!' });
    if (path === '/api/auth/login' || path === '/api/auth/register') {
      if (body.password === 'wrong-password') return json({ error: { message: 'Incorrect email or password.' } }, 401);
      return json({ token: 'token', user });
    }
    if (path === '/api/auth/me') return json({ user });
    if (path === '/api/modules') return json({ modules: [
      { id: 'climate', title: 'Weather & Air Quality', description: '', path: '/api/modules/climate' },
      { id: 'insights', title: 'AI Climate Insights', description: '', path: '/api/modules/insights' },
    ] });
    if (path === '/api/health') return json({ status: 'ok', dataMode: 'mock', aiMode: 'mock', database: 'memory' });
    if (path === '/api/modules/climate/cities') {
      const q = url.searchParams.get('q');
      return json({ cities: q ? [delhi, london].filter((c) => c.name.toLowerCase().includes(q.toLowerCase())) : [delhi, london] });
    }
    if (path === '/api/modules/climate/report') {
      return json(report(url.searchParams.get('name') === 'London' ? london : delhi));
    }
    if (path === '/api/modules/climate/compare') return json({ cities: [london, delhi].map((c) => ({
      city: c.name, location: c, temperature: 10, condition: 'Clear sky', usAqi: 75, pm25: 20, category,
    })) });
    if (path === '/api/modules/climate/favorites') {
      if (method === 'POST') state.favorites.push(body);
      if (method === 'DELETE') state.favorites = state.favorites.filter((c) => c.name !== url.searchParams.get('name'));
      return json({ cities: [...state.favorites] });
    }
    if (path === '/api/modules/insights/history') {
      if (method === 'DELETE') { state.insights = []; return new Response(null, { status: 204 }); }
      return json({ insights: [...state.insights].reverse() });
    }
    if (path === '/api/modules/insights/ask') {
      const insight: Insight = {
        id: 'i' + state.insights.length, question: body.question, city: body.city,
        answer: 'Air quality in ' + body.city + ' is moderate.', mode: 'mock',
        createdAt: '2026-12-31T00:00:00Z',
        trace: [{ tool: 'get_city_conditions', args: { city: body.city }, result: {}, ok: true }],
      };
      state.insights.push(insight);
      return json(insight, 201);
    }
    return json({ error: { message: 'Not found' } }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { state, fetchMock };
}
