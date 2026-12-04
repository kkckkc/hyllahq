import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const serverPort = process.env['SERVER_PORT'] ?? '3100';

export default defineConfig({
  plugins: [react()],
  server: {
    port: Number(process.env['PORT'] ?? 5180),
    proxy: { '/api': `http://localhost:${serverPort}` }
  }
});
