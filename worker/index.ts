// Cloudflare Worker for the crawl's shared data: the price of a pint in each pub and
// everyone's ratings. The static site is served from ./dist; this only handles /api/*.
//
// All data lives in a single SQLite-backed Durable Object, which also holds a WebSocket
// to every open phone and pushes the full state whenever anything changes.
//
// Each person has their own PIN. PINs are a Worker secret called PINS, a JSON object
// such as {"chris":"1234","roberto":"5678","pete":"9012"} - never commit them.
import { DurableObject } from 'cloudflare:workers';
import pubs from '../src/data/pubs.json';
import participants from '../src/data/participants.json';
import { CATEGORIES, MAX_PINT_PENCE, MAX_SCORE, type CategoryId, type CrawlState } from '../src/lib/scoring';

interface Env {
  CRAWL: DurableObjectNamespace<Crawl>;
  PINS?: string;
}

const PUB_IDS = new Set(pubs.map((pub) => pub.id));
const PERSON_IDS = new Set(participants.map((person) => person.id));
const CATEGORY_IDS = new Set<string>(CATEGORIES.map((category) => category.id));

const MAX_FAILED_PINS = 5;
const LOCKOUT_MS = 5 * 60 * 1000;

export class Crawl extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS pints (
        pub TEXT PRIMARY KEY, pence INTEGER NOT NULL, person TEXT NOT NULL, at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS ratings (
        pub TEXT NOT NULL, person TEXT NOT NULL, category TEXT NOT NULL, score INTEGER NOT NULL,
        PRIMARY KEY (pub, person, category)
      );
      CREATE TABLE IF NOT EXISTS pin_failures (
        person TEXT PRIMARY KEY, count INTEGER NOT NULL, locked_until INTEGER NOT NULL
      );
    `);
  }

  state(): CrawlState {
    const sql = this.ctx.storage.sql;
    const pints: CrawlState['pints'] = {};
    for (const row of sql.exec('SELECT pub, pence, person, at FROM pints')) {
      pints[row.pub as string] = { pence: row.pence as number, by: row.person as string, at: row.at as number };
    }
    const ratings = sql
      .exec('SELECT pub, person, category, score FROM ratings')
      .toArray()
      .map((row) => ({
        pub: row.pub as string,
        person: row.person as string,
        category: row.category as CategoryId,
        score: row.score as number,
      }));
    return { pints, ratings };
  }

  /** Checks a person's PIN, locking them out for a while after too many wrong guesses. */
  checkPin(person: string, pin: string): 'ok' | 'wrong' | 'locked' | 'unconfigured' {
    let pins: Record<string, string>;
    try {
      pins = JSON.parse(this.env.PINS ?? '');
    } catch {
      return 'unconfigured';
    }
    const expected = pins[person];
    if (typeof expected !== 'string' || !expected) return 'unconfigured';

    const sql = this.ctx.storage.sql;
    const now = Date.now();
    const failure = sql.exec('SELECT count, locked_until FROM pin_failures WHERE person = ?', person).toArray()[0];
    if (failure && (failure.locked_until as number) > now) return 'locked';

    if (pin === expected) {
      sql.exec('DELETE FROM pin_failures WHERE person = ?', person);
      return 'ok';
    }

    const count = ((failure?.count as number | undefined) ?? 0) + 1;
    const locked = count >= MAX_FAILED_PINS;
    sql.exec(
      'INSERT OR REPLACE INTO pin_failures (person, count, locked_until) VALUES (?, ?, ?)',
      person,
      locked ? 0 : count,
      locked ? now + LOCKOUT_MS : 0,
    );
    return locked ? 'locked' : 'wrong';
  }

  /** Records the price of a pint in a pub; null clears it. */
  setPint(person: string, pub: string, pence: number | null): CrawlState {
    const sql = this.ctx.storage.sql;
    if (pence === null) sql.exec('DELETE FROM pints WHERE pub = ?', pub);
    else sql.exec('INSERT OR REPLACE INTO pints (pub, pence, person, at) VALUES (?, ?, ?, ?)', pub, pence, person, Date.now());
    return this.broadcast();
  }

  /** Records one person's score for one category in one pub; 0 clears it. */
  setRating(person: string, pub: string, category: string, score: number): CrawlState {
    const sql = this.ctx.storage.sql;
    if (score === 0) sql.exec('DELETE FROM ratings WHERE pub = ? AND person = ? AND category = ?', pub, person, category);
    else sql.exec('INSERT OR REPLACE INTO ratings (pub, person, category, score) VALUES (?, ?, ?, ?)', pub, person, category, score);
    return this.broadcast();
  }

  private broadcast(): CrawlState {
    const state = this.state();
    const message = JSON.stringify(state);
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(message);
      } catch {
        // The phone has gone away; its socket is cleaned up on close.
      }
    }
    return state;
  }

  /** WebSocket upgrade: each phone gets the current state, then every later change. */
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    const { 0: client, 1: server } = new WebSocketPair();
    // Hibernatable, so the object can sleep between changes while phones stay connected.
    this.ctx.acceptWebSocket(server);
    server.send(JSON.stringify(this.state()));
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(socket: WebSocket, message: string | ArrayBuffer) {
    if (message === 'ping') socket.send('pong');
  }

  webSocketClose(socket: WebSocket, code: number) {
    try {
      socket.close(code === 1005 || code === 1006 ? 1000 : code);
    } catch {
      // Already closed.
    }
  }
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const error = (status: number, message: string) => json({ error: message }, status);

const PIN_ERRORS = {
  wrong: [401, 'Wrong PIN.'],
  locked: [429, 'Too many wrong PINs. Try again in a few minutes.'],
  unconfigured: [503, 'PINs have not been set up on the server yet.'],
} as const;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return error(404, 'Not found.');

    // One object holds the whole crawl.
    const crawl = env.CRAWL.getByName('sspc-2026');
    const route = `${request.method} ${url.pathname}`;

    if (route === 'GET /api/ws') return crawl.fetch(request);
    if (route === 'GET /api/state') return json(await crawl.state());

    if (request.method !== 'POST') return error(404, 'Not found.');

    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
      if (!body || typeof body !== 'object') throw new Error();
    } catch {
      return error(400, 'Expected a JSON body.');
    }

    // Every write carries the person and their PIN.
    const { person, pin, pub } = body;
    if (typeof person !== 'string' || !PERSON_IDS.has(person) || typeof pin !== 'string') {
      return error(400, 'Unknown person.');
    }
    const check = await crawl.checkPin(person, pin);
    if (check !== 'ok') return error(PIN_ERRORS[check][0], PIN_ERRORS[check][1]);

    if (route === 'POST /api/login') return json({ ok: true });

    if (typeof pub !== 'string' || !PUB_IDS.has(pub)) return error(400, 'Unknown pub.');

    if (route === 'POST /api/pint') {
      const { pence } = body;
      const valid = pence === null || (Number.isInteger(pence) && (pence as number) > 0 && (pence as number) <= MAX_PINT_PENCE);
      if (!valid) return error(400, 'That price does not look right.');
      return json(await crawl.setPint(person, pub, pence as number | null));
    }

    if (route === 'POST /api/rating') {
      const { category, score } = body;
      if (typeof category !== 'string' || !CATEGORY_IDS.has(category)) return error(400, 'Unknown category.');
      if (!Number.isInteger(score) || (score as number) < 0 || (score as number) > MAX_SCORE) {
        return error(400, `Scores are whole numbers from 1 to ${MAX_SCORE}.`);
      }
      return json(await crawl.setRating(person, pub, category, score as number));
    }

    return error(404, 'Not found.');
  },
} satisfies ExportedHandler<Env>;
