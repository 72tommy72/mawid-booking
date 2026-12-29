import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * The browser talks to one origin: /api and /media are forwarded to the backend, so the refresh
 * cookie (SameSite=Strict) works and CORS needs no setup.
 */
export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, process.cwd(), '');
    const target = env.API_URL || 'http://localhost:3102';
    const proxy = {
        '/api': { target, changeOrigin: true, xfwd: true },
        '/media': { target, changeOrigin: true },
    };
    return {
        plugins: [react(), tailwindcss()],
        // the backend's emails link to APP_URL, http://localhost:5202 by default
        server: { port: 5202, strictPort: true, proxy },
        preview: { port: 5202, strictPort: true, proxy },
    };
});
