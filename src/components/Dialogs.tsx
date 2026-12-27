import { useEffect, useState } from 'react';
import { Alert, Box, Button, Flex, Group, Modal, NativeSelect, NumberInput, SimpleGrid, Stack, Table, Text, TextInput, UnstyledButton } from '@mantine/core';
import { MAX_SCORE, type CrawlState } from '../lib/scoring';
import {
  CRAWL_DAY,
  DAY_LABELS,
  closedOnCrawlDay,
  crawlStops,
  formatClock,
  formatDistance,
  formatDuration,
  formatPrice,
  pubScore,
  type Participant,
  type Pub,
  type Route,
  type Stop,
} from '../lib/crawl';
import type { Crawl } from './useCrawl';

const title = (text: string) => (
  <Text fw={700} size="lg">
    {text}
  </Text>
);

const minutesOfDay = (timestamp: number) => {
  const date = new Date(timestamp);
  return date.getHours() * 60 + date.getMinutes();
};

/** The plan for the day: start time, time per pub, and when you'll reach each one. */
export function ScheduleModal({
  crawl,
  stops,
  opened,
  onClose,
  onSelect,
}: {
  crawl: Crawl;
  stops: Stop[];
  opened: boolean;
  onClose: () => void;
  onSelect: (pubId: string) => void;
}) {
  const schedule = crawl.state?.schedule;
  const [start, setStart] = useState('12:00');
  const [minutes, setMinutes] = useState<number | string>(30);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (opened && schedule) {
      setStart(schedule.start);
      setMinutes(schedule.minutesPerPub);
      setError(null);
    }
  }, [opened, schedule?.start, schedule?.minutesPerPub]);

  const changed = !!schedule && (start !== schedule.start || Number(minutes) !== schedule.minutesPerPub);
  const last = stops[stops.length - 1];
  const warnings = stops.filter((stop) => stop.warning).length;

  return (
    <Modal opened={opened} onClose={onClose} title={title('Schedule')} centered>
      <Stack gap="sm">
        {crawl.session && schedule ? (
          <Group align="flex-end" gap="xs" wrap="nowrap">
            <TextInput label="First pint" type="time" value={start} onChange={(event) => setStart(event.currentTarget.value)} flex={1} />
            <NumberInput label="Minutes per pub" value={minutes} onChange={setMinutes} min={5} max={180} step={5} flex={1} />
            <Button
              color="red.9"
              disabled={!changed}
              onClick={async () =>
                setError(await crawl.change({ type: 'schedule', start, minutesPerPub: Math.round(Number(minutes)) }))
              }
            >
              Save
            </Button>
          </Group>
        ) : (
          schedule && (
            <Text size="sm">
              First pint at {schedule.start}, {schedule.minutesPerPub} minutes in each pub. Sign in to change the plan.
            </Text>
          )
        )}
        {error && (
          <Alert color="red" withCloseButton onClose={() => setError(null)}>
            {error}
          </Alert>
        )}
        {last && (
          <Text size="sm">
            Last pub at <b>{formatClock(last.arrive)}</b>
            {warnings > 0 && (
              <Text span c="orange.8" fw={700}>
                {' '}
                · {warnings} {warnings === 1 ? 'pub has' : 'pubs have'} a problem
              </Text>
            )}
          </Text>
        )}
        <Box>
          {stops.map((stop) => (
            <UnstyledButton key={stop.pub.id} onClick={() => onSelect(stop.pub.id)} w="100%" py={5}>
              <Flex align="flex-start" gap="sm">
                <Text fw={700} w={48} c={stop.visited ? 'green.8' : undefined} style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {formatClock(stop.arrive)}
                </Text>
                <Box flex={1} miw={0}>
                  <Text size="sm" fw={600} truncate c={stop.visited ? 'dimmed' : undefined}>
                    {stop.number}. {stop.pub.name} {stop.visited && '✓'}
                  </Text>
                  {stop.warning && (
                    <Text size="xs" c="orange.8" fw={600}>
                      {stop.warning}
                    </Text>
                  )}
                </Box>
              </Flex>
            </UnstyledButton>
          ))}
        </Box>
        <Text size="xs" c="dimmed">
          Times in green are real check-ins; the rest are estimates that shift as you check in. Opening hours are for{' '}
          {DAY_LABELS[CRAWL_DAY]}s.
        </Text>
      </Stack>
    </Modal>
  );
}

