// Cloudflare Worker for the crawl's shared data: pint prices, half-pint counts, ratings,
// check-ins, notes and the day's schedule. The static site is served from ./dist; this only handles /api/*.
//
// All data lives in a single SQLite-backed Durable Object, which also holds a WebSocket
// to every open phone and pushes the full state whenever anything changes.
//
// The crawl happens every year, so everything is stored against its year. Changes always
// go to the current year; earlier years are kept, read-only, for comparison
// (GET /api/history, GET /api/state?year=2026).
//
// Everyone signs in by picking their name and entering the PIN, which is the current
// year. It is there to keep strangers from scribbling on the scores, not to be secret.
import { DurableObject } from 'cloudflare:workers';
import pubs from '../src/data/pubs.json';
import participants from '../src/data/participants.json';
import {
  CAN_RECORD_FOR_OTHERS,
  DEFAULT_SCHEDULE,
  MAX_NOTE_LENGTH,
  MAX_SCORE,
  SECRET_RATERS,
  invalidChange,
  type CategoryId,
  type Change,
  type CrawlState,
  type SecretRating,
} from '../src/lib/scoring';

interface Env {
  CRAWL: DurableObjectNamespace<Crawl>;
}

const PUB_IDS = new Set(pubs.map((pub) => pub.id));
const PERSON_IDS = new Set(participants.map((person) => person.id));

/** The current year in London: the crawl being recorded, and also the sign-in PIN. */
const currentYear = () =>
  Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric' }).format(new Date()));

const MAX_FAILED_PINS = 5;
const LOCKOUT_MS = 5 * 60 * 1000;

