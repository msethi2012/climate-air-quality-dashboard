import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test } from 'vitest';
import { App } from './App';
import { installBackend, report } from './test/fixtures';
import { Chart } from './modules/Chart';
import { api, ApiError } from './api';

describe('ClearSky dashboard', () => {
  test('signs in with the demo account and signs out', async () => {
    installBackend();
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Use demo account' }));
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Delhi' })).toBeInTheDocument();
    expect(await screen.findByTestId('aqi')).toHaveTextContent('75');
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(sessionStorage.getItem('clearsky.token')).toBeNull();
  });

  test('shows login errors and registers a new user', async () => {
    const { fetchMock } = installBackend();
    const user = userEvent.setup();
    render(<App />);
    await user.type(screen.getByLabelText('Email'), 'person@example.com');
    await user.type(screen.getByLabelText('Password'), 'wrong-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect email or password.');
    await user.click(screen.getByRole('button', { name: 'Create an account' }));
    await user.type(screen.getByLabelText('Name'), 'Person');
    await user.clear(screen.getByLabelText('Password'));
    await user.type(screen.getByLabelText('Password'), 'good-password');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('heading', { name: 'Delhi' })).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/auth/register')).toBe(true);
  });

  test('searches cities, switches charts and manages saved cities', async () => {
    installBackend(true);
    const user = userEvent.setup();
    render(<App />);
    await screen.findByTestId('aqi');
    await user.type(screen.getByRole('textbox', { name: 'Search cities' }), 'Lon');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    const results = await screen.findByRole('region', { name: 'Search results' });
    await user.click(within(results).getByRole('button', { name: /London/ }));
    expect(await screen.findByRole('heading', { name: 'London' })).toBeInTheDocument();
    await screen.findByTestId('aqi');
    await user.click(screen.getByRole('button', { name: 'Temperature' }));
    expect(screen.getByRole('img', { name: 'Temperature over the next 24 hours' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save city' }));
    await user.click(await screen.findByRole('button', { name: 'Remove London' }));
    expect(await screen.findByText('Save a city to keep it close at hand.')).toBeInTheDocument();

    await user.clear(screen.getByRole('textbox', { name: 'Search cities' }));
    await user.type(screen.getByRole('textbox', { name: 'Search cities' }), 'Nowhere');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByText('No cities found.')).toBeInTheDocument();
  });

  test('asks the assistant and clears conversation history', async () => {
    installBackend(true);
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole('button', { name: 'Ask ClearSky AI' }));
    await screen.findByText('What would you like to know?');
    await user.type(screen.getByRole('textbox', { name: 'Your question' }), 'Is it safe outside?');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Air quality in Delhi is moderate.')).toBeInTheDocument();
    expect(screen.getByText(/1 tool call:/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear history' }));
    expect(await screen.findByText('What would you like to know?')).toBeInTheDocument();
  });

  test('returns to sign-in when a session expires', async () => {
    const { fetchMock } = installBackend(true);
    render(<App />);
    await screen.findByTestId('aqi');
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: 'Expired' } }), { status: 401 }));
    await expect(api('/auth/me')).rejects.toBeInstanceOf(ApiError);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeInTheDocument());
  });

  test('renders missing chart data and gaps', () => {
    const { rerender } = render(<Chart points={[]} field="usAqi" label="US AQI" unit="" color="#000" />);
    expect(screen.getByText('No hourly data available.')).toBeInTheDocument();
    const points = report().hourly.map((p, i) => ({ ...p, usAqi: i === 0 ? null : 0 }));
    rerender(<Chart points={points} field="usAqi" label="US AQI" unit="" color="#000" />);
    expect(screen.getByRole('img')).toBeInTheDocument();
  });
});
