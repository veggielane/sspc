import { useEffect, useRef, useState } from 'react';
import { ActionIcon, Alert, Anchor, Avatar, Badge, Box, Button, Drawer, Flex, Group, Image, MantineProvider, Modal, SimpleGrid, Stack, Text, Title, UnstyledButton } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import L from 'leaflet';
import '@mantine/core/styles.css';
import 'leaflet/dist/leaflet.css';
import './PubCrawl.css';
import { LeaderboardModal, PubScores, SignInModal } from './Scores';
import { useCrawl } from './useCrawl';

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

const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
type Day = (typeof DAYS)[number];
const DAY_LABELS: Record<Day, string> = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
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

// The crawl happens on a Sunday, so pubs that are shut on Sundays get flagged.
const CRAWL_DAY: Day = 'sun';

function closedOnCrawlDay(pub: Pub) {
  return pub.hours?.[CRAWL_DAY] === 'closed';
}

function formatDistance(metres: number) {
  return metres < 1000 ? `${metres} m` : `${(metres / 1000).toFixed(1)} km`;
}

function PubMap({ pubs, routes, onSelect }: { pubs: Pub[]; routes: Route[]; onSelect: (pub: Pub) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const mapRef = useRef<L.Map | null>(null);
  const [position, setPosition] = useState<L.LatLng | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);

  useEffect(() => {
    const map = L.map(ref.current!);

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);

    // Walking routes between consecutive pubs, drawn beneath the pins.
    for (const route of routes) {
      L.polyline(route.path, { color: '#c92a2a', weight: 5, opacity: 0.8, interactive: false }).addTo(map);
    }

    // Closed pubs are not part of the crawl: they get a grey cross instead of a stop number.
    let stop = 0;
    const markers = pubs.map((pub) =>
      L.marker([pub.lat, pub.lng], {
        title: pub.name,
        zIndexOffset: pub.status === 'closed' ? -1000 : 0,
        icon: L.divIcon({
          className:
            pub.status === 'closed'
              ? 'pub-pin pub-pin-closed'
              : closedOnCrawlDay(pub)
                ? 'pub-pin pub-pin-shut-on-day'
                : 'pub-pin',
          html: `<span>${pub.status === 'closed' ? '&times;' : ++stop}</span>`,
          iconSize: [32, 32],
          iconAnchor: [16, 16],
        }),
      })
        .addTo(map)
        .on('click', () => onSelectRef.current(pub)),
    );

    if (markers.length === 1) {
      map.setView(markers[0].getLatLng(), 16);
    } else if (markers.length > 1) {
      map.fitBounds(L.featureGroup(markers).getBounds(), { padding: [40, 40] });
    } else {
      map.setView([51.5074, -0.1278], 13);
    }

    // Live "you are here" dot with an accuracy circle. The view is not moved automatically,
    // so the crawl stays in frame; the locate button recentres on demand.
    let dot: L.CircleMarker | undefined;
    let accuracy: L.Circle | undefined;

    map.on('locationfound', (e) => {
      if (!dot || !accuracy) {
        accuracy = L.circle(e.latlng, {
          radius: e.accuracy,
          stroke: false,
          fillColor: '#228be6',
          fillOpacity: 0.15,
          interactive: false,
        }).addTo(map);
        dot = L.circleMarker(e.latlng, {
          radius: 8,
          color: '#fff',
          weight: 3,
          fillColor: '#228be6',
          fillOpacity: 1,
          interactive: false,
        }).addTo(map);
      } else {
        accuracy.setLatLng(e.latlng).setRadius(e.accuracy);
        dot.setLatLng(e.latlng);
      }
      setPosition(e.latlng);
      setLocationError(null);
    });

    map.on('locationerror', (e) => {
      setLocationError(
        window.isSecureContext
          ? e.message
          : 'Location needs a secure (https) connection.',
      );
    });

    map.locate({ watch: true, enableHighAccuracy: true });
    mapRef.current = map;

    return () => {
      mapRef.current = null;
      map.stopLocate();
      map.remove();
    };
  }, [pubs, routes]);

  return (
    <Box pos="relative" flex={1} mih={0}>
      {/* zIndex 0 gives the map its own stacking context so Leaflet's controls stay beneath the drawer. */}
      <Box ref={ref} pos="absolute" inset={0} style={{ zIndex: 0 }} />

      {locationError && (
        <Alert
          color="red"
          variant="filled"
          withCloseButton
          onClose={() => setLocationError(null)}
          pos="absolute"
          top={10}
          left={60}
          right={10}
          style={{ zIndex: 1 }}
        >
          {locationError}
        </Alert>
      )}

      <ActionIcon
        variant="default"
        size="xl"
        radius="xl"
        aria-label="Centre map on my location"
        disabled={!position}
        onClick={() => position && mapRef.current?.setView(position, Math.max(mapRef.current.getZoom(), 16))}
        pos="absolute"
        right={16}
        bottom={32}
        style={{ zIndex: 1, boxShadow: 'var(--mantine-shadow-md)' }}
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="7" />
          <circle cx="12" cy="12" r="2" fill="currentColor" />
          <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
        </svg>
      </ActionIcon>
    </Box>
  );
}

