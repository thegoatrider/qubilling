import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { cloudflare } from '@cloudflare/vite-plugin';

const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8'));
const OTA_VERSION = `${pkg.version}-${Date.now()}`;

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const supabaseTarget = (
    env.VITE_SUPABASE_URL || 'https://ndqaaabjomsouvjmwbjr.supabase.co'
  ).replace(/\/+$/, '');

  const supabaseProxy = {
    '/api/sb': {
      target: supabaseTarget,
      changeOrigin: true,
      ws: true,
      rewrite: (path: string) => path.replace(/^\/api\/sb/, ''),
    },
  };

  return {
    define: {
      __QUBILLING_OTA_VERSION__: JSON.stringify(OTA_VERSION),
    },
    server: {
      proxy: supabaseProxy,
    },
    preview: {
      proxy: supabaseProxy,
    },
    plugins: [
      react(),
      tailwindcss(),
      cloudflare({ viteEnvironment: { name: 'worker' } }),
      {
        name: 'qubilling-ota-version-file',
        closeBundle() {
          const clientDist = path.resolve(process.cwd(), 'dist/client');
          const distDir = fs.existsSync(clientDist)
            ? clientDist
            : path.resolve(process.cwd(), 'dist');
          if (fs.existsSync(distDir)) {
            fs.writeFileSync(path.join(distDir, 'ota-version.txt'), OTA_VERSION);
          }
        },
      },
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['favicon.svg', 'icons/icon-192.png', 'icons/icon-512.png'],
        manifest: {
          name: 'QUBilling POS',
          short_name: 'QUBilling',
          description: 'Offline-first Restaurant Billing, GST Invoicing & Kitchen Display System',
          theme_color: '#C2410C',
          background_color: '#F7F6F3',
          display: 'standalone',
          orientation: 'any',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/icons/icon-192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any maskable',
            },
            {
              src: '/icons/icon-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
          globIgnores: ['ota/**'],
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//, /^\/ota\//],
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
        },
        devOptions: {
          enabled: false,
        },
      }),
    ],
  };
});
