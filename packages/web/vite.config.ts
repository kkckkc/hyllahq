import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const serverPort = process.env['SERVER_PORT'] ?? '3100';

export default defineConfig({
  cacheDir: process.env['VITE_CACHE'] ?? 'node_modules/.vite',
  plugins: [react()],
  server: {
    port: Number(process.env['PORT'] ?? 5180),
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${serverPort}`,
        bypass: request => {
          // Vite is the ingress for local development. Replace incoming forwarding information
          // before the proxy copies the headers, including for requests with Expect headers.
          delete request.headers.forwarded;
          delete request.headers['x-real-ip'];
          request.headers['x-forwarded-for'] = request.socket.remoteAddress;
        }
      }
    }
  }
});
