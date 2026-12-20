// Fetches a walking route between each consecutive pair of pubs in src/data/pubs.json
// and writes them to src/data/routes.json. Run with `npm run routes` after changing
// the pubs or their order; the result is committed so builds don't need the network.
//
// Routing by the OSRM foot profile hosted by FOSSGIS (routing.openstreetmap.de),
// using OpenStreetMap data.
import { readFile, writeFile } from 'node:fs/promises';

const pubsUrl = new URL('../src/data/pubs.json', import.meta.url);
const routesUrl = new URL('../src/data/routes.json', import.meta.url);

// Closed pubs stay on the map but are skipped by the route.
const pubs = JSON.parse(await readFile(pubsUrl, 'utf8')).filter((pub) => pub.status !== 'closed');
const routes = [];

for (let i = 0; i < pubs.length - 1; i++) {
  const from = pubs[i];
  const to = pubs[i + 1];
  const url =
    `https://routing.openstreetmap.de/routed-foot/route/v1/foot/` +
    `${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`;

  const res = await fetch(url, { headers: { 'User-Agent': 'pub-crawl-route-script' } });
  if (!res.ok) throw new Error(`Routing ${from.id} -> ${to.id} failed: HTTP ${res.status}`);
  const body = await res.json();
  if (body.code !== 'Ok') throw new Error(`Routing ${from.id} -> ${to.id} failed: ${body.code}`);

  const route = body.routes[0];
  routes.push({
    id: `${from.id}--${to.id}`,
    from: from.id,
    to: to.id,
    distance: Math.round(route.distance), // metres
    duration: Math.round(route.duration), // seconds
    // GeoJSON is [lng, lat]; store as [lat, lng] for Leaflet.
    path: route.geometry.coordinates.map(([lng, lat]) => [lat, lng]),
  });
  console.log(`${from.name} -> ${to.name}: ${routes.at(-1).distance} m, ${Math.round(route.duration / 60)} min`);

  await new Promise((resolve) => setTimeout(resolve, 1000)); // be polite to the free service
}

const json = JSON.stringify(routes, null, 1).replace(/\[\s+(-?[\d.]+),\s+(-?[\d.]+)\s+\]/g, '[$1, $2]');
await writeFile(routesUrl, json + '\n');
console.log(`Wrote ${routes.length} route(s) to src/data/routes.json`);