/** Builds the facts for the end-of-crawl summary from whatever has been recorded so far. */
function summarise(state: CrawlState, pubs: Pub[], routes: Route[], participants: Participant[]) {
  const stops = crawlStops(pubs);
  const nameOf = (pubId: string) => pubs.find((pub) => pub.id === pubId)?.name ?? pubId;
  const visited = stops.filter((pub) => state.visits[pub.id]);
  const times = visited.map((pub) => state.visits[pub.id].at).sort((a, b) => a - b);

  const scored = stops
    .map((pub) => ({ pub, score: pubScore(state, pub.id)?.score ?? null }))
    .filter((row): row is { pub: Pub; score: number } => row.score !== null)
    .sort((a, b) => b.score - a.score);

  const priced = stops
    .map((pub) => ({ pub, pence: state.pints[pub.id]?.pence ?? null }))
    .filter((row): row is { pub: Pub; pence: number } => row.pence !== null)
    .sort((a, b) => a.pence - b.pence);
  const totalPence = priced.reduce((sum, row) => sum + row.pence, 0);

  // Each person's own score for a pub is the average of the categories they rated there.
  const people = participants.map((person) => {
    const byPub = new Map<string, number[]>();
    for (const rating of state.ratings.filter((candidate) => candidate.person === person.id)) {
      byPub.set(rating.pub, [...(byPub.get(rating.pub) ?? []), rating.score]);
    }
    const scores = [...byPub].map(([pub, values]) => ({ pub, score: values.reduce((sum, value) => sum + value, 0) / values.length }));
    scores.sort((a, b) => b.score - a.score);
    // Half pints drunk, and what they cost at each pub's recorded pint price.
    const drinks = (state.drinks ?? []).filter((drink) => drink.person === person.id);
    const halves = drinks.reduce((sum, drink) => sum + drink.halves, 0);
    const spentPence = drinks.reduce((sum, drink) => sum + (drink.halves * (state.pints[drink.pub]?.pence ?? 0)) / 2, 0);
    const unpriced = drinks.some((drink) => !state.pints[drink.pub]);
    const toiletTrips = (state.toilets ?? []).filter((entry) => entry.person === person.id).reduce((sum, entry) => sum + entry.trips, 0);
    return {
      person,
      toiletTrips,
      halves,
      spentPence,
      unpriced,
      rated: scores.length,
      average: scores.length ? scores.reduce((sum, row) => sum + row.score, 0) / scores.length : null,
      favourite: scores[0] ? nameOf(scores[0].pub) : null,
      least: scores.length > 1 ? nameOf(scores[scores.length - 1].pub) : null,
    };
  });

  return {
    total: stops.length,
    visited: visited.length,
    started: times.length ? times[0] : null,
    finished: times.length > 1 ? times[times.length - 1] : null,
    // Distance walked so far: every leg that ends at a pub you've checked in to.
    walked: routes.filter((route) => state.visits[route.to]).reduce((sum, route) => sum + route.distance, 0),
    best: scored[0] ?? null,
    worst: scored.length > 1 ? scored[scored.length - 1] : null,
    cheapest: priced[0] ?? null,
    dearest: priced.length > 1 ? priced[priced.length - 1] : null,
    averagePence: priced.length ? totalPence / priced.length : null,
    totalPence,
    pricedCount: priced.length,
    people,
    halves: people.reduce((sum, row) => sum + row.halves, 0),
    toiletTrips: people.reduce((sum, row) => sum + row.toiletTrips, 0),
  };
}

