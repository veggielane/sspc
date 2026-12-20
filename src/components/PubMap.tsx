import { useEffect, useRef, useState } from 'react';
import { ActionIcon, Alert, Box } from '@mantine/core';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { closedOnCrawlDay, type Pub, type Route } from '../lib/crawl';

/** How a pin is drawn: grey cross (closed), green (visited), orange (shut on crawl day), ringed (next stop). */
function pinIcon(pub: Pub, number: number | null, visited: boolean, next: boolean) {
  const classes = ['pub-pin'];
  if (pub.status === 'closed') classes.push('pub-pin-closed');
  else if (visited) classes.push('pub-pin-visited');
  else if (closedOnCrawlDay(pub)) classes.push('pub-pin-shut-on-day');
  if (next) classes.push('pub-pin-next');
  return L.divIcon({
    className: classes.join(' '),
    html: `<span>${number ?? '&times;'}</span>`,
    iconSize: [32, 32],
    iconAnchor: [16, 16],
  });
}

export function PubMap({
  pubs,
  routes,
  visited,
  nextId,
  locate = true,
  onSelect,
}: {
  pubs: Pub[];
  routes: Route[];
  /** Ids of pubs that have been checked in to. */
  visited: Set<string>;
  /** The next stop, which gets a ring round its pin. */
  nextId: string | null;
  /** Show the viewer's own position. Off in the guest view, which has no use for it. */
  locate?: boolean;
  onSelect: (pub: Pub) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const mapRef = useRef<L.Map | null>(null);
  const markersRef = useRef<{ pub: Pub; number: number | null; marker: L.Marker }[]>([]);
  const [position, setPosition] = useState<L.LatLng | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);

  useEffect(() => {
    // Quarter-step zoom lets the opening view fit the crawl snugly on a phone.
    const map = L.map(ref.current!, { zoomSnap: 0.25 });

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      // Lets the service worker keep viewed tiles for use without signal.
      crossOrigin: true,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);

    // Walking routes between consecutive pubs, drawn beneath the pins.
    for (const route of routes) {
      L.polyline(route.path, { color: '#c92a2a', weight: 5, opacity: 0.8, interactive: false }).addTo(map);
    }

    // Closed pubs are not part of the crawl: they get a grey cross instead of a stop number.
    let stop = 0;
    const markers = pubs.map((pub) => {
      const number = pub.status === 'closed' ? null : ++stop;
      const marker = L.marker([pub.lat, pub.lng], {
        title: pub.name,
        zIndexOffset: pub.status === 'closed' ? -1000 : 0,
        icon: pinIcon(pub, number, false, false),
      })
        .addTo(map)
        .on('click', () => onSelectRef.current(pub));
      return { pub, number, marker };
    });
    markersRef.current = markers;

    if (markers.length === 1) {
      map.setView(markers[0].marker.getLatLng(), 16);
    } else if (markers.length > 1) {
      map.fitBounds(L.featureGroup(markers.map((entry) => entry.marker)).getBounds(), { padding: [28, 28] });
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
      setLocationError(window.isSecureContext ? e.message : 'Location needs a secure (https) connection.');
    });

    if (locate) map.locate({ watch: true, enableHighAccuracy: true });
    mapRef.current = map;

    return () => {
      mapRef.current = null;
      markersRef.current = [];
      map.stopLocate();
      map.remove();
    };
  }, [pubs, routes, locate]);

  // Recolour the pins as pubs are checked in to; the next stop sits on top of its neighbours.
  const visitedKey = [...visited].sort().join(',');
  useEffect(() => {
    for (const { pub, number, marker } of markersRef.current) {
      const next = pub.id === nextId;
      marker.setIcon(pinIcon(pub, number, visited.has(pub.id), next));
      marker.setZIndexOffset(pub.status === 'closed' ? -1000 : next ? 1000 : 0);
    }
  }, [pubs, routes, visitedKey, nextId]);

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

      {locate && (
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
      )}
    </Box>
  );
}
