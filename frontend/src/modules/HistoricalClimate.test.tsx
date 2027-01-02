import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { App } from '../App';
import { delhi, installBackend, london } from '../test/fixtures';
import type { Location } from '../types';
import { HistoricalChart, HistoricalClimate, historicalCsv, type HistoricalReport } from './HistoricalClimate';

function history(start = 2016, end = 2025, location: Location = delhi): HistoricalReport {
  const annual = Array.from({ length: end - start + 1 }, (_, i) => ({
    year: start + i,
    meanTemperature: 24 + i / 10,
    maxTemperature: 43,
    precipitation: 700 + i * 10,
    hotDays: 60,
    wetDays: 50,
    observedDays: 365,
    temperatureAnomaly: i / 10,
  }));
  return {
    location, startYear: start, endYear: end, timezone: 'Asia/Kolkata', source: 'recorded',
    annual,
    seasonality: Array.from({ length: 12 }, (_, i) => ({
      month: i + 1, meanTemperature: 20 + i, precipitation: 30 + i,
    })),
    summary: {
      meanTemperature: 24.5,
      averagePrecipitation: 745,
      temperatureTrendPerDecade: start === end ? null : 1,
      halfPeriodDifference: start === end ? null : 0.5,
      warmest: { year: end, value: 25 },
      coolest: { year: start, value: 24 },
      wettest: { year: end, value: 800 },
      averageHotDays: 60,
      averageWetDays: 50,
    },
  };
}

function server(fail = false) {
  const state = { fail };
  const mock = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://localhost');
    if (state.fail) return new Response(JSON.stringify({ error: { message: 'Historical data unavailable' } }), { status: 502 });
    const location = url.searchParams.get('name') === 'London' ? london : delhi;
    return new Response(JSON.stringify(history(
      Number(url.searchParams.get('startYear')),
      Number(url.searchParams.get('endYear')),
      location,
    )));
  });
  vi.stubGlobal('fetch', mock);
  return { state, mock };
}

function Harness() {
  const [selected, setSelected] = useState(delhi);
  return <HistoricalClimate cities={[delhi]} selected={selected} setSelected={setSelected}
    favorites={[london]} setFavorites={() => undefined} />;
}