/** How the day went: winner, prices, distance and each person's verdicts. Can be shared as text. */
export function SummaryModal({
  crawl,
  pubs,
  routes,
  participants,
  opened,
  onClose,
}: {
  crawl: Crawl;
  pubs: Pub[];
  routes: Route[];
  participants: Participant[];
  opened: boolean;
  onClose: () => void;
}) {
  const [shared, setShared] = useState<string | null>(null);
  useEffect(() => setShared(null), [opened]);

  const { state } = crawl;
  const summary = state ? summarise(state, pubs, routes, participants) : null;

  const lines: string[] = [];
  if (state && summary) {
    lines.push(`Sam Smith Pub Crawl ${state.year}`);
    lines.push(`${summary.visited} of ${summary.total} pubs · ${formatDistance(summary.walked)} walked`);
    if (summary.started && summary.finished) {
      lines.push(
        `${formatClock(minutesOfDay(summary.started))} to ${formatClock(minutesOfDay(summary.finished))} (${formatDuration(Math.round((summary.finished - summary.started) / 60000))})`,
      );
    }
    if (summary.best) lines.push(`Best pub: ${summary.best.pub.name} (${summary.best.score.toFixed(1)}/${MAX_SCORE})`);
    if (summary.worst) lines.push(`Worst pub: ${summary.worst.pub.name} (${summary.worst.score.toFixed(1)}/${MAX_SCORE})`);
    if (summary.cheapest) lines.push(`Cheapest pint: ${formatPrice(summary.cheapest.pence)} at ${summary.cheapest.pub.name}`);
    if (summary.dearest) lines.push(`Dearest pint: ${formatPrice(summary.dearest.pence)} at ${summary.dearest.pub.name}`);
    if (summary.averagePence) lines.push(`Average pint: ${formatPrice(Math.round(summary.averagePence))}`);
    for (const row of summary.people) {
      if (row.halves) lines.push(`${row.person.name}: ${row.halves} halves (${row.halves / 2} pints), ${formatPrice(Math.round(row.spentPence))}`);
      if (row.toiletTrips) lines.push(`${row.person.name}: ${row.toiletTrips} toilet ${row.toiletTrips === 1 ? 'trip' : 'trips'}`);
      if (row.average !== null) {
        lines.push(`${row.person.name}: average ${row.average.toFixed(1)}, favourite ${row.favourite}${row.least ? `, least favourite ${row.least}` : ''}`);
      }
    }
  }

  const share = async () => {
    const text = lines.join('\n');
    try {
      if (navigator.share) {
        await navigator.share({ title: lines[0], text });
        return;
      }
      await navigator.clipboard.writeText(text);
      setShared('Copied — paste it into a message.');
    } catch {
      // Cancelling the share sheet lands here too, so stay quiet unless copying is impossible.
      if (!navigator.share) setShared("Couldn't copy the summary.");
    }
  };

  const stat = (value: string, label: string) => (
    <Box ta="center" key={label}>
      <Text fw={700} size="xl" c="red.9">
        {value}
      </Text>
      <Text size="sm" c="dimmed">
        {label}
      </Text>
    </Box>
  );
  const fact = (label: string, value: string | null) =>
    value && (
      <Flex justify="space-between" gap="md" key={label}>
        <Text size="sm" c="dimmed">
          {label}
        </Text>
        <Text size="sm" fw={600} ta="right">
          {value}
        </Text>
      </Flex>
    );

  return (
    <Modal opened={opened} onClose={onClose} title={title(`Summary${state ? ` ${state.year}` : ''}`)} centered>
      {!state || !summary ? (
        <Text size="sm" c="dimmed">
          Nothing to summarise yet.
        </Text>
      ) : (
        <Stack gap="md">
          <SimpleGrid cols={3} spacing="xs">
            {stat(`${summary.visited} / ${summary.total}`, 'pubs visited')}
            {stat(formatDistance(summary.walked), 'walked')}
            {stat(summary.averagePence ? formatPrice(Math.round(summary.averagePence)) : '—', 'average pint')}
          </SimpleGrid>
          <Stack gap={4}>
            {fact(
              'Time',
              summary.started && summary.finished
                ? `${formatClock(minutesOfDay(summary.started))} – ${formatClock(minutesOfDay(summary.finished))} (${formatDuration(Math.round((summary.finished - summary.started) / 60000))})`
                : summary.started
                  ? `Started ${formatClock(minutesOfDay(summary.started))}`
                  : null,
            )}
            {fact('Best pub', summary.best && `${summary.best.pub.name} · ${summary.best.score.toFixed(1)}`)}
            {fact('Worst pub', summary.worst && `${summary.worst.pub.name} · ${summary.worst.score.toFixed(1)}`)}
            {fact('Cheapest pint', summary.cheapest && `${formatPrice(summary.cheapest.pence)} · ${summary.cheapest.pub.name}`)}
            {fact('Dearest pint', summary.dearest && `${formatPrice(summary.dearest.pence)} · ${summary.dearest.pub.name}`)}
            {fact(
              'A pint in every priced pub',
              summary.pricedCount ? `${formatPrice(summary.totalPence)} each (${summary.pricedCount} pubs)` : null,
            )}
          </Stack>
          {summary.halves > 0 && (
            <Stack gap={4}>
              <Text size="sm" fw={700}>
                Half pints
              </Text>
              {summary.people.map((row) => (
                <Flex justify="space-between" gap="md" key={row.person.id}>
                  <Text size="sm" c="dimmed">
                    {row.person.name}
                  </Text>
                  <Text size="sm" fw={600} ta="right">
                    {row.halves} {row.halves === 1 ? 'half' : 'halves'} ({row.halves / 2} {row.halves === 2 ? 'pint' : 'pints'}) ·{' '}
                    {formatPrice(Math.round(row.spentPence))}
                    {row.unpriced && '+'}
                  </Text>
                </Flex>
              ))}
              {summary.people.some((row) => row.unpriced) && (
                <Text size="xs" c="dimmed">
                  + means some of those halves were in pubs with no price recorded.
                </Text>
              )}
            </Stack>
          )}
          {summary.toiletTrips > 0 && (
            <Stack gap={4}>
              <Text size="sm" fw={700}>
                Toilet trips
              </Text>
              {summary.people.map((row) => (
                <Flex justify="space-between" gap="md" key={row.person.id}>
                  <Text size="sm" c="dimmed">
                    {row.person.name}
                  </Text>
                  <Text size="sm" fw={600} ta="right">
                    {row.toiletTrips}
                  </Text>
                </Flex>
              ))}
            </Stack>
          )}
          {summary.people.some((row) => row.average !== null) && (
            <Stack gap={6}>
              <Text size="sm" fw={700}>
                The judges
              </Text>
              {summary.people.map((row) => (
                <Box key={row.person.id}>
                  <Text size="sm" fw={600}>
                    {row.person.name}
                    {row.average !== null && (
                      <Text span c="dimmed" fw={400}>
                        {' '}
                        · average {row.average.toFixed(1)} over {row.rated} {row.rated === 1 ? 'pub' : 'pubs'}
                      </Text>
                    )}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {row.average === null
                      ? 'Has not rated anything yet.'
                      : `Favourite: ${row.favourite}${row.least ? ` · Least favourite: ${row.least}` : ''}`}
                  </Text>
                </Box>
              ))}
            </Stack>
          )}
          <Button color="red.9" onClick={share}>
            Share summary
          </Button>
          {shared && (
            <Text size="sm" c="dimmed" ta="center">
              {shared}
            </Text>
          )}
        </Stack>
      )}
    </Modal>
  );
}

