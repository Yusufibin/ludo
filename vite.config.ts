import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2500,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('rapier')) return 'physics';
          if (id.includes('node_modules/three/')) return 'three';
        },
      },
    },
  },
  server: { host: true },
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/*.png', 'icons/icon.svg'],
      manifest: {
        name: 'Ludo 3D',
        short_name: 'Ludo',
        description: 'Un Ludo réaliste sur une vraie table, jouable d’une main.',
        lang: 'fr',
        display: 'fullscreen',
        orientation: 'any',
        background_color: '#1b130d',
        theme_color: '#1b130d',
        start_url: '.',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Textures scannées et ambiance par défaut précachées ; les autres ambiances à la demande.
        // Sons : .ogg et .m4a (Safari) sont précachés tous deux (environ 100 Ko chacun).
        globPatterns: ['**/*.{js,css,html,svg,png,wasm,json,ogg,m4a,webp}', 'assets/hdri/salon.hdr'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallbackDenylist: [/^\/ws/],
        runtimeCaching: [
          {
            urlPattern: /\/assets\/hdri\/.*\.hdr$/,
            handler: 'CacheFirst',
            options: { cacheName: 'ambiances', expiration: { maxEntries: 6 } },
          },
        ],
      },
    }),
  ],
});
