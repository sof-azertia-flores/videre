import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { KeyRound } from 'lucide-react';
import { api, message, save, saved, useShelf } from './data.ts';
import { Context, type Layer, type Theme } from './context.ts';
import { Brand } from './ui.tsx';
import { Dialogs } from './Dialogs.tsx';
import { LibraryView } from './Library.tsx';
import { useLocation } from './navigation.ts';
import { Reader } from './Reader.tsx';
import './base.css';
import './library.css';
import './dialogs.css';
import './reader.css';

function Unlock({ onSuccess }: { onSuccess: () => Promise<void> }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      await api('/api/session', 'POST', { password });
      await onSuccess();
    } catch (err) {
      setError(message(err));
    }
  }
  return (
    <form onSubmit={submit}>
      <h1>Unlock your library</h1>
      <input
        name="password"
        aria-label="Library password"
        placeholder="Library password"
        type="password"
        required
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <button className="primary">
        <KeyRound size={17} />
        Unlock
      </button>
    </form>
  );
}

function App() {
  const shelf = useShelf();
  const { library, locked, error, refresh } = shelf;
  const url = useLocation();
  const [layer, open] = useState<Layer | null>(null);
  const [theme, setTheme] = useState<Theme>(() => saved('theme', 'paper'));
  const [toast, setToast] = useState('');
  const timer = useRef<number>(0);
  const notify = useCallback((text: string) => {
    window.clearTimeout(timer.current);
    setToast(text);
    timer.current = window.setTimeout(() => setToast(''), 2800);
  }, []);
  useEffect(() => {
    const warning = (e: Event) => notify((e as CustomEvent).detail);
    window.addEventListener('videre-warning', warning);
    return () => window.removeEventListener('videre-warning', warning);
  }, [notify]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    const color = getComputedStyle(document.documentElement).getPropertyValue('--bg');
    document.querySelector('meta[name="theme-color"]')!.setAttribute('content', color.trim());
    save('theme', theme);
  }, [theme]);
  if (!library)
    return (
      <div className="initial">
        <Brand />
        {locked ? (
          <Unlock onSuccess={refresh} />
        ) : error ? (
          <>
            <p>{error}</p>
            <button className="primary" onClick={refresh}>
              Try again
            </button>
          </>
        ) : (
          <div className="spinner" aria-label="Loading library" />
        )}
      </div>
    );
  const match = /^\/read\/([^/]+)\/(\d+)\/(\d+)$/.exec(url.pathname);
  return (
    <Context.Provider value={{ ...shelf, library, open, notify, theme, setTheme }}>
      {match ? (
        <Reader
          key={match[1] + '/' + match[2]}
          id={match[1]}
          version={Number(match[2])}
          page={Number(match[3])}
          part={Number(url.searchParams.get('part')) || 0}
        />
      ) : (
        <LibraryView url={url} />
      )}
      {layer && <Dialogs layer={layer} />}
      {toast && (
        <div className="toast" role="status">
          <span>{toast}</span>
        </div>
      )}
    </Context.Provider>
  );
}

if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => console.warn('Offline mode unavailable.'));
}
createRoot(document.getElementById('root')!).render(<App />);
