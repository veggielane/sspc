// Shared between the site and the Worker (worker/index.ts).

/** What each person rates in each pub, out of MAX_SCORE. Add or rename categories here. */
export const CATEGORIES = [
  { id: 'beer', label: 'Beer' },
  { id: 'atmosphere', label: 'Atmosphere' },
  { id: 'service', label: 'Service' },
] as const;

export type CategoryId = (typeof CATEGORIES)[number]['id'];

export const MAX_SCORE = 5;

/** The only drink that counts. */
export const DRINK = 'Pure Brewed Lager';

/** Highest pint price accepted, in pence, to catch typos. */
export const MAX_PINT_PENCE = 2000;

export const MAX_NOTE_LENGTH = 280;

/** Most half pints one person can log in one pub, to catch a stuck finger. */
export const MAX_HALVES = 20;

/** Most toilet trips one person can log in one pub, to catch a stuck finger. */
export const MAX_TOILET_TRIPS = 20;

/**
 * The secret side-vote: the raters score the target in each pub and can leave a comment.
 * Only the raters can read or write these (POST /api/secret); they are never part of CrawlState.
 */
export const SECRET_TARGET = 'pete';
export const SECRET_RATERS: readonly string[] = ['chris', 'roberto'];
export type SecretRating = { pub: string; person: string; score: number; comment: string };

/** People who can log half pints and toilet trips on behalf of the others (the `for` field of a change). */
export const CAN_RECORD_FOR_OTHERS: readonly string[] = ['chris'];

/** The plan for the day: when the first pint is, and how long to spend in each pub. */
export type Schedule = { start: string; minutesPerPub: number };
export const DEFAULT_SCHEDULE: Schedule = { start: '12:00', minutesPerPub: 30 };

export type Pint = { pence: number; by: string; at: number };
export type Rating = { pub: string; person: string; category: CategoryId; score: number };
export type Visit = { at: number; by: string };
export type Note = { pub: string; person: string; text: string };
/** How many half pints one person has had in one pub. */
export type Drink = { pub: string; person: string; halves: number };
/** How many times one person has been to the toilet in one pub. */
export type ToiletTrips = { pub: string; person: string; trips: number };

/** Everything recorded on one year's crawl; sent in full to every phone whenever it changes. */
export type CrawlState = {
  year: number;
  pints: Record<string, Pint>;
  ratings: Rating[];
  /** When the group arrived at each pub. */
  visits: Record<string, Visit>;
  notes: Note[];
  drinks: Drink[];
  toilets: ToiletTrips[];
  schedule: Schedule;
};

/** One edit made by a signed-in person. Sent to POST /api/change; also queued on the phone while offline. */
export type Change =
  | { type: 'pint'; pub: string; pence: number | null }
  | { type: 'rating'; pub: string; category: CategoryId; score: number }
  | { type: 'visit'; pub: string; visited: boolean; at: number }
  | { type: 'note'; pub: string; text: string }
  | { type: 'halves'; pub: string; halves: number; for?: string }
  | { type: 'toilet'; pub: string; trips: number; for?: string }
  | { type: 'schedule'; start: string; minutesPerPub: number };

/** Returns what is wrong with a change, or null if it is fine. Used by the Worker; pub ids are checked there. */
export function invalidChange(change: Change): string | null {
  switch (change?.type) {
    case 'pint':
      return change.pence === null || (Number.isInteger(change.pence) && change.pence > 0 && change.pence <= MAX_PINT_PENCE)
        ? null
        : 'That price does not look right.';
    case 'rating':
      if (!CATEGORIES.some((category) => category.id === change.category)) return 'Unknown category.';
      return Number.isInteger(change.score) && change.score >= 0 && change.score <= MAX_SCORE
        ? null
        : `Scores are whole numbers from 1 to ${MAX_SCORE}.`;
    case 'visit':
      return typeof change.visited === 'boolean' && Number.isFinite(change.at) ? null : 'Bad check-in.';
    case 'note':
      return typeof change.text === 'string' && change.text.length <= MAX_NOTE_LENGTH
        ? null
        : `Notes can be up to ${MAX_NOTE_LENGTH} characters.`;
    case 'halves':
      return Number.isInteger(change.halves) && change.halves >= 0 && change.halves <= MAX_HALVES
        ? null
        : `Half pints are whole numbers from 0 to ${MAX_HALVES}.`;
    case 'toilet':
      return Number.isInteger(change.trips) && change.trips >= 0 && change.trips <= MAX_TOILET_TRIPS
        ? null
        : `Toilet trips are whole numbers from 0 to ${MAX_TOILET_TRIPS}.`;
    case 'schedule':
      if (typeof change.start !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(change.start)) return 'Start time must look like 12:00.';
      return Number.isInteger(change.minutesPerPub) && change.minutesPerPub >= 5 && change.minutesPerPub <= 180
        ? null
        : 'Time per pub must be between 5 and 180 minutes.';
    default:
      return 'Unknown change.';
  }
}

/**
 * Applies a change to a copy of the state, the same way the Worker does. The phone uses
 * this to show edits made while offline, before they have reached the server.
 */
export function applyChange(state: CrawlState, change: Change, person: string): CrawlState {
  switch (change.type) {
    case 'pint': {
      const pints = { ...state.pints };
      if (change.pence === null) delete pints[change.pub];
      else pints[change.pub] = { pence: change.pence, by: person, at: Date.now() };
      return { ...state, pints };
    }
    case 'rating': {
      const ratings = state.ratings.filter(
        (rating) => !(rating.pub === change.pub && rating.person === person && rating.category === change.category),
      );
      if (change.score > 0) ratings.push({ pub: change.pub, person, category: change.category, score: change.score });
      return { ...state, ratings };
    }
    case 'visit': {
      const visits = { ...state.visits };
      if (change.visited) visits[change.pub] = { at: change.at, by: person };
      else delete visits[change.pub];
      return { ...state, visits };
    }
    case 'note': {
      const notes = state.notes.filter((note) => !(note.pub === change.pub && note.person === person));
      if (change.text.trim()) notes.push({ pub: change.pub, person, text: change.text.trim() });
      return { ...state, notes };
    }
    case 'halves': {
      const who = change.for ?? person;
      const drinks = (state.drinks ?? []).filter((drink) => !(drink.pub === change.pub && drink.person === who));
      if (change.halves > 0) drinks.push({ pub: change.pub, person: who, halves: change.halves });
      return { ...state, drinks };
    }
    case 'toilet': {
      const who = change.for ?? person;
      const toilets = (state.toilets ?? []).filter((entry) => !(entry.pub === change.pub && entry.person === who));
      if (change.trips > 0) toilets.push({ pub: change.pub, person: who, trips: change.trips });
      return { ...state, toilets };
    }
    case 'schedule':
      return { ...state, schedule: { start: change.start, minutesPerPub: change.minutesPerPub } };
  }
}
