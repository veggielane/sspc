// @ts-check
import { defineConfig } from 'astro/config';

import react from '@astrojs/react';
import basicSsl from '@vitejs/plugin-basic-ssl';

// https://astro.build/config
export default defineConfig({
  // Listen on all network interfaces so the dev server is reachable from a phone on the LAN.
  server: { host: true },

  integrations: [react()],

  vite: {
    // Browsers only allow geolocation on https (or localhost), so the dev server
    // uses a self-signed certificate to make location work from a phone on the LAN.
    plugins: [basicSsl()],
  },
});