export class Crawl extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS yearly_pints (
        year INTEGER NOT NULL, pub TEXT NOT NULL, pence INTEGER NOT NULL, person TEXT NOT NULL, at INTEGER NOT NULL,
        PRIMARY KEY (year, pub)
      );
      CREATE TABLE IF NOT EXISTS yearly_ratings (
        year INTEGER NOT NULL, pub TEXT NOT NULL, person TEXT NOT NULL, category TEXT NOT NULL, score INTEGER NOT NULL,
        PRIMARY KEY (year, pub, person, category)
      );
      CREATE TABLE IF NOT EXISTS yearly_visits (
        year INTEGER NOT NULL, pub TEXT NOT NULL, person TEXT NOT NULL, at INTEGER NOT NULL,
        PRIMARY KEY (year, pub)
      );
      CREATE TABLE IF NOT EXISTS yearly_notes (
        year INTEGER NOT NULL, pub TEXT NOT NULL, person TEXT NOT NULL, text TEXT NOT NULL,
        PRIMARY KEY (year, pub, person)
      );
      CREATE TABLE IF NOT EXISTS yearly_drinks (
        year INTEGER NOT NULL, pub TEXT NOT NULL, person TEXT NOT NULL, halves INTEGER NOT NULL,
        PRIMARY KEY (year, pub, person)
      );
      CREATE TABLE IF NOT EXISTS yearly_toilets (
        year INTEGER NOT NULL, pub TEXT NOT NULL, person TEXT NOT NULL, trips INTEGER NOT NULL,
        PRIMARY KEY (year, pub, person)
      );
      CREATE TABLE IF NOT EXISTS yearly_secret_ratings (
        year INTEGER NOT NULL, pub TEXT NOT NULL, person TEXT NOT NULL, score INTEGER NOT NULL, comment TEXT NOT NULL,
        PRIMARY KEY (year, pub, person)
      );
      CREATE TABLE IF NOT EXISTS yearly_settings (
        year INTEGER NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL,
        PRIMARY KEY (year, key)
      );
      CREATE TABLE IF NOT EXISTS pin_failures (
        person TEXT PRIMARY KEY, count INTEGER NOT NULL, locked_until INTEGER NOT NULL
      );
    `);
    this.migrateFromSingleYearTables();
  }

  /** The first version (2026 only) had no year column; move anything it stored into 2026. */
  private migrateFromSingleYearTables() {
    const sql = this.ctx.storage.sql;
    const exists = (table: string) =>
      sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", table).toArray().length > 0;
    if (exists('pints')) {
      sql.exec('INSERT OR IGNORE INTO yearly_pints (year, pub, pence, person, at) SELECT 2026, pub, pence, person, at FROM pints');
      sql.exec('DROP TABLE pints');
    }
    if (exists('ratings')) {
      sql.exec('INSERT OR IGNORE INTO yearly_ratings (year, pub, person, category, score) SELECT 2026, pub, person, category, score FROM ratings');
      sql.exec('DROP TABLE ratings');
    }
  }

  /** Every year that has anything recorded, plus the current one, newest first. */
  years(): number[] {
    const rows = this.ctx.storage.sql
      .exec('SELECT year FROM yearly_pints UNION SELECT year FROM yearly_ratings UNION SELECT year FROM yearly_visits')
      .toArray();
    return [...new Set([currentYear(), ...rows.map((row) => row.year as number)])].sort((a, b) => b - a);
  }

  /** Every year's crawl, newest first, for comparing prices and scores over time. */
  history(): CrawlState[] {
    return this.years().map((year) => this.state(year));
  }

  state(year = currentYear()): CrawlState {
    const sql = this.ctx.storage.sql;

    const pints: CrawlState['pints'] = {};
    for (const row of sql.exec('SELECT pub, pence, person, at FROM yearly_pints WHERE year = ?', year)) {
      pints[row.pub as string] = { pence: row.pence as number, by: row.person as string, at: row.at as number };
    }

    const ratings = sql
      .exec('SELECT pub, person, category, score FROM yearly_ratings WHERE year = ?', year)
      .toArray()
      .map((row) => ({
        pub: row.pub as string,
        person: row.person as string,
        category: row.category as CategoryId,
        score: row.score as number,
      }));

    const visits: CrawlState['visits'] = {};
    for (const row of sql.exec('SELECT pub, person, at FROM yearly_visits WHERE year = ?', year)) {
      visits[row.pub as string] = { at: row.at as number, by: row.person as string };
    }

    const notes = sql
      .exec('SELECT pub, person, text FROM yearly_notes WHERE year = ?', year)
      .toArray()
      .map((row) => ({ pub: row.pub as string, person: row.person as string, text: row.text as string }));

    const drinks = sql
      .exec('SELECT pub, person, halves FROM yearly_drinks WHERE year = ?', year)
      .toArray()
      .map((row) => ({ pub: row.pub as string, person: row.person as string, halves: row.halves as number }));

    const toilets = sql
      .exec('SELECT pub, person, trips FROM yearly_toilets WHERE year = ?', year)
      .toArray()
      .map((row) => ({ pub: row.pub as string, person: row.person as string, trips: row.trips as number }));

    const schedule = { ...DEFAULT_SCHEDULE };
    for (const row of sql.exec('SELECT key, value FROM yearly_settings WHERE year = ?', year)) {
      if (row.key === 'start') schedule.start = row.value as string;
      if (row.key === 'minutesPerPub') schedule.minutesPerPub = Number(row.value);
    }

    return { year, pints, ratings, visits, notes, drinks, toilets, schedule };
  }

  /** Checks a person's PIN, locking them out for a while after too many wrong guesses. */
  checkPin(person: string, pin: string): 'ok' | 'wrong' | 'locked' {
    const expected = String(currentYear());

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

  /** Applies one validated change to the current year and tells every phone. */
  change(person: string, change: Change): CrawlState {
    const sql = this.ctx.storage.sql;
    const year = currentYear();
    const now = Date.now();

    switch (change.type) {
      case 'pint':
        if (change.pence === null) sql.exec('DELETE FROM yearly_pints WHERE year = ? AND pub = ?', year, change.pub);
        else {
          sql.exec(
            'INSERT OR REPLACE INTO yearly_pints (year, pub, pence, person, at) VALUES (?, ?, ?, ?, ?)',
            year, change.pub, change.pence, person, now,
          );
        }
        break;

      case 'rating':
        if (change.score === 0) {
          sql.exec(
            'DELETE FROM yearly_ratings WHERE year = ? AND pub = ? AND person = ? AND category = ?',
            year, change.pub, person, change.category,
          );
        } else {
          sql.exec(
            'INSERT OR REPLACE INTO yearly_ratings (year, pub, person, category, score) VALUES (?, ?, ?, ?, ?)',
            year, change.pub, person, change.category, change.score,
          );
        }
        break;

      case 'visit': {
        if (!change.visited) {
          sql.exec('DELETE FROM yearly_visits WHERE year = ? AND pub = ?', year, change.pub);
          break;
        }
        // A check-in made offline arrives late, so trust the phone's time unless it is in the future.
        const at = change.at > 0 && change.at <= now + 60_000 ? Math.round(change.at) : now;
        sql.exec(
          'INSERT OR REPLACE INTO yearly_visits (year, pub, person, at) VALUES (?, ?, ?, ?)',
          year, change.pub, person, at,
        );
        break;
      }

      case 'note': {
        const text = change.text.trim();
        if (!text) sql.exec('DELETE FROM yearly_notes WHERE year = ? AND pub = ? AND person = ?', year, change.pub, person);
        else {
          sql.exec(
            'INSERT OR REPLACE INTO yearly_notes (year, pub, person, text) VALUES (?, ?, ?, ?)',
            year, change.pub, person, text,
          );
        }
        break;
      }

      case 'halves':
        if (change.halves === 0) {
          sql.exec('DELETE FROM yearly_drinks WHERE year = ? AND pub = ? AND person = ?', year, change.pub, change.for ?? person);
        } else {
          sql.exec(
            'INSERT OR REPLACE INTO yearly_drinks (year, pub, person, halves) VALUES (?, ?, ?, ?)',
            year, change.pub, change.for ?? person, change.halves,
          );
        }
        break;

      case 'toilet':
        if (change.trips === 0) {
          sql.exec('DELETE FROM yearly_toilets WHERE year = ? AND pub = ? AND person = ?', year, change.pub, change.for ?? person);
        } else {
          sql.exec(
            'INSERT OR REPLACE INTO yearly_toilets (year, pub, person, trips) VALUES (?, ?, ?, ?)',
            year, change.pub, change.for ?? person, change.trips,
          );
        }
        break;

      case 'schedule':
        sql.exec("INSERT OR REPLACE INTO yearly_settings (year, key, value) VALUES (?, 'start', ?)", year, change.start);
        sql.exec(
          "INSERT OR REPLACE INTO yearly_settings (year, key, value) VALUES (?, 'minutesPerPub', ?)",
          year, String(change.minutesPerPub),
        );
        break;
    }
    return this.broadcast();
  }

  /** The secret ratings for a year. Never broadcast: the Worker only hands them to the raters. */
  secretRatings(year = currentYear()): SecretRating[] {
    return this.ctx.storage.sql
      .exec('SELECT pub, person, score, comment FROM yearly_secret_ratings WHERE year = ?', year)
      .toArray()
      .map((row) => ({ pub: row.pub as string, person: row.person as string, score: row.score as number, comment: row.comment as string }));
  }

  /** Saves one rater's secret score (0 for none) and comment for a pub; clearing both removes it. */
  setSecretRating(person: string, pub: string, score: number, comment: string): SecretRating[] {
    const sql = this.ctx.storage.sql;
    const year = currentYear();
    if (score === 0 && !comment) {
      sql.exec('DELETE FROM yearly_secret_ratings WHERE year = ? AND pub = ? AND person = ?', year, pub, person);
    } else {
      sql.exec(
        'INSERT OR REPLACE INTO yearly_secret_ratings (year, pub, person, score, comment) VALUES (?, ?, ?, ?, ?)',
        year, pub, person, score, comment,
      );
    }
    return this.secretRatings(year);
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
} as const;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return error(404, 'Not found.');

    // One object holds every year's crawl. (Its name predates per-year storage; changing it would orphan the data.)
    const crawl = env.CRAWL.getByName('sspc-2026');
    const route = `${request.method} ${url.pathname}`;

    if (route === 'GET /api/ws') return crawl.fetch(request);
    if (route === 'GET /api/history') return json({ years: await crawl.history() });
    if (route === 'GET /api/state') {
      // ?year=2026 reads an earlier crawl; the default is this year's.
      const year = url.searchParams.get('year');
      if (year === null) return json(await crawl.state());
      if (!/^\d{4}$/.test(year)) return error(400, 'Year must be four digits.');
      return json(await crawl.state(Number(year)));
    }

    if (request.method !== 'POST') return error(404, 'Not found.');

    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
      if (!body || typeof body !== 'object') throw new Error();
    } catch {
      return error(400, 'Expected a JSON body.');
    }

    // Every write carries the person and their PIN.
    const { person, pin } = body;
    if (typeof person !== 'string' || !PERSON_IDS.has(person) || typeof pin !== 'string') {
      return error(400, 'Unknown person.');
    }
    const check = await crawl.checkPin(person, pin);
    if (check !== 'ok') return error(PIN_ERRORS[check][0], PIN_ERRORS[check][1]);

    if (route === 'POST /api/login') return json({ ok: true });

    if (route === 'POST /api/change') {
      const change = body.change as Change;
      const problem = invalidChange(change);
      if (problem) return error(400, problem);
      if (change.type !== 'schedule' && !PUB_IDS.has(change.pub)) return error(400, 'Unknown pub.');
      // Half pints and toilet trips can be logged for someone else, but only by those allowed to.
      const onBehalfOf = (change as { for?: unknown }).for;
      if (onBehalfOf !== undefined) {
        if (change.type !== 'halves' && change.type !== 'toilet') return error(400, 'Unknown change.');
        if (typeof onBehalfOf !== 'string' || !PERSON_IDS.has(onBehalfOf)) return error(400, 'Unknown person.');
        if (onBehalfOf !== person && !CAN_RECORD_FOR_OTHERS.includes(person)) return error(403, 'You can only record your own.');
      }
      return json(await crawl.change(person, change));
    }

    // The secret side-vote: read (and optionally set) by the raters only.
    if (route === 'POST /api/secret') {
      if (!SECRET_RATERS.includes(person)) return error(403, 'Not for you.');
      if (body.set === undefined) return json({ ratings: await crawl.secretRatings() });
      const { pub, score, comment } = (body.set ?? {}) as Record<string, unknown>;
      if (typeof pub !== 'string' || !PUB_IDS.has(pub)) return error(400, 'Unknown pub.');
      if (!Number.isInteger(score) || (score as number) < 0 || (score as number) > MAX_SCORE) return error(400, 'Bad score.');
      if (typeof comment !== 'string' || comment.length > MAX_NOTE_LENGTH) return error(400, 'Comment is too long.');
      return json({ ratings: await crawl.setSecretRating(person, pub, score as number, comment.trim()) });
    }

    return error(404, 'Not found.');
  },
} satisfies ExportedHandler<Env>;
