import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';

// The crawl as a GPX file: numbered pubs as waypoints plus the walking route as a track.
// Opens in OsmAnd, Organic Maps, Komoot, Garmin and most other map apps. Built once, with the site.

const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const GET: APIRoute = async () => {
  // Entries come back in no particular order; `order` is their position in the JSON file.
  const pubs = (await getCollection('pubs'))
    .sort((a, b) => a.data.order - b.data.order)
    .filter((pub) => pub.data.status !== 'closed');
  const routes = (await getCollection('routes')).sort((a, b) => a.data.order - b.data.order);

  const waypoints = pubs.map(
    ({ data: pub }, index) => `
  <wpt lat="${pub.lat}" lon="${pub.lng}">
    <name>${index + 1}. ${escape(pub.name)}</name>
    <desc>${escape(pub.address)}</desc>
    <sym>Bar</sym>
  </wpt>`,
  );

  // One segment per leg between pubs.
  const segments = routes.map(
    (route) => `
    <trkseg>${route.data.path.map(([lat, lng]) => `<trkpt lat="${lat}" lon="${lng}"/>`).join('')}</trkseg>`,
  );

  const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Sam Smith Pub Crawl" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>Sam Smith Pub Crawl 2026</name>
  </metadata>${waypoints.join('')}
  <trk>
    <name>Sam Smith Pub Crawl 2026</name>
    <type>walking</type>${segments.join('')}
  </trk>
</gpx>
`;

  return new Response(gpx, {
    headers: {
      'Content-Type': 'application/gpx+xml; charset=utf-8',
      'Content-Disposition': 'attachment; filename="sam-smith-pub-crawl-2026.gpx"',
    },
  });
};
