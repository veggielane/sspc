// Types and calculations for the site (not used by the Worker).
import { CATEGORIES, DEFAULT_SCHEDULE, type CrawlState } from './scoring';

export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Day = (typeof DAYS)[number];
export const DAY_LABELS: Record<Day, string> = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
};

/** The crawl happens on a Sunday, so Sunday's opening hours are the ones that matter. */
export const CRAWL_DAY: Day = 'sun';

export type Pub = {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  status: 'open' | 'closed' | 'unknown';
  note?: string;
  photo?: { src: string; credit: string; license: string; source: string };
  hours?: Partial<Record<Day, string>>;
};
export type Participant = { id: string; name: string };
export type Route = {
  id: string;
  from: string;
  to: string;
  distance: number;
  duration: number;
  path: [number, number][];
};

export const closedOnCrawlDay = (pub: Pub) => pub.hours?.[CRAWL_DAY] === 'closed';

/** The stops, in order. Pubs marked closed stay on the map but are not part of the crawl. */
export const crawlStops = (pubs: Pub[]) => pubs.filter((pub) => pub.status !== 'closed');

export const formatDistance = (metres: number) => (metres < 1000 ? `${metres} m` : `${(metres / 1000).toFixed(1)} km`);
export const formatPrice = (pence: number) => `£${(pence / 100).toFixed(2)}`;
export const formatDuration = (minutes: number) =>
  minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;

/** Minutes since midnight as "14:05". Times past midnight wrap, with a "+1" marker. */
export const formatClock = (minutes: number) => {
  const wrapped = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const clock = `${String(Math.floor(wrapped / 60)).padStart(2, '0')}:${String(wrapped % 60).padStart(2, '0')}`;
  return minutes >= 1440 ? `${clock} (+1)` : clock;
};

const parseClock = (clock: string) => {
  const [hours, minutes] = clock.split(':').map(Number);
  return hours * 60 + minutes;
};

/** A timestamp as minutes since midnight, in the phone's time zone. */
const minutesOfDay = (timestamp: number) => {
  const date = new Date(timestamp);
  return date.getHours() * 60 + date.getMinutes();
};

const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

/**
 * A pub's overall score out of MAX_SCORE: the average of its category averages, so each
 * category counts equally however many people have rated it. Null until someone rates it.
 */
export function pubScore(state: CrawlState, pubId: string): { score: number; ratings: number } | null {
  const ratings = state.ratings.filter((rating) => rating.pub === pubId);
  const averages = CATEGORIES.flatMap((category) => {
    const scores = ratings.filter((rating) => rating.category === category.id);
    return scores.length ? [scores.reduce((sum, rating) => sum + rating.score, 0) / scores.length] : [];
  });
  if (!averages.length) return null;
  return { score: averages.reduce((sum, average) => sum + average, 0) / averages.length, ratings: ratings.length };
}

/** One stop on the day's plan. Times are minutes since midnight. */
export type Stop = {
  pub: Pub;
  /** 1-based position on the crawl. */
  number: number;
  /** Arrival: the real check-in time if `visited`, otherwise the estimate. */
  arrive: number;
  visited: boolean;
  /** Walking time from the previous stop, in minutes. */
  walk: number | null;
  /** Why the plan doesn't work for this pub, e.g. it will have closed. Only for pubs not yet visited. */
  warning: string | null;
};

/**
 * The plan for the day: when you'll reach each pub, given the start time, the time spent
 * in each pub and the walks between them. Pubs already checked in to use their real arrival
 * time, and everything after them is re-estimated from there - so if you're running late,
 * the later estimates (and closing-time warnings) move with you.
 */
export function buildSchedule(pubs: Pub[], routes: Route[], state: CrawlState | null, now = Date.now()): Stop[] {
  const schedule = state?.schedule ?? DEFAULT_SCHEDULE;
  const stay = schedule.minutesPerPub;
  const stops: Stop[] = [];
  let previousLeave = parseClock(schedule.start);

  crawlStops(pubs).forEach((pub, index) => {
    const previous = stops[index - 1];
    const route = previous && routes.find((candidate) => candidate.from === previous.pub.id && candidate.to === pub.id);
    const walk = previous ? Math.ceil((route?.duration ?? 0) / 60) : null;
    const visit = state?.visits[pub.id];

    let arrive = index === 0 ? previousLeave : previousLeave + (walk ?? 0);
    if (visit) {
      arrive = minutesOfDay(visit.at);
      // Still in this pub past the planned time? Then the next estimate starts from now.
      const overstaying = sameDay(visit.at, now) ? minutesOfDay(now) : 0;
      previousLeave = Math.max(arrive + stay, overstaying);
    } else {
      previousLeave = arrive + stay;
    }

    stops.push({ pub, number: index + 1, arrive, visited: !!visit, walk, warning: visit ? null : hoursWarning(pub, arrive, stay) });
  });
  return stops;
}

/** Checks an estimated arrival against the pub's opening hours on the crawl day. */
function hoursWarning(pub: Pub, arrive: number, stay: number): string | null {
  const hours = pub.hours?.[CRAWL_DAY];
  if (!hours) return null;
  if (hours === 'closed') return `Closed on ${DAY_LABELS[CRAWL_DAY]}s`;
  const match = /^(\d\d:\d\d)-(\d\d:\d\d)$/.exec(hours);
  if (!match) return null;
  const open = parseClock(match[1]);
  let close = parseClock(match[2]);
  if (close <= open) close += 1440; // closes after midnight
  if (arrive < open) return `Doesn't open until ${match[1]}`;
  if (arrive >= close) return `Shut by then — closes at ${match[2]}`;
  if (arrive + stay > close) return `Closes at ${match[2]} — only ${close - arrive} min there`;
  return null;
}

/** The first stop nobody has checked in to yet, or null when the crawl is complete. */
export const nextStop = (stops: Stop[]) => stops.find((stop) => !stop.visited) ?? null;