describe('Historical climate trends', () => {
  test('changes city, years and chart metrics', async () => {
    server();
    const user = userEvent.setup();
    render(<Harness />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading historical climate');
    expect(await screen.findByRole('heading', { name: 'Delhi, 2016–2025' })).toBeInTheDocument();
    expect(screen.getByText(/0.5°C warmer/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Precipitation' }));
    expect(screen.getByRole('img', { name: 'Historical precipitation chart' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Temperature anomaly' }));
    expect(screen.getByRole('img', { name: 'Historical temperature anomaly chart' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Hot days' }));
    expect(screen.getByRole('img', { name: 'Historical hot days chart' })).toBeInTheDocument();

    await user.selectOptions(screen.getByRole('combobox', { name: 'City' }), london.latitude.toFixed(3) + ',' + london.longitude.toFixed(3));
    await screen.findByRole('heading', { name: 'London, 2016–2025' });
    await user.click(screen.getByRole('button', { name: 'Show all years' }));
    await screen.findByRole('heading', { name: 'London, 2010–2025' });

    await user.selectOptions(screen.getByRole('combobox', { name: 'Start year' }), '2025');
    await screen.findByRole('heading', { name: 'London, 2025–2025' });
    expect(screen.getByText('Select at least two years')).toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Start year' }), '2024');
    await screen.findByRole('heading', { name: 'London, 2024–2025' });
    await user.selectOptions(screen.getByRole('combobox', { name: 'End year' }), '2024');
    await screen.findByRole('heading', { name: 'London, 2024–2024' });
  });

  test('retries after an error', async () => {
    const { state } = server(true);
    const user = userEvent.setup();
    render(<Harness />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Historical data unavailable');
    expect(screen.getByRole('button', { name: 'Export historical CSV' })).toBeDisabled();
    state.fail = false;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('img', { name: 'Historical mean temperature chart' })).toBeInTheDocument();
  });

  test('exports annual history as CSV', async () => {
    server();
    const create = vi.fn(() => 'blob:history');
    const revoke = vi.fn();
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = create;
    URL.revokeObjectURL = revoke;
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe('climate-history-2016-2025.csv');
    });
    try {
      render(<Harness />);
      await screen.findByRole('img');
      await userEvent.setup().click(screen.getByRole('button', { name: 'Export historical CSV' }));
      expect(click).toHaveBeenCalledOnce();
      expect(create).toHaveBeenCalledOnce();
      expect(revoke).toHaveBeenCalledWith('blob:history');
      const data = history(2024, 2025);
      data.annual[0]!.meanTemperature = null;
      const csv = historicalCsv(data);
      expect(csv).toContain('2024,,43,0,700,60,50');
      expect(csv.trim().split(String.fromCharCode(10))).toHaveLength(3);
    } finally {
      click.mockRestore();
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });

  test('shows missing values and describes different temperature changes', async () => {
    const user = userEvent.setup();
    const data = history(2023, 2025, { ...delhi, country: '' });
    data.source = 'live';
    data.summary.halfPeriodDifference = -1;
    data.seasonality[0] = { month: 1, meanTemperature: null, precipitation: null };
    data.annual[1]!.meanTemperature = null;

    const respond = (value: HistoricalReport) =>
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(value))));
    respond(data);
    const props = { cities: [], selected: data.location, setSelected: vi.fn(), favorites: [], setFavorites: vi.fn() };
    const first = render(<HistoricalClimate {...props} />);
    expect(await screen.findByText(/1°C cooler/)).toBeInTheDocument();
    expect(screen.getByText(/Open-Meteo archive/)).toBeInTheDocument();
    first.unmount();

    data.summary.halfPeriodDifference = 0;
    respond(data);
    const second = render(<HistoricalClimate {...props} />);
    expect(await screen.findByText(/as warm as the earlier part/)).toBeInTheDocument();
    second.unmount();

    const empty = history(2024, 2025);
    empty.annual = empty.annual.map((a) => ({ ...a, meanTemperature: null, temperatureAnomaly: null, precipitation: null }));
    empty.summary = { ...empty.summary, meanTemperature: null, temperatureTrendPerDecade: null,
      halfPeriodDifference: null, averagePrecipitation: null, warmest: null };
    respond(empty);
    render(<HistoricalClimate {...props} selected={delhi} />);
    expect(await screen.findByText('No historical observations for this metric.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Precipitation' }));
    expect(screen.getByText('No historical observations for this metric.')).toBeInTheDocument();
  });

  test('breaks the annual chart line at missing observations', () => {
    const data = history(2020, 2023);
    data.annual[1]!.meanTemperature = null;
    const { container } = render(<HistoricalChart report={data} metric="meanTemperature" />);
    expect(container.querySelector('path')!.getAttribute('d')!.match(/M/g)).toHaveLength(2);
    expect(container.querySelectorAll('circle')).toHaveLength(3);
  });

  test('opens from the dashboard navigation', async () => {
    const { fetchMock } = installBackend(true);
    const original = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init) => {
      const path = String(input);
      if (path === '/api/modules') {
        return new Response(JSON.stringify({ modules: [
          { id: 'history', title: 'Historical climate trends', description: '', path: '/api/modules/history' },
        ] }));
      }
      if (path.startsWith('/api/modules/history/report')) return new Response(JSON.stringify(history()));
      return original(input, init);
    });
    render(<App />);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Historical climate trends' })).toBeInTheDocument());
    expect(await screen.findByRole('img', { name: 'Historical mean temperature chart' })).toBeInTheDocument();
  });
});