export default function PubCrawl({
  pubs,
  routes,
  participants,
}: {
  pubs: Pub[];
  routes: Route[];
  participants: Participant[];
}) {
  // Keep the last selected pub while the drawer animates closed.
  const [selected, setSelected] = useState<Pub | null>(null);
  const [opened, setOpened] = useState(false);
  const isWide = useMediaQuery('(min-width: 48em)');
  const [aboutOpened, setAboutOpened] = useState(false);
  const [signInOpened, setSignInOpened] = useState(false);
  const [leaderboardOpened, setLeaderboardOpened] = useState(false);
  // Live pint prices and ratings, shared between everyone's phones.
  const crawl = useCrawl();

  // Crawl totals for the About dialog. Closed pubs are not on the route, so they don't count.
  const pubCount = pubs.filter((pub) => pub.status !== 'closed').length;
  const totalMetres = routes.reduce((sum, route) => sum + route.distance, 0);
  const totalMinutes = Math.round(routes.reduce((sum, route) => sum + route.duration, 0) / 60);
  const stats = [
    { value: String(pubCount), label: pubCount === 1 ? 'pub' : 'pubs' },
    { value: `${(totalMetres / 1000).toFixed(1)} km`, label: 'walking' },
    {
      value: totalMinutes < 60 ? `${totalMinutes} min` : `${Math.floor(totalMinutes / 60)} h ${totalMinutes % 60} min`,
      label: 'on foot',
    },
  ];

  return (
    <MantineProvider>
      <Flex direction="column" h="100dvh">
        {/* Lager gold, with dark brown text for contrast. */}
        <Flex component="header" bg="#E9A21B" c="#3A2203" px="md" py="xs" align="center" justify="space-between" gap="xs" wrap="wrap">
          <Title order={1} size="h4">
            Sam Smith Pub Crawl 2026
          </Title>
          <Group gap="sm" wrap="nowrap">
            <Button variant="white" color="#3A2203" size="compact-sm" onClick={() => setLeaderboardOpened(true)}>
              Leaderboard
            </Button>
            <Button variant="white" color="#3A2203" size="compact-sm" onClick={() => setAboutOpened(true)}>
              About
            </Button>
            {/* Tap to sign in (or out). Whoever is signed in on this phone gets a dark ring. */}
            <UnstyledButton
              onClick={() => setSignInOpened(true)}
              aria-label={crawl.session ? 'Signed in — tap to sign out' : 'Sign in'}
            >
              <Avatar.Group>
                {participants.map((person) => {
                  const me = crawl.session?.person === person.id;
                  return (
                    <Avatar
                      key={person.id}
                      name={person.name}
                      color="initials"
                      variant="filled"
                      size="md"
                      title={person.name}
                      style={{ border: me ? '3px solid #3A2203' : undefined, opacity: crawl.session && !me ? 0.6 : 1, zIndex: me ? 1 : undefined }}
                    />
                  );
                })}
              </Avatar.Group>
            </UnstyledButton>
          </Group>
        </Flex>
        <PubMap
          pubs={pubs}
          routes={routes}
          onSelect={(pub) => {
            setSelected(pub);
            setOpened(true);
          }}
        />
      </Flex>

      <SignInModal crawl={crawl} participants={participants} opened={signInOpened} onClose={() => setSignInOpened(false)} />

      <LeaderboardModal
        crawl={crawl}
        pubs={pubs}
        opened={leaderboardOpened}
        onClose={() => setLeaderboardOpened(false)}
        onSelect={(pubId) => {
          const pub = pubs.find((candidate) => candidate.id === pubId);
          if (!pub) return;
          setLeaderboardOpened(false);
          setSelected(pub);
          setOpened(true);
        }}
      />

      <Modal opened={aboutOpened} onClose={() => setAboutOpened(false)} title={<Text fw={700} size="lg">Sam Smith Pub Crawl 2026</Text>} centered>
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
          <Text size="xs" c="dimmed">
            Walking time excludes time spent in the pubs.
          </Text>
        </Stack>
      </Modal>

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
            {selected.note && (
              <Text size="sm" c="dimmed">
                {selected.note}
              </Text>
            )}
            {selected.hours && (
              <Box>
                <Text size="sm" fw={700} mb={4}>
                  Opening hours
                </Text>
                {DAYS.map((day) => {
                  const today = day === CRAWL_DAY;
                  return (
                    <Flex key={day} justify="space-between" gap="md" maw={260}>
                      <Text size="sm" fw={today ? 700 : 400}>
                        {DAY_LABELS[day]}
                        {today && ' (crawl day)'}
                      </Text>
                      <Text size="sm" fw={today ? 700 : 400} tt="capitalize">
                        {selected.hours?.[day] ?? 'Unknown'}
                      </Text>
                    </Flex>
                  );
                })}
              </Box>
            )}
            {/* The crawl always starts at the first pub in the list. */}
            {pubs[0]?.id === selected.id && (
              <Badge color="red.9" variant="light">
                Crawl starts here
              </Badge>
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
            <PubScores
              pubId={selected.id}
              crawl={crawl}
              participants={participants}
              onSignIn={() => setSignInOpened(true)}
            />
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
              <Button
                component="a"
                href={`https://www.google.com/maps/dir/?api=1&destination=${selected.lat},${selected.lng}&travelmode=walking&dir_action=navigate`}
                target="_blank"
                rel="noopener"
                color="red.9"
                size="md"
                fullWidth
              >
                Navigate with Google Maps
              </Button>
            )}
          </Stack>
        )}
      </Drawer>
    </MantineProvider>
  );
}
