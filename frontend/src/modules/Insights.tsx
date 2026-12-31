import { useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api';
import { locationKey, sameLocation, type Insight } from '../types';
import type { ModuleProps } from './registry';

export function Insights({ cities, selected, setSelected }: ModuleProps) {
  const [history, setHistory] = useState<Insight[]>([]);
  const [question, setQuestion] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    api<{ insights: Insight[] }>('/modules/insights/history', { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setHistory(data.insights.slice().reverse()); })
      .catch((e) => { if (!controller.signal.aborted) setError(errorMessage(e)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  async function ask(text: string) {
    const q = text.trim();
    if (busy || q.length < 2) return;
    setBusy(true);
    setError('');
    try {
      const insight = await api<Insight>('/modules/insights/ask', {
        method: 'POST', body: { question: q, city: selected.name },
      });
      setHistory((h) => [...h, insight].slice(-20));
      setQuestion('');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function clear() {
    setBusy(true);
    setError('');
    try {
      await api<void>('/modules/insights/history', { method: 'DELETE' });
      setHistory([]);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void ask(question);
  }

  const options = cities.some((c) => sameLocation(c, selected)) ? cities : [...cities, selected];
  const suggestions = [
    'How is the air quality in ' + selected.name + '?',
    'When is the best time to go for a walk?',
    'Compare Delhi, Mumbai and London',
    'Will it rain over the next few days?',
  ];

  return (
    <div className="insights">
      <div className="page-head">
        <div>
          <p className="eyebrow">YOUR CLIMATE ASSISTANT</p>
          <h1>AI Climate Insights</h1>
          <p className="muted">Ask about local conditions, forecasts, outdoor plans or differences between cities.</p>
        </div>
        <div className="actions">
          <label className="inline-label">City
            <select value={locationKey(selected)} onChange={(e) => {
              const city = options.find((c) => locationKey(c) === e.target.value);
              if (city) setSelected(city);
            }}>
              {options.map((c) => <option key={locationKey(c)} value={locationKey(c)}>{c.name}</option>)}
            </select>
          </label>
          <button className="secondary" disabled={busy || loading || history.length === 0} onClick={() => void clear()}>Clear history</button>
        </div>
      </div>

      <section className="card conversation" aria-label="Conversation" aria-live="polite">
        {loading && <p role="status">Loading conversation…</p>}
        {!loading && history.length === 0 && (
          <div className="empty-chat">
            <div className="ai-orb" aria-hidden="true">✦</div>
            <h2>What would you like to know?</h2>
            <p className="muted">The assistant checks weather and air-quality tools before answering.</p>
          </div>
        )}
        {history.map((item) => (
          <article className="exchange" key={item.id}>
            <div className="question">{item.question}<small>{item.city}</small></div>
            <div className="answer">
              <div className="answer-label">✦ ClearSky <span>{item.mode === 'mock' ? 'Offline demo' : 'Gemini on Vertex AI'}</span></div>
              <p>{item.answer}</p>
              {item.trace.length > 0 && (
                <details>
                  <summary>{item.trace.length} tool {item.trace.length === 1 ? 'call' : 'calls'}: {item.trace.map((t) => t.tool).join(', ')}</summary>
                  <pre>{JSON.stringify(item.trace, null, 2)}</pre>
                </details>
              )}
            </div>
          </article>
        ))}
        {busy && <p className="muted" role="status">Please wait…</p>}
      </section>

      <div className="suggestions">
        {suggestions.map((s) => <button key={s} className="chip" disabled={busy || loading} onClick={() => void ask(s)}>{s}</button>)}
      </div>
      {error && <div className="error" role="alert">{error}</div>}
      <form className="ask-form card" onSubmit={submit}>
        <input aria-label="Your question" placeholder={'Ask about ' + selected.name + '…'} value={question}
          onChange={(e) => setQuestion(e.target.value)} minLength={2} maxLength={1000} required />
        <button className="primary" disabled={busy || loading || question.trim().length < 2}>Send</button>
      </form>
      <p className="disclaimer">For general information only. Follow local health advisories when air quality is poor.</p>
    </div>
  );
}
