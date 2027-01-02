import { useEffect, useState } from 'react';
import { api, errorMessage, locationQuery } from '../api';
import { formatValue, locationKey, sameLocation, type Location } from '../types';
import type { ModuleProps } from './registry';
import './historical.css';

interface Extreme { year: number; value: number }
export interface HistoricalReport {
  location: Location;
  startYear: number;
  endYear: number;
  timezone: string;
  source: 'live' | 'recorded';
  recordedAt?: string;
  annual: {
    year: number;
    meanTemperature: number | null;
    maxTemperature: number | null;
    precipitation: number | null;
    hotDays: number;
    wetDays: number;
    observedDays: number;
    temperatureAnomaly: number | null;
  }[];
  seasonality: { month: number; meanTemperature: number | null; precipitation: number | null }[];
  summary: {
    meanTemperature: number | null;
    averagePrecipitation: number | null;
    temperatureTrendPerDecade: number | null;
    halfPeriodDifference: number | null;
    warmest: Extreme | null;
    coolest: Extreme | null;
    wettest: Extreme | null;
    averageHotDays: number | null;
    averageWetDays: number | null;
  };
}

type Metric = 'meanTemperature' | 'temperatureAnomaly' | 'precipitation' | 'hotDays';
const metrics: Record<Metric, { label: string; unit: string; color: string }> = {
  meanTemperature: { label: 'Mean temperature', unit: '°C', color: '#187a60' },
  temperatureAnomaly: { label: 'Temperature anomaly', unit: '°C', color: '#c66d38' },
  precipitation: { label: 'Precipitation', unit: ' mm', color: '#5276b5' },
  hotDays: { label: 'Hot days', unit: ' days', color: '#b65045' },
};
const years = Array.from({ length: 16 }, (_, i) => 2010 + i);
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function signed(value: number | null, unit = ''): string {
  if (value === null) return '—';
  return (value > 0 ? '+' : '') + formatValue(value, unit);
}

export function HistoricalChart({ report, metric }: { report: HistoricalReport; metric: Metric }) {
  const definition = metrics[metric];
  const available = report.annual.flatMap((a) => a[metric] === null ? [] : [a[metric] as number]);
  if (!available.length) return <p className="muted">No historical observations for this metric.</p>;

  let min = Math.min(...available);
  let max = Math.max(...available);
  if (metric === 'precipitation' || metric === 'hotDays') min = Math.min(0, min);
  if (metric === 'temperatureAnomaly') {
    min = Math.min(0, min);
    max = Math.max(0, max);
  }
  const padding = Math.max((max - min) * 0.12, 0.5);
  if (metric !== 'precipitation' && metric !== 'hotDays') min -= padding;
  max += padding;
  const width = 760, height = 280, left = 62, right = 24, top = 18, bottom = 38;
  const x = (year: number) => report.startYear === report.endYear
    ? (left + width - right) / 2
    : left + (year - report.startYear) / (report.endYear - report.startYear) * (width - left - right);
  const y = (value: number) => top + (max - value) / (max - min) * (height - top - bottom);
  let path = '';
  report.annual.forEach((a, i) => {
    const value = a[metric];
    if (value === null) return;
    const previous = report.annual[i - 1];
    path += (previous && previous[metric] !== null ? ' L ' : ' M ') + x(a.year) + ' ' + y(value);
  });
  const bars = metric === 'precipitation' || metric === 'hotDays';
  const barWidth = Math.min(42, (width - left - right) / report.annual.length * 0.6);

  return (
    <svg className="chart historical-chart" viewBox={'0 0 ' + width + ' ' + height}
      role="img" aria-label={'Historical ' + definition.label.toLowerCase() + ' chart'}>
      {[0, 1, 2, 3, 4].map((i) => {
        const value = min + (max - min) * i / 4;
        return <g key={i}>
          <line x1={left} x2={width - right} y1={y(value)} y2={y(value)} stroke="#e6ece8" />
          <text x={left - 9} y={y(value) + 4} textAnchor="end">{formatValue(value)}</text>
        </g>;
      })}
      {metric === 'temperatureAnomaly' && <line x1={left} x2={width - right} y1={y(0)} y2={y(0)} stroke="#82948b" strokeDasharray="5 4" />}
      {!bars && <path d={path.trim()} fill="none" stroke={definition.color} strokeWidth="3" strokeLinejoin="round" />}
      {report.annual.map((a, i) => {
        const value = a[metric];
        return <g key={a.year}>
          {value !== null && (bars
            ? <rect x={x(a.year) - barWidth / 2} y={y(value)} width={barWidth}
                height={Math.max(0, y(0) - y(value))} rx="3" fill={definition.color}>
                <title>{a.year + ': ' + formatValue(value, definition.unit)}</title>
              </rect>
            : <circle cx={x(a.year)} cy={y(value)} r="4.5" fill={definition.color}>
                <title>{a.year + ': ' + formatValue(value, definition.unit)}</title>
              </circle>)}
          {(i % (report.annual.length > 10 ? 2 : 1) === 0 || i === report.annual.length - 1) &&
            <text x={x(a.year)} y={height - 10} textAnchor="middle">{a.year}</text>}
        </g>;
      })}
    </svg>
  );
}

