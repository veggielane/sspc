import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { applyChange, type Change, type CrawlState } from '../lib/scoring';

/** Who is signed in on this phone. The PIN is sent with every change. */
export type Session = { person: string; pin: string };

/** A change made while offline, waiting to be sent. */
type Pending = { change: Change; person: string; pin: string };

const SESSION_KEY = 'sspc-session';
const STATE_KEY = 'sspc-state';
const OUTBOX_KEY = 'sspc-outbox';

function load<T>(key: string, fallback: T): T {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null');
    return value ?? fallback;
  } catch {
    return fallback;
  }
}

function save(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private browsing or full storage: carry on without remembering.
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
    // status 0: the request never reached the server.
    return { ok: false, status: 0, data: { error: 'No connection.' } };
  }
}

/**
 * Everything recorded on the crawl, shared live by everyone through the Worker in worker/index.ts.
 *
 * Works offline: the last known state is remembered on the phone, and changes made without
 * signal are shown straight away, queued, and sent when the connection comes back.
 * `state` is null only if nothing has ever been loaded on this phone.
 */
export function useCrawl() {
  const [server, setServer] = useState<CrawlState | null>(() => load<CrawlState | null>(STATE_KEY, null));
  const [outbox, setOutbox] = useState<Pending[]>(() => load<Pending[]>(OUTBOX_KEY, []));
  const [online, setOnline] = useState(false);
  const [session, setSession] = useState<Session | null>(() => load<Session | null>(SESSION_KEY, null));

  const receive = useCallback((next: CrawlState) => {
    setServer(next);
    save(STATE_KEY, next);
  }, []);

  const outboxRef = useRef(outbox);
  const updateOutbox = useCallback((next: Pending[]) => {
    outboxRef.current = next;
    setOutbox(next);
    save(OUTBOX_KEY, next.length ? next : null);
  }, []);

  /** Sends queued changes, oldest first, stopping if the connection drops again. */
  const flushing = useRef(false);
  const flush = useCallback(async () => {
    if (flushing.current) return;
    flushing.current = true;
    try {
      while (outboxRef.current.length) {
        const [first, ...rest] = outboxRef.current;
        const result = await post('/api/change', { person: first.person, pin: first.pin, change: first.change });
        if (result.status === 0) return; // still offline; try again later
        // Sent, or rejected for good (e.g. the pub was removed): either way it leaves the queue.
        updateOutbox(rest);
        if (result.ok) receive(result.data);
      }
    } finally {
      flushing.current = false;
    }
  }, [receive, updateOutbox]);

  useEffect(() => {
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    const connect = () => {
      socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/ws`);
      socket.onmessage = (event) => {
        if (event.data === 'pong') return;
        try {
          receive(JSON.parse(event.data));
          setOnline(true);
          void flush();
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

    // Phones drop sockets when the screen locks or signal goes; reconnect as soon as they're back.
    const reconnect = () => {
      if (document.visibilityState === 'visible' && socket?.readyState === WebSocket.CLOSED) {
        clearTimeout(retry);
        connect();
      }
    };
    document.addEventListener('visibilitychange', reconnect);
    window.addEventListener('online', reconnect);

    return () => {
      stopped = true;
      clearTimeout(retry);
      document.removeEventListener('visibilitychange', reconnect);
      window.removeEventListener('online', reconnect);
      socket?.close();
    };
  }, [receive, flush]);

  // While changes are waiting, keep trying: a phone that regains signal doesn't always say so.
  useEffect(() => {
    if (!outbox.length) return;
    const retry = () => void flush();
    const timer = setInterval(retry, 5000);
    window.addEventListener('online', retry);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', retry);
    };
  }, [outbox.length, flush]);

  // What to show: the server's state with any unsent changes applied on top.
  const state = useMemo(
    () => (server ? outbox.reduce((current, pending) => applyChange(current, pending.change, pending.person), server) : null),
    [server, outbox],
  );

  /** Returns an error message, or null when signed in. */
  const signIn = useCallback(async (person: string, pin: string): Promise<string | null> => {
    const result = await post('/api/login', { person, pin });
    if (!result.ok) return result.data.error ?? 'Could not sign in.';
    const next = { person, pin };
    save(SESSION_KEY, next);
    setSession(next);
    return null;
  }, []);

  const signOut = useCallback(() => {
    save(SESSION_KEY, null);
    setSession(null);
  }, []);

  /** Handles the reply to anything sent as the signed-in person. Returns an error message, or null. */
  const settle = useCallback(
    (result: { ok: boolean; status: number; data: any }): string | null => {
      if (result.ok) {
        receive(result.data);
        return null;
      }
      // The PIN is the year, so a remembered one stops working at New Year: sign out to re-enter it.
      if (result.status === 401) signOut();
      return result.data.error ?? 'Could not save.';
    },
    [receive, signOut],
  );

  /** Makes a change as the signed-in person. Offline, it is queued. Returns an error message, or null. */
  const change = useCallback(
    async (next: Change): Promise<string | null> => {
      if (!session) return 'Sign in first.';
      // Keep changes in order: if some are already waiting, this one joins the queue.
      if (outboxRef.current.length) {
        updateOutbox([...outboxRef.current, { change: next, ...session }]);
        void flush();
        return null;
      }
      const result = await post('/api/change', { ...session, change: next });
      if (result.status === 0) {
        updateOutbox([...outboxRef.current, { change: next, ...session }]);
        return null;
      }
      return settle(result);
    },
    [session, settle, flush, updateOutbox],
  );

  /** Uploads a photo (a data: URL). Needs a connection - photos are too big to queue. */
  const addPhoto = useCallback(
    async (pub: string, image: string): Promise<string | null> => {
      if (!session) return 'Sign in first.';
      const result = await post('/api/photo', { ...session, pub, image });
      return result.status === 0 ? 'No signal — try the photo again when you have a connection.' : settle(result);
    },
    [session, settle],
  );

  const deletePhoto = useCallback(
    async (id: number): Promise<string | null> => {
      if (!session) return 'Sign in first.';
      return settle(await post('/api/photo/delete', { ...session, id }));
    },
    [session, settle],
  );

  return { state, online, pending: outbox.length, session, signIn, signOut, change, addPhoto, deletePhoto };
}

export type Crawl = ReturnType<typeof useCrawl>;
