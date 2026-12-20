// Cloudflare Worker for the crawl's shared data: pint prices, ratings, check-ins, notes,
// photos and the day's schedule. The static site is served from ./dist; this only handles /api/*.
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
  DEFAULT_SCHEDULE,
  MAX_PHOTOS_PER_PERSON_PER_PUB,
  MAX_PHOTO_BYTES,
  PHOTO_TYPES,
  invalidChange,
  type CategoryId,
  type Change,
  type CrawlState,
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
      CREATE TABLE IF NOT EXISTS yearly_photos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        year INTEGER NOT NULL, pub TEXT NOT NULL, person TEXT NOT NULL, at INTEGER NOT NULL,
        type TEXT NOT NULL, data BLOB NOT NULL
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

    // Photo bytes are fetched separately, by id, from /api/photo/:id.
    const photos = sql
      .exec('SELECT id, pub, person, at FROM yearly_photos WHERE year = ? ORDER BY at', year)
      .toArray()
      .map((row) => ({ id: row.id as number, pub: row.pub as string, person: row.person as string, at: row.at as number }));

    const schedule = { ...DEFAULT_SCHEDULE };
    for (const row of sql.exec('SELECT key, value FROM yearly_settings WHERE year = ?', year)) {
      if (row.key === 'start') schedule.start = row.value as string;
      if (row.key === 'minutesPerPub') schedule.minutesPerPub = Number(row.value);
    }

    return { year, pints, ratings, visits, notes, photos, schedule };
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

  /** Stores a photo for a pub. Returns the new state, or an error message. */
  addPhoto(person: string, pub: string, type: string, data: ArrayBuffer): CrawlState | string {
    const sql = this.ctx.storage.sql;
    const year = currentYear();
    const existing = sql
      .exec('SELECT COUNT(*) AS n FROM yearly_photos WHERE year = ? AND pub = ? AND person = ?', year, pub, person)
      .one().n as number;
    if (existing >= MAX_PHOTOS_PER_PERSON_PER_PUB) {
      return `That's the limit of ${MAX_PHOTOS_PER_PERSON_PER_PUB} photos each per pub. Delete one first.`;
    }
    sql.exec(
      'INSERT INTO yearly_photos (year, pub, person, at, type, data) VALUES (?, ?, ?, ?, ?, ?)',
      year, pub, person, Date.now(), type, data,
    );
    return this.broadcast();
  }

  /** Deletes one of your own photos from this year. */
  deletePhoto(person: string, id: number): CrawlState {
    this.ctx.storage.sql.exec('DELETE FROM yearly_photos WHERE id = ? AND person = ? AND year = ?', id, person, currentYear());
    return this.broadcast();
  }

  photo(id: number): { type: string; data: ArrayBuffer } | null {
    const row = this.ctx.storage.sql.exec('SELECT type, data FROM yearly_photos WHERE id = ?', id).toArray()[0];
    return row ? { type: row.type as string, data: row.data as ArrayBuffer } : null;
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

/** Decodes a data: URL from the phone into its type and bytes. */
function decodeImage(dataUrl: unknown): { type: string; data: ArrayBuffer } | null {
  if (typeof dataUrl !== 'string') return null;
  const match = /^data:([a-z/+.-]+);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match || !PHOTO_TYPES.includes(match[1])) return null;
  try {
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return { type: match[1], data: bytes.buffer };
  } catch {
    return null;
  }
}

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

    const photoId = /^\/api\/photo\/(\d{1,12})$/.exec(url.pathname);
    if (request.method === 'GET' && photoId) {
      const photo = await crawl.photo(Number(photoId[1]));
      if (!photo) return error(404, 'No such photo.');
      // A photo never changes once stored, so phones can keep it forever.
      return new Response(photo.data, {
        headers: { 'Content-Type': photo.type, 'Cache-Control': 'public, max-age=31536000, immutable' },
      });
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
      return json(await crawl.change(person, change));
    }

    if (route === 'POST /api/photo') {
      if (typeof body.pub !== 'string' || !PUB_IDS.has(body.pub)) return error(400, 'Unknown pub.');
      const image = decodeImage(body.image);
      if (!image) return error(400, 'That is not a photo this can store.');
      if (image.data.byteLength > MAX_PHOTO_BYTES) return error(413, 'That photo is too big.');
      const result = await crawl.addPhoto(person, body.pub, image.type, image.data);
      return typeof result === 'string' ? error(409, result) : json(result);
    }

    if (route === 'POST /api/photo/delete') {
      if (!Number.isInteger(body.id)) return error(400, 'No such photo.');
      return json(await crawl.deletePhoto(person, body.id as number));
    }

    return error(404, 'Not found.');
  },
} satisfies ExportedHandler<Env>;
