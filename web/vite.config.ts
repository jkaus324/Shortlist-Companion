import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Dev server proxies API + exports to the local Express orchestrator (port 8787).
// Everything stays on localhost — no external egress (privacy ethos).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8787',
        changeOrigin: false,
      },
      '/exports': {
        target: 'http://localhost:8787',
        changeOrigin: false,
      },
    },
  },
});
