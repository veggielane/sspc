# sspc
Sam Smith Pub Crawl

## Development

- `npm run dev` – the site, on https://<LAN IP>:4321 (self-signed certificate, so phones can use location).
- `npm run dev:api` – the Worker (pint prices, ratings, live updates) on port 8787; the site proxies `/api` to it.
- `npm run routes` – refetch walking routes after changing `src/data/pubs.json` (the file order is the crawl order).

## Deployment

Deployed as a Cloudflare Worker with static assets (`wrangler.jsonc`): build with `npm run build`, deploy with `npx wrangler deploy`.

Each person signs in by picking their name and entering the PIN, which is the current year.
