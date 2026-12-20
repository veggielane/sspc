import { useCallback, useEffect, useState } from 'react';
import type { CategoryId, CrawlState } from '../lib/scoring';

/** Who is signed in on this phone. The PIN is sent with every change. */
export type Session = { person: string; pin: string };

const SESSION_KEY = 'sspc-session';

function loadSession(): Session | null {
  try {
    const session = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null');
    return typeof session?.person === 'string' && typeof session?.pin === 'string' ? session : null;
  } catch {
    return null;
  }
}

function saveSession(session: Session | null) {
  try {
    if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    // Private browsing: the sign-in just won't be remembered.
  }
}

async function post(path: string, body: unknown): Promise<{ ok: boolean; status: number; data: any }> {
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: 'No connection.' } };
  }
}

/**
 * Live pint prices and ratings, shared by everyone through the Worker in worker/index.ts.
 * `state` is null until the first message arrives; `online` is false while disconnected.
 */
export function useCrawl() {
  const [state, setState] = useState<CrawlState | null>(null);
  const [online, setOnline] = useState(false);
  const [session, setSession] = useState<Session | null>(loadSession);

  useEffect(() => {
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    const connect = () => {
      socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/ws`);
      socket.onmessage = (event) => {
        if (event.data === 'pong') return;
        try {
          setState(JSON.parse(event.data));
          setOnline(true);
        } catch {
          // Ignore anything that isn't a state update.
        }
      };
      socket.onclose = () => {
        setOnline(false);
        if (!stopped) retry = setTimeout(connect, 3000);
      };
      socket.onerror = () => socket?.close();
    };
    connect();

    // Phones drop sockets when the screen locks; reconnect as soon as the page is back.
    const onVisible = () => {
      if (document.visibilityState === 'visible' && socket?.readyState === WebSocket.CLOSED) {
        clearTimeout(retry);
        connect();
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      stopped = true;
      clearTimeout(retry);
      document.removeEventListener('visibilitychange', onVisible);
      socket?.close();
    };
  }, []);

  /** Returns an error message, or null when signed in. */
  const signIn = useCallback(async (person: string, pin: string): Promise<string | null> => {
    const result = await post('/api/login', { person, pin });
    if (!result.ok) return result.data.error ?? 'Could not sign in.';
    const next = { person, pin };
    saveSession(next);
    setSession(next);
    return null;
  }, []);

  const signOut = useCallback(() => {
    saveSession(null);
    setSession(null);
  }, []);

  /** Sends a change as the signed-in person. Returns an error message, or null on success. */
  const change = useCallback(
    async (path: string, body: object): Promise<string | null> => {
      if (!session) return 'Sign in first.';
      const result = await post(path, { ...body, ...session });
      if (result.ok) {
        setState(result.data);
        return null;
      }
      // The PIN is the year, so a remembered one stops working at New Year: sign out to re-enter it.
      if (result.status === 401) signOut();
      return result.data.error ?? 'Could not save.';
    },
    [session, signOut],
  );

  const setPint = useCallback((pub: string, pence: number | null) => change('/api/pint', { pub, pence }), [change]);
  const setRating = useCallback(
    (pub: string, category: CategoryId, score: number) => change('/api/rating', { pub, category, score }),
    [change],
  );

  return { state, online, session, signIn, signOut, setPint, setRating };
}

export type Crawl = ReturnType<typeof useCrawl>;
