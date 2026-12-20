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

export type Pint = { pence: number; by: string; at: number };
export type Rating = { pub: string; person: string; category: CategoryId; score: number };

/** Everything recorded on one year's crawl; sent in full to every phone whenever it changes. */
export type CrawlState = {
  year: number;
  pints: Record<string, Pint>;
  ratings: Rating[];
};
