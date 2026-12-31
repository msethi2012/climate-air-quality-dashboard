import { useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage, locationQuery } from '../api';
import { formatValue, sameLocation, locationKey, type ClimateReport, type Comparison, type Location } from '../types';
import { Chart } from './Chart';
import type { ModuleProps } from './registry';

export function ClimateDashboard({ cities, selected, setSelected, favorites, setFavorites, openInsights }: ModuleProps) {
  const [report, setReport] = useState<ClimateReport | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Location[] | null>(null);
  const [actionError, setActionError] = useState('');
  const [metric, setMetric] = useState<'usAqi' | 'temperature' | 'pm25'>('usAqi');
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [compareError, setCompareError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setReport(null);
    api<ClimateReport>('/modules/climate/report?' + locationQuery(selected), { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setReport(data); })
      .catch((e) => { if (!controller.signal.aborted) setError(errorMessage(e)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [selected, refresh]);

  useEffect(() => {
    const controller = new AbortController();
    setCompareError('');
    setComparison(null);
    if (cities.length >= 2) {
      api<Comparison>('/modules/climate/compare', {
        method: 'POST', body: { locations: cities.slice(0, 6) }, signal: controller.signal,
      })
        .then((data) => { if (!controller.signal.aborted) setComparison(data); })
        .catch((e) => { if (!controller.signal.aborted) setCompareError(errorMessage(e)); });
    }
    return () => controller.abort();
  }, [cities, refresh]);

  async function search(event: FormEvent) {
    event.preventDefault();
    setActionError('');
    try {
      const data = await api<{ cities: Location[] }>('/modules/climate/cities?q=' + encodeURIComponent(query.trim()));
      setResults(data.cities);
    } catch (e) {
      setActionError(errorMessage(e));
    }
  }

  async function toggleFavorite(location: Location, remove = favorites.some((f) => sameLocation(f, location))) {
    setSaving(true);
    setActionError('');
    try {
      const data = remove
        ? await api<{ cities: Location[] }>('/modules/climate/favorites?' + locationQuery(location), { method: 'DELETE' })
        : await api<{ cities: Location[] }>('/modules/climate/favorites', { method: 'POST', body: location });
      setFavorites(data.cities);
    } catch (e) {
      setActionError(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  function choose(location: Location) {
    setSelected(location);
    setResults(null);
  }

  const saved = favorites.some((f) => sameLocation(f, selected));
  const chart = {
    usAqi: { label: 'US AQI', unit: '', color: '#187a60' },
    temperature: { label: 'Temperature', unit: '°C', color: '#d17b32' },
    pm25: { label: 'PM2.5', unit: ' µg/m³', color: '#5868b0' },
  }[metric];

  return (
    <div>
      <div className="toolbar">
        <form className="search" onSubmit={search}>
          <input aria-label="Search cities" placeholder="Search for a city…" value={query} minLength={2}
            maxLength={100} required onChange={(e) => setQuery(e.target.value)} />
          <button className="secondary" type="submit">Search</button>
        </form>
        <div className="city-chips" aria-label="Featured cities">
          {cities.map((city) => (
            <button key={locationKey(city)} className={'chip' + (sameLocation(city, selected) ? ' active' : '')}
              aria-pressed={sameLocation(city, selected)} onClick={() => choose(city)}>{city.name}</button>
          ))}
        </div>
      </div>

      {results && (
        <section className="card search-results" aria-label="Search results">
          <div className="section-head"><h3>Search results</h3><button className="link" onClick={() => setResults(null)}>Close</button></div>
          {results.length === 0 ? <p className="muted">No cities found.</p> :
            <div className="city-chips">{results.map((city) => (
              <button className="chip" key={locationKey(city)} onClick={() => choose(city)}>
                {city.name}{city.country ? ', ' + city.country : ''}
              </button>
            ))}</div>}
        </section>
      )}
      {actionError && <div className="error" role="alert">{actionError}</div>}

      <div className="page-head">
        <div>
          <p className="eyebrow">{selected.country || 'Selected location'}</p>
          <h1>{selected.name}</h1>
          {report && <p className="muted">
            {report.source === 'recorded' ? 'Recorded snapshot' : 'Current conditions'} · {report.observedAt.replace('T', ' ')} · {report.timezone}
          </p>}
        </div>
        <div className="actions">
          <button className="secondary" onClick={() => setRefresh((n) => n + 1)}>Refresh</button>
          <button className="secondary" disabled={saving} onClick={() => void toggleFavorite(selected)}>
            {saved ? 'Remove saved city' : 'Save city'}
          </button>
          {openInsights && <button className="primary" onClick={openInsights}>Ask ClearSky AI</button>}
        </div>
      </div>

      {loading && <div className="card" role="status">Loading weather and air quality…</div>}
      {error && <div className="error" role="alert">{error}</div>}

      {report && (
        <>
          <section className="metrics" aria-label="Current conditions">
            <article className={'card metric air-card level-' + report.air.category.level}>
              <p className="metric-label">US Air Quality Index</p>
              <div className="metric-value" data-testid="aqi">{formatValue(report.air.usAqi)}</div>
              <strong>{report.air.category.label}</strong>
              <p>{report.air.category.advice}</p>
            </article>
            <article className="card metric">
              <p className="metric-label">Temperature</p>
              <div className="metric-value">{formatValue(report.weather.temperature, '°C')}</div>
              <strong>{report.weather.condition}</strong>
              <p>Feels like {formatValue(report.weather.apparentTemperature, '°C')}</p>
            </article>
            <article className="card metric">
              <p className="metric-label">Humidity</p>
              <div className="metric-value">{formatValue(report.weather.humidity, '%')}</div>
              <strong>Precipitation {formatValue(report.weather.precipitation, ' mm')}</strong>
              <p>Probability now {formatValue(report.hourly[0]?.precipitationProbability, '%')}</p>
            </article>
            <article className="card metric">
              <p className="metric-label">Wind speed</p>
              <div className="metric-value">{formatValue(report.weather.windSpeed, ' km/h')}</div>
              <strong>UV index {formatValue(report.daily[0]?.uvIndex)}</strong>
              <p>Today's maximum UV</p>
            </article>
          </section>

          <div className="grid-main">
            <section className="card">
              <div className="section-head">
                <div><h2>Next 24 hours</h2><p className="muted">Hourly forecast in local time</p></div>
                <div className="segmented" aria-label="Chart metric">
                  {(['usAqi', 'temperature', 'pm25'] as const).map((m) => (
                    <button key={m} className={metric === m ? 'active' : ''} aria-pressed={metric === m} onClick={() => setMetric(m)}>
                      {m === 'usAqi' ? 'AQI' : m === 'temperature' ? 'Temperature' : 'PM2.5'}
                    </button>
                  ))}
                </div>
              </div>
              <Chart points={report.hourly} field={metric} {...chart} />
            </section>
            <section className="card outdoor">
              <p className="eyebrow">PLAN YOUR DAY</p>
              <h2>Best time to go outside</h2>
              {report.bestWindow ? (
                <>
                  <div className="outdoor-time">{report.bestWindow.time.slice(11, 16)}</div>
                  <p>{report.bestWindow.time.slice(0, 10)} · local time</p>
                  <div className="outdoor-stats">
                    <span><strong>{formatValue(report.bestWindow.usAqi)}</strong>US AQI</span>
                    <span><strong>{formatValue(report.bestWindow.temperature, '°C')}</strong>Temperature</span>
                  </div>
                  <p>The daytime hour with the lowest forecast US AQI in the next 24 hours.</p>
                </>
              ) : <p>No daytime air-quality forecast is available.</p>}
            </section>
          </div>

          <section className="card">
            <div className="section-head"><h2>Pollutants</h2><p className="muted">European AQI: {formatValue(report.air.europeanAqi)}</p></div>
            <div className="pollutants">
              {[
                ['PM2.5', report.air.pm25], ['PM10', report.air.pm10], ['Ozone', report.air.ozone],
                ['NO₂', report.air.nitrogenDioxide], ['SO₂', report.air.sulphurDioxide], ['CO', report.air.carbonMonoxide],
              ].map(([name, val]) => (
                <div key={String(name)}><span>{name}</span><strong>{formatValue(val as number | null)}</strong><small>µg/m³</small></div>
              ))}
            </div>
          </section>

          <section className="card">
            <div className="section-head"><h2>Five-day forecast</h2></div>
            <div className="forecast">
              {report.daily.map((day) => (
                <div className="forecast-day" key={day.date}>
                  <strong>{new Date(day.date + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}</strong>
                  <span>{day.condition}</span>
                  <b>{formatValue(day.maxTemperature, '°')} <small>/ {formatValue(day.minTemperature, '°')}</small></b>
                  <small>Rain {formatValue(day.precipitation, ' mm')}</small>
                </div>
              ))}
            </div>
          </section>
        </>
      )}

      <div className="grid-bottom">
        <section className="card">
          <div className="section-head"><div><h2>Compare cities</h2><p className="muted">Sorted by lowest US AQI</p></div></div>
          {compareError && <div className="error" role="alert">{compareError}</div>}
          {comparison ? (
            <div className="table-wrap">
              <table>
                <thead><tr><th>City</th><th>US AQI</th><th>PM2.5</th><th>Temperature</th><th>Conditions</th></tr></thead>
                <tbody>{comparison.cities.map((city) => (
                  <tr key={locationKey(city.location)}>
                    <td><button className="link" onClick={() => choose(city.location)}>{city.city}</button></td>
                    <td><span className={'aqi-pill level-' + city.category.level}>{formatValue(city.usAqi)}</span></td>
                    <td>{formatValue(city.pm25)}</td>
                    <td>{formatValue(city.temperature, '°C')}</td>
                    <td>{city.condition}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : !compareError && <p className="muted">Loading comparison…</p>}
        </section>
        <section className="card">
          <div className="section-head"><h2>Saved cities</h2></div>
          {favorites.length === 0 ? <p className="muted">Save a city to keep it close at hand.</p> :
            <ul className="saved-list">{favorites.map((city) => (
              <li key={locationKey(city)}>
                <button className="link" onClick={() => choose(city)}>{city.name}<small>{city.country}</small></button>
                <button className="icon-button" disabled={saving} aria-label={'Remove ' + city.name}
                  onClick={() => void toggleFavorite(city, true)}>×</button>
              </li>
            ))}</ul>}
        </section>
      </div>
    </div>
  );
}
