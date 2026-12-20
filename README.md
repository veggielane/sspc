# sspc
Sam Smith Pub Crawl

## What it does

- Map of the crawl with walking routes, pub photos, opening hours and Google Maps navigation.
- Check in at each pub; the map and the "next stop" bar follow your progress.
- A schedule that estimates when you'll reach each pub and warns if it will be shut.
- Pint prices (Pure Brewed Lager only), a half pint counter, ratings and notes per pub, shared live between phones.
- A read-only guest view at `/guest` for people following along.
- Leaderboard, end-of-crawl summary, and year-on-year comparison - everything is stored per year.
- Installable on a phone ("Add to Home Screen") and usable without signal; changes made offline are sent later.

## Development

- `npm run dev` – the site, on https://<LAN IP>:4321 (self-signed certificate, so phones can use location).
- `npm run dev:api` – the Worker (pint prices, ratings, live updates) on port 8787; the site proxies `/api` to it.
- `npm run routes` – refetch walking routes after changing `src/data/pubs.json` (the file order is the crawl order).

## Deployment

Deployed as a Cloudflare Worker with static assets (`wrangler.jsonc`): build with `npm run build`, deploy with `npx wrangler deploy`.

Each person signs in by picking their name and entering the PIN, which is the current year.
