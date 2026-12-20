# sspc
Sam Smith Pub Crawl

## Development

- `npm run dev` – the site, on https://<LAN IP>:4321 (self-signed certificate, so phones can use location).
- `npm run dev:api` – the Worker (pint prices, ratings, live updates) on port 8787; the site proxies `/api` to it.
- `npm run routes` – refetch walking routes after changing `src/data/pubs.json` (the file order is the crawl order).

## Deployment

Deployed as a Cloudflare Worker with static assets (`wrangler.jsonc`): build with `npm run build`, deploy with `npx wrangler deploy`.

Each person signs in with their own PIN. PINs are a Worker secret named `PINS`, a JSON object such as
`{"chris":"1234","roberto":"5678","pete":"9012"}`. Set it in the Cloudflare dashboard or with
`npx wrangler secret put PINS`; for local development put `PINS={...}` in `.dev.vars` (git-ignored).
