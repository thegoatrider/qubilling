import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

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
    server: {
      proxy: supabaseProxy,
    },
    preview: {
      proxy: supabaseProxy,
    },
    plugins: [
      react(),
      tailwindcss(),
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
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//],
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
