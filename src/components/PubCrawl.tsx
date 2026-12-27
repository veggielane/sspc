import { useEffect, useMemo, useState } from 'react';
import {
  Anchor,
  Avatar,
  Badge,
  Box,
  Button,
  Divider,
  Drawer,
  Flex,
  Group,
  Image,
  MantineProvider,
  Menu,
  Progress,
  Stack,
  Text,
  Title,
  UnstyledButton,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import '@mantine/core/styles.css';
import './PubCrawl.css';
import {
  CRAWL_DAY,
  DAYS,
  DAY_LABELS,
  buildSchedule,
  closedOnCrawlDay,
  formatClock,
  formatDistance,
  nextStop,
  type Participant,
  type Pub,
  type Route,
} from '../lib/crawl';
import { AboutModal, CompareModal, ScheduleModal, SummaryModal } from './Dialogs';
import { PubMap } from './PubMap';
import { CheckIn } from './PubExtras';
import { LeaderboardModal, PubScores, SignInModal } from './Scores';
import { useCrawl } from './useCrawl';

type Dialog = 'about' | 'signIn' | 'leaderboard' | 'schedule' | 'summary' | 'compare';

const navigateUrl = (pub: Pub) =>
  `https://www.google.com/maps/dir/?api=1&destination=${pub.lat},${pub.lng}&travelmode=walking&dir_action=navigate`;

export default function PubCrawl({
  pubs,
  routes,
  participants,
  guest = false,
}: {
  pubs: Pub[];
  routes: Route[];
  participants: Participant[];
  /** The read-only view at /guest, for people following along: no sign-in, nothing can be changed. */
  guest?: boolean;
}) {
  // Keep the last selected pub while the drawer animates closed.
  const [selected, setSelected] = useState<Pub | null>(null);
  const [opened, setOpened] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const isWide = useMediaQuery('(min-width: 48em)');

  // Everything recorded on the crawl, shared live between everyone's phones.
  const crawl = useCrawl({ readOnly: guest });
  const { state, session } = crawl;

  // Re-estimate arrival times every minute, so the plan slips with you if you linger.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  // Offline support: the first visit loads before the service worker is in charge, so hand it
  // everything this page has already fetched (code, map tiles) plus every pub photo to keep.
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    let cancelled = false;
    const send = () =>
      navigator.serviceWorker.ready.then((registration) => {
        if (cancelled) return;
        const loaded = performance
          .getEntriesByType('resource')
          .map((entry) => entry.name)
          .filter((url) => !url.includes('/api/'));
        const photos = pubs.flatMap((pub) => (pub.photo ? [new URL(pub.photo.src, location.href).href] : []));
        registration.active?.postMessage({ type: 'keep', urls: [...new Set([...loaded, ...photos])] });
      });
    // Give the map a moment to load its first tiles.
    const timer = setTimeout(send, 4000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [pubs]);

  const stops = useMemo(() => buildSchedule(pubs, routes, state, now), [pubs, routes, state, now]);
  const next = nextStop(stops);
  const visitedCount = stops.filter((stop) => stop.visited).length;
  const visited = useMemo(() => new Set(Object.keys(state?.visits ?? {})), [state?.visits]);
  const selectedStop = stops.find((stop) => stop.pub.id === selected?.id);

  const openPub = (pubId: string) => {
    const pub = pubs.find((candidate) => candidate.id === pubId);
    if (!pub) return;
    setDialog(null);
    setSelected(pub);
    setOpened(true);
  };
  const closeDialog = () => setDialog(null);
  const me = participants.find((person) => person.id === session?.person);

  // For the guest view: the pub the group reached most recently.
  const lastVisited = stops
    .filter((stop) => stop.visited)
    .sort((a, b) => (state?.visits[b.pub.id]?.at ?? 0) - (state?.visits[a.pub.id]?.at ?? 0))[0];

  // Sends the read-only link to someone who wants to follow along.
  const [shareNote, setShareNote] = useState<string | null>(null);
  const shareGuestLink = async () => {
    const url = new URL('/guest', location.href).href;
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Sam Smith Pub Crawl 2026', text: 'Follow the pub crawl live', url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setShareNote('Guest link copied — paste it into a message.');
    } catch {
      // Cancelling the share sheet lands here too; only speak up if copying is impossible.
      if (!navigator.share) setShareNote(url);
    }
    setTimeout(() => setShareNote(null), 6000);
  };

  return (
    <MantineProvider>
      <Flex direction="column" h="100dvh">
        {/* Lager gold, with dark brown text for contrast. */}
        <Flex component="header" bg="#E9A21B" c="#3A2203" px="md" py="xs" align="center" justify="space-between" gap="xs">
          <Title order={1} size="h4">
            Sam Smith Pub Crawl 2026
          </Title>
          <Group gap="sm" wrap="nowrap">
            <Menu position="bottom-end" shadow="md" width={200}>
              <Menu.Target>
                <Button variant="white" color="#3A2203" size="compact-sm">
                  Menu
                </Button>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Item onClick={() => setDialog('schedule')}>Schedule</Menu.Item>
                <Menu.Item onClick={() => setDialog('leaderboard')}>Leaderboard</Menu.Item>
                <Menu.Item onClick={() => setDialog('summary')}>Summary</Menu.Item>
                <Menu.Item onClick={() => setDialog('compare')}>Compare years</Menu.Item>
                <Menu.Item component="a" href="/crawl.gpx" download="sam-smith-pub-crawl-2026.gpx">
                  Download GPX
                </Menu.Item>
                <Menu.Item onClick={() => setDialog('about')}>About</Menu.Item>
                {!guest && (
                  <>
                    <Menu.Divider />
                    <Menu.Item onClick={shareGuestLink}>Share guest link</Menu.Item>
                    <Menu.Item onClick={() => setDialog('signIn')}>{me ? `Signed in as ${me.name}` : 'Sign in'}</Menu.Item>
                  </>
                )}
              </Menu.Dropdown>
            </Menu>
            {guest && (
              <Badge color="#3A2203" variant="filled">
                Guest
              </Badge>
            )}
            {/* Tap to sign in (or out). Whoever is signed in on this phone gets a dark ring. */}
            <UnstyledButton
              onClick={() => !guest && setDialog('signIn')}
              aria-label={guest ? 'The crawlers' : session ? 'Signed in — tap to sign out' : 'Sign in'}
              style={{ cursor: guest ? 'default' : undefined }}
            >
              <Avatar.Group>
                {participants.map((person) => {
                  const isMe = session?.person === person.id;
                  return (
                    <Avatar
                      key={person.id}
                      name={person.name}
                      color="initials"
                      variant="filled"
                      size="md"
                      title={person.name}
                      style={{ border: isMe ? '3px solid #3A2203' : undefined, opacity: session && !isMe ? 0.6 : 1, zIndex: isMe ? 1 : undefined }}
                    />
                  );
                })}
              </Avatar.Group>
            </UnstyledButton>
          </Group>
        </Flex>

        {/* Where to go next, with one tap to navigate there. */}
        <Flex bg="#3A2203" c="white" px="md" py={6} align="center" justify="space-between" gap="sm">
          {guest ? (
            // Guests see where the group is, not where to walk next.
            <UnstyledButton onClick={() => (lastVisited ?? next) && openPub((lastVisited ?? next)!.pub.id)} flex={1} miw={0} c="white">
              <Text size="xs" fw={700} c="#E9A21B">
                {crawl.online ? 'LIVE' : 'LAST KNOWN'} · {visitedCount} OF {stops.length} PUBS
              </Text>
              <Text size="sm" fw={700} truncate>
                {lastVisited
                  ? `${next ? 'Reached' : 'Finished at'} ${lastVisited.pub.name} at ${formatClock(lastVisited.arrive)}`
                  : 'Not started yet'}
              </Text>
              <Text size="xs" c="gray.4" truncate>
                {next ? `Next: ${next.pub.name}, about ${formatClock(next.arrive)}` : 'Crawl complete'}
              </Text>
            </UnstyledButton>
          ) : next ? (
            <>
              <UnstyledButton onClick={() => openPub(next.pub.id)} flex={1} miw={0} c="white">
                <Text size="xs" fw={700} c="#E9A21B">
                  {visitedCount === 0 ? 'START' : 'NEXT'} · STOP {next.number} OF {stops.length}
                </Text>
                <Text size="sm" fw={700} truncate>
                  {next.pub.name}
                </Text>
                <Text size="xs" c={next.warning ? 'orange.4' : 'gray.4'} truncate>
                  {next.warning ?? `Arrive about ${formatClock(next.arrive)}${next.walk ? ` · ${next.walk} min walk` : ''}`}
                </Text>
              </UnstyledButton>
              {/* No navigation to the first pub: that's where everyone meets. */}
              {next.number > 1 && (
                <Button component="a" href={navigateUrl(next.pub)} target="_blank" rel="noopener" color="#E9A21B" c="#3A2203">
                  Navigate
                </Button>
              )}
            </>
          ) : (
            <>
              <Box>
                <Text size="xs" fw={700} c="#E9A21B">
                  CRAWL COMPLETE
                </Text>
                <Text size="sm" fw={700}>
                  All {stops.length} pubs visited
                </Text>
              </Box>
              <Button color="#E9A21B" c="#3A2203" onClick={() => setDialog('summary')}>
                Summary
              </Button>
            </>
          )}
        </Flex>
        <Progress value={stops.length ? (visitedCount / stops.length) * 100 : 0} size={4} radius={0} color="green.6" aria-label="Pubs visited" />
        {shareNote && (
          <Text size="xs" bg="green.8" c="white" ta="center" py={2}>
            {shareNote}
          </Text>
        )}
        {state && (!crawl.online || crawl.pending > 0) && (
          <Text size="xs" bg="orange.6" c="white" ta="center" py={2}>
            {crawl.pending > 0
              ? `${crawl.pending} ${crawl.pending === 1 ? 'change' : 'changes'} waiting to send`
              : 'Offline — showing the last known scores'}
          </Text>
        )}

        <PubMap
          pubs={pubs}
          routes={routes}
          visited={visited}
          nextId={next?.pub.id ?? null}
          locate={!guest}
          onSelect={(pub) => {
            setSelected(pub);
            setOpened(true);
          }}
        />
      </Flex>

      <SignInModal crawl={crawl} participants={participants} opened={dialog === 'signIn'} onClose={closeDialog} />
      <LeaderboardModal crawl={crawl} pubs={pubs} opened={dialog === 'leaderboard'} onClose={closeDialog} onSelect={openPub} />
      <ScheduleModal crawl={crawl} stops={stops} opened={dialog === 'schedule'} onClose={closeDialog} onSelect={openPub} />
      <SummaryModal crawl={crawl} pubs={pubs} routes={routes} participants={participants} opened={dialog === 'summary'} onClose={closeDialog} />
      <CompareModal crawl={crawl} pubs={pubs} opened={dialog === 'compare'} onClose={closeDialog} />
      <AboutModal pubs={pubs} routes={routes} participants={participants} opened={dialog === 'about'} onClose={closeDialog} />

      <Drawer
        opened={opened}
        onClose={() => setOpened(false)}
        position={isWide ? 'right' : 'bottom'}
        size={isWide ? 'sm' : '75%'}
        title={<Text fw={700} size="lg">{selected?.name}</Text>}
      >
        {selected && (
          <Stack gap="sm">
            {selected.photo && (
              <Box>
                <Image src={selected.photo.src} alt={selected.name} h={200} radius="md" fit="cover" />
                <Text size="xs" c="dimmed" mt={2}>
                  Photo:{' '}
                  <Anchor href={selected.photo.source} target="_blank" rel="noopener" inherit>
                    {selected.photo.credit}
                  </Anchor>
                  , {selected.photo.license}, cropped
                </Text>
              </Box>
            )}
            <Text>{selected.address}</Text>
            {selected.status === 'closed' && (
              <Badge color="gray" variant="filled">
                Closed — not on the crawl
              </Badge>
            )}
            {closedOnCrawlDay(selected) && (
              <Badge color="orange" variant="filled">
                Closed on {DAY_LABELS[CRAWL_DAY]}s — the crawl day
              </Badge>
            )}
            {selected.status === 'unknown' && (
              <Badge color="yellow" variant="light">
                May be closed — check before going
              </Badge>
            )}
            {/* The crawl always starts at the first pub in the list. */}
            {pubs[0]?.id === selected.id && (
              <Badge color="red" variant="light">
                Crawl starts here
              </Badge>
            )}
            {selected.note && (
              <Text size="sm" c="dimmed">
                {selected.note}
              </Text>
            )}

            {/* Check-in, and until then the planned arrival with any closing-time warning. */}
            {selectedStop && state && (
              <>
                <Divider />
                <CheckIn stop={selectedStop} crawl={crawl} participants={participants} />
              </>
            )}

            {state && (
              <>
                <Divider />
                <PubScores pubId={selected.id} crawl={crawl} participants={participants} />
              </>
            )}
            {!state && (
              <Text size="sm" c="dimmed">
                Check-ins, prices and ratings aren't available right now.
              </Text>
            )}
            {state && !session && !guest && (
              <Button variant="light" color="red" onClick={() => setDialog('signIn')}>
                Sign in to check in and rate
              </Button>
            )}
            <Divider />

            {selected.hours && (
              <Box>
                <Text size="sm" fw={700} mb={4}>
                  Opening hours
                </Text>
                {DAYS.map((day) => {
                  const crawlDay = day === CRAWL_DAY;
                  return (
                    <Flex key={day} justify="space-between" gap="md" maw={260}>
                      <Text size="sm" fw={crawlDay ? 700 : 400}>
                        {DAY_LABELS[day]}
                        {crawlDay && ' (crawl day)'}
                      </Text>
                      <Text size="sm" fw={crawlDay ? 700 : 400} tt="capitalize">
                        {selected.hours?.[day] ?? 'Unknown'}
                      </Text>
                    </Flex>
                  );
                })}
              </Box>
            )}
            {/* Walks into and out of this pub, in crawl order. */}
            {routes
              .filter((route) => route.to === selected.id || route.from === selected.id)
              .map((route) => {
                const arriving = route.to === selected.id;
                const other = pubs.find((pub) => pub.id === (arriving ? route.from : route.to));
                return (
                  <Text key={route.id} size="sm">
                    <Text span c="dimmed">
                      {arriving ? 'From' : 'Next:'}
                    </Text>{' '}
                    {other?.name} — {Math.max(1, Math.round(route.duration / 60))} min walk ({formatDistance(route.distance)})
                  </Text>
                );
              })}
            {/* Opens the pub's own page in Google Maps (photos, reviews, live hours). */}
            <Button
              component="a"
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${selected.name}, ${selected.address}`)}`}
              target="_blank"
              rel="noopener"
              variant="outline"
              color="red.9"
              size="md"
              fullWidth
            >
              Open in Google Maps
            </Button>
            {/* Opens Google Maps (the app, on a phone) in walking navigation from the current location.
                Not shown for the starting pub, where everyone meets. */}
            {pubs[0]?.id !== selected.id && (
              <Button component="a" href={navigateUrl(selected)} target="_blank" rel="noopener" color="red.9" size="md" fullWidth>
                Navigate with Google Maps
              </Button>
            )}
          </Stack>
        )}
      </Drawer>
    </MantineProvider>
  );
}