const change = (now: number | null, then: number | null, format: (value: number) => string) => {
  if (now === null || then === null) return null;
  const difference = now - then;
  if (Math.abs(difference) < 0.005) return { text: 'no change', color: 'dimmed' };
  return { text: `${difference > 0 ? '+' : '−'}${format(Math.abs(difference))}`, up: difference > 0 };
};

/** This year's pint prices and pub scores against an earlier year's. */
export function CompareModal({ crawl, pubs, opened, onClose }: { crawl: Crawl; pubs: Pub[]; opened: boolean; onClose: () => void }) {
  const [history, setHistory] = useState<CrawlState[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [year, setYear] = useState<number | null>(null);

  useEffect(() => {
    if (!opened) return;
    setFailed(false);
    fetch('/api/history')
      .then((response) => response.json())
      .then((data: { years: CrawlState[] }) => setHistory(data.years))
      .catch(() => setFailed(true));
  }, [opened]);

  const current = crawl.state;
  const earlier = (history ?? []).filter((candidate) => candidate.year !== current?.year);
  const other = earlier.find((candidate) => candidate.year === year) ?? earlier[0] ?? null;

  // Every pub on this year's crawl, then any from the other year that have since been dropped.
  const names = new Map(pubs.map((pub) => [pub.id, pub.name]));
  const dropped = other
    ? [...new Set([...Object.keys(other.pints), ...other.ratings.map((rating) => rating.pub)])].filter((id) => !names.has(id))
    : [];
  const rows = [...names.keys(), ...dropped];

  const average = (state: CrawlState) => {
    const prices = Object.values(state.pints).map((pint) => pint.pence);
    return prices.length ? prices.reduce((sum, pence) => sum + pence, 0) / prices.length : null;
  };

  return (
    <Modal opened={opened} onClose={onClose} title={title('Compare years')} centered size="lg">
      {failed ? (
        <Text size="sm" c="dimmed">
          Past years aren't available right now — this needs a connection.
        </Text>
      ) : !history || !current ? (
        <Text size="sm" c="dimmed">
          Loading…
        </Text>
      ) : !other ? (
        <Text size="sm">
          {current.year} is the only crawl recorded so far. Everything from this year is being kept, so next year you'll be able to
          see how the pint prices and your scores have moved.
        </Text>
      ) : (
        <Stack gap="sm">
          <NativeSelect
            label={`Compare ${current.year} with`}
            value={String(other.year)}
            onChange={(event) => setYear(Number(event.currentTarget.value))}
            data={earlier.map((candidate) => String(candidate.year))}
          />
          {average(current) !== null && average(other) !== null && (
            <Text size="sm">
              Average pint: <b>{formatPrice(Math.round(average(other)!))}</b> in {other.year}, <b>{formatPrice(Math.round(average(current)!))}</b> in{' '}
              {current.year} ({average(current)! >= average(other)! ? '+' : '−'}
              {Math.abs((average(current)! / average(other)! - 1) * 100).toFixed(1)}%).
            </Text>
          )}
          <Table.ScrollContainer minWidth={420}>
            <Table verticalSpacing={4} horizontalSpacing="xs" fz="sm">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Pub</Table.Th>
                  <Table.Th ta="right">Pint {other.year}</Table.Th>
                  <Table.Th ta="right">Pint {current.year}</Table.Th>
                  <Table.Th ta="right">Score {other.year}</Table.Th>
                  <Table.Th ta="right">Score {current.year}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {rows.map((id) => {
                  const priceThen = other.pints[id]?.pence ?? null;
                  const priceNow = current.pints[id]?.pence ?? null;
                  const scoreThen = pubScore(other, id)?.score ?? null;
                  const scoreNow = pubScore(current, id)?.score ?? null;
                  const priceChange = change(priceNow, priceThen, (value) => formatPrice(value));
                  const scoreChange = change(scoreNow, scoreThen, (value) => value.toFixed(1));
                  // Dearer is bad (red); a better score is good (green).
                  const cell = (value: string | null, delta: ReturnType<typeof change>, upIsGood: boolean) => (
                    <Table.Td ta="right">
                      {value ?? '—'}
                      {delta && (
                        <Text size="xs" c={'color' in delta ? delta.color : delta.up === upIsGood ? 'green.8' : 'red.8'}>
                          {delta.text}
                        </Text>
                      )}
                    </Table.Td>
                  );
                  return (
                    <Table.Tr key={id}>
                      <Table.Td>
                        {names.get(id) ?? id}
                        {!names.has(id) && (
                          <Text size="xs" c="dimmed">
                            not on this year's crawl
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td ta="right">{priceThen === null ? '—' : formatPrice(priceThen)}</Table.Td>
                      {cell(priceNow === null ? null : formatPrice(priceNow), priceChange, false)}
                      <Table.Td ta="right">{scoreThen === null ? '—' : scoreThen.toFixed(1)}</Table.Td>
                      {cell(scoreNow === null ? null : scoreNow.toFixed(1), scoreChange, true)}
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Stack>
      )}
    </Modal>
  );
}

/** The crawl in numbers, and how to put the app on your home screen. */
export function AboutModal({
  pubs,
  routes,
  participants,
  opened,
  onClose,
}: {
  pubs: Pub[];
  routes: Route[];
  participants: Participant[];
  opened: boolean;
  onClose: () => void;
}) {
  // Closed pubs are not on the route, so they don't count.
  const pubCount = crawlStops(pubs).length;
  const totalMetres = routes.reduce((sum, route) => sum + route.distance, 0);
  const totalMinutes = Math.round(routes.reduce((sum, route) => sum + route.duration, 0) / 60);
  const stats = [
    { value: String(pubCount), label: pubCount === 1 ? 'pub' : 'pubs' },
    { value: `${(totalMetres / 1000).toFixed(1)} km`, label: 'walking' },
    { value: formatDuration(totalMinutes), label: 'on foot' },
  ];

  return (
    <Modal opened={opened} onClose={onClose} title={title('Sam Smith Pub Crawl 2026')} centered>
      <Stack gap="md">
        <SimpleGrid cols={3} spacing="xs">
          {stats.map((stat) => (
            <Box key={stat.label} ta="center">
              <Text fw={700} size="xl" c="red.9">
                {stat.value}
              </Text>
              <Text size="sm" c="dimmed">
                {stat.label}
              </Text>
            </Box>
          ))}
        </SimpleGrid>
        <Text size="sm">
          Starting at {pubs[0]?.name}. With {participants.map((person) => person.name).join(', ')}.
        </Text>
        <Text size="sm">
          The crawl is on a {DAY_LABELS[CRAWL_DAY]}.{' '}
          {pubs.some(closedOnCrawlDay)
            ? `Closed on ${DAY_LABELS[CRAWL_DAY]}s (orange pins): ${pubs.filter(closedOnCrawlDay).map((pub) => pub.name).join(', ')}.`
            : `All pubs are listed as open on ${DAY_LABELS[CRAWL_DAY]}s.`}
        </Text>
        <Text size="sm">
          <b>Put it on your phone:</b> open your browser's menu and choose "Add to Home Screen". The map, pubs and scores then keep
          working without signal, and anything you record offline is sent when you're back in range.
        </Text>
        <Text size="xs" c="dimmed">
          Walking time excludes time spent in the pubs.
        </Text>
      </Stack>
    </Modal>
  );
}
