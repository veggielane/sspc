import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';

// The crawl as a KML file: numbered pubs plus the walking route. Opens in Google Earth,
// Google My Maps, Organic Maps and most other map apps. Built once, with the site.

const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const GET: APIRoute = async () => {
  // Entries come back in no particular order; `order` is their position in the JSON file.
  const pubs = (await getCollection('pubs'))
    .sort((a, b) => a.data.order - b.data.order)
    .filter((pub) => pub.data.status !== 'closed');
  const routes = (await getCollection('routes')).sort((a, b) => a.data.order - b.data.order);

  const placemarks = pubs.map(
    ({ data: pub }, index) => `
    <Placemark>
      <name>${index + 1}. ${escape(pub.name)}</name>
      <description>${escape(pub.address)}</description>
      <styleUrl>#pub</styleUrl>
      <Point><coordinates>${pub.lng},${pub.lat},0</coordinates></Point>
    </Placemark>`,
  );

  // KML wants longitude first.
  const line = routes
    .flatMap((route) => route.data.path)
    .map(([lat, lng]) => `${lng},${lat},0`)
    .join(' ');

  const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>Sam Smith Pub Crawl 2026</name>
    <Style id="pub">
      <IconStyle><color>ff1ba2e9</color></IconStyle>
    </Style>
    <Style id="walk">
      <LineStyle><color>ff1ba2e9</color><width>4</width></LineStyle>
    </Style>
    <Folder>
      <name>Pubs</name>${placemarks.join('')}
    </Folder>
    <Placemark>
      <name>Walking route</name>
      <styleUrl>#walk</styleUrl>
      <LineString><tessellate>1</tessellate><coordinates>${line}</coordinates></LineString>
    </Placemark>
  </Document>
</kml>
`;

  return new Response(kml, {
    headers: {
      'Content-Type': 'application/vnd.google-earth.kml+xml; charset=utf-8',
      'Content-Disposition': 'attachment; filename="sam-smith-pub-crawl-2026.kml"',
    },
  });
};