export function historicalCsv(report: HistoricalReport): string {
  const rows: (string | number | null)[][] = [
    ['year', 'mean_temperature_c', 'maximum_temperature_c', 'temperature_anomaly_c', 'precipitation_mm', 'hot_days', 'wet_days'],
    ...report.annual.map((a) => [
      a.year, a.meanTemperature, a.maxTemperature, a.temperatureAnomaly, a.precipitation, a.hotDays, a.wetDays,
    ]),
  ];
  return rows.map((row) => row.map((v) => v ?? '').join(',')).join(String.fromCharCode(10)) + String.fromCharCode(10);
}

function extreme(value: Extreme | null, unit: string) {
  return value ? <><div className="metric-value">{formatValue(value.value, unit)}</div><p>{value.year}</p></>
    : <><div className="metric-value">—</div><p>No data</p></>;
}

export function HistoricalClimate({ cities, selected, setSelected, favorites }: ModuleProps) {
  const [startYear, setStartYear] = useState(2016);
  const [endYear, setEndYear] = useState(2025);
  const [metric, setMetric] = useState<Metric>('meanTemperature');
  const [refresh, setRefresh] = useState(0);
  const [state, setState] = useState<{ key: string; report?: HistoricalReport; error?: string } | null>(null);

  const key = locationQuery(selected) + '&startYear=' + startYear + '&endYear=' + endYear + '&request=' + refresh;
  useEffect(() => {
    const controller = new AbortController();
    const query = locationQuery(selected) + '&startYear=' + startYear + '&endYear=' + endYear;
    api<HistoricalReport>('/modules/history/report?' + query, { signal: controller.signal })
      .then((report) => { if (!controller.signal.aborted) setState({ key, report }); })
      .catch((error) => { if (!controller.signal.aborted) setState({ key, error: errorMessage(error) }); });
    return () => controller.abort();
  }, [key, selected, startYear, endYear]);

  const report = state?.key === key ? state.report : undefined;
  const error = state?.key === key ? state.error : undefined;
  const options = [...cities];
  for (const location of [...favorites, selected]) {
    if (!options.some((city) => sameLocation(city, location))) options.push(location);
  }

  function download() {
    if (!report) return;
    const url = URL.createObjectURL(new Blob([historicalCsv(report)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'climate-history-' + report.startYear + '-' + report.endYear + '.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  const maxRain = report ? Math.max(1, ...report.seasonality.map((m) => m.precipitation ?? 0)) : 1;

  return (
    <div className="historical">
      <div className="page-head">
        <div>
          <p className="eyebrow">Historical weather archive</p>
          <h1>Historical climate trends</h1>
          <p className="muted">See how temperature, rainfall and seasons have changed over time.</p>
        </div>
        <button className="secondary" disabled={!report} onClick={download}>Export historical CSV</button>
      </div>

      <section className="card historical-filters" aria-label="Historical climate filters">
        <label>City
          <select aria-label="City" value={locationKey(selected)} onChange={(e) => {
            const city = options.find((item) => locationKey(item) === e.target.value);
            if (city) setSelected(city);
          }}>
            {options.map((city) => <option key={locationKey(city)} value={locationKey(city)}>
              {city.name}{city.country ? ', ' + city.country : ''}
            </option>)}
          </select>
        </label>
        <label>Start year
          <select aria-label="Start year" value={startYear} onChange={(e) => setStartYear(Number(e.target.value))}>
            {years.filter((y) => y <= endYear).map((y) => <option key={y}>{y}</option>)}
          </select>
        </label>
        <label>End year
          <select aria-label="End year" value={endYear} onChange={(e) => setEndYear(Number(e.target.value))}>
            {years.filter((y) => y >= startYear).map((y) => <option key={y}>{y}</option>)}
          </select>
        </label>
        <button className="secondary" onClick={() => { setStartYear(2010); setEndYear(2025); }}>Show all years</button>
      </section>

      {error && <div className="error" role="alert">{error} <button className="link" onClick={() => setRefresh((n) => n + 1)}>Retry</button></div>}
      {!report && !error && <div className="card" role="status">Loading historical climate…</div>}

      {report && <>
        <div className="section-head">
          <div><h2>{report.location.name}, {report.startYear}–{report.endYear}</h2>
            <p className="muted">{report.source === 'recorded' ? 'Recorded data' : 'Open-Meteo archive'} · {report.timezone}</p>
          </div>
        </div>
        <section className="historical-metrics" aria-label="Historical summary">
          <article className="card metric">
            <p className="metric-label">Average temperature</p>
            <div className="metric-value">{formatValue(report.summary.meanTemperature, report.summary.meanTemperature === null ? '' : '°C')}</div>
            <p>Average of annual mean temperatures</p>
          </article>
          <article className="card metric">
            <p className="metric-label">Temperature trend</p>
            <div className="metric-value">{signed(report.summary.temperatureTrendPerDecade, report.summary.temperatureTrendPerDecade === null ? '' : '°C')}</div>
            <p>{report.summary.temperatureTrendPerDecade === null ? 'Select at least two years' : 'Linear trend per decade'}</p>
          </article>
          <article className="card metric">
            <p className="metric-label">Warmest year</p>
            {extreme(report.summary.warmest, '°C')}
          </article>
          <article className="card metric">
            <p className="metric-label">Annual precipitation</p>
            <div className="metric-value">{formatValue(report.summary.averagePrecipitation)}</div>
            <p>Average millimeters per year</p>
          </article>
        </section>

        <section className="card">
          <div className="section-head">
            <div><h2>Annual trends</h2><p className="muted">
              {metric === 'temperatureAnomaly' ? 'Difference from the average of the selected years'
                : metric === 'hotDays' ? 'Days with a maximum temperature of 35°C or higher'
                : metrics[metric].label + ' (' + metrics[metric].unit.trim() + ')'}
            </p></div>
            <div className="segmented historical-toggle" role="group" aria-label="Historical chart metric">
              {(Object.keys(metrics) as Metric[]).map((m) => (
                <button key={m} className={metric === m ? 'active' : ''} aria-pressed={metric === m}
                  onClick={() => setMetric(m)}>{metrics[m].label}</button>
              ))}
            </div>
          </div>
          <HistoricalChart report={report} metric={metric} />
          {report.summary.halfPeriodDifference !== null && <p className="muted historical-note">
            The later part of this period was {report.summary.halfPeriodDifference === 0
              ? 'as warm as the earlier part.'
              : formatValue(Math.abs(report.summary.halfPeriodDifference), '°C') +
                (report.summary.halfPeriodDifference > 0 ? ' warmer' : ' cooler') + ' than the earlier part.'}
          </p>}
        </section>

        <section className="card">
          <div className="section-head"><div><h2>Seasonal pattern</h2>
            <p className="muted">Average monthly precipitation; hover over a month to see its average temperature.</p></div>
          </div>
          <div className="historical-seasons">
            {report.seasonality.map((m) => (
              <div className="historical-month" key={m.month}
                title={months[m.month - 1] + ': ' + formatValue(m.meanTemperature, '°C') + ', ' + formatValue(m.precipitation, ' mm')}>
                <span>{formatValue(m.precipitation === null ? null : Math.round(m.precipitation))}</span>
                <div className="historical-month-bar"><div style={{ height: ((m.precipitation ?? 0) / maxRain * 100) + '%' }} /></div>
                <strong>{months[m.month - 1]}</strong>
                <span>{formatValue(m.meanTemperature, m.meanTemperature === null ? '' : '°C')}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="card">
          <div className="section-head"><h2>Year-by-year data</h2></div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Year</th><th>Mean °C</th><th>Maximum °C</th><th>Anomaly °C</th>
                <th>Precipitation mm</th><th>Hot days</th><th>Wet days</th></tr></thead>
              <tbody>{report.annual.map((a) => <tr key={a.year}>
                <th scope="row">{a.year}</th>
                <td>{formatValue(a.meanTemperature)}</td>
                <td>{formatValue(a.maxTemperature)}</td>
                <td>{signed(a.temperatureAnomaly)}</td>
                <td>{formatValue(a.precipitation)}</td>
                <td>{a.hotDays}</td>
                <td>{a.wetDays}</td>
              </tr>)}</tbody>
            </table>
          </div>
          <p className="muted historical-note">Hot day: maximum temperature ≥ 35°C. Wet day: precipitation ≥ 1 mm.
            Trends describe the selected period and are not forecasts.
            Source: <a href="https://open-meteo.com/en/docs/historical-weather-api" target="_blank" rel="noreferrer">Open-Meteo Historical Weather API</a>.</p>
        </section>
      </>}
    </div>
  );
}
