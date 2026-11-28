import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * Notices de licence des dépendances livrées au navigateur, tirées des paquets installés
 * (texte complet exigé par la licence Apache-2.0 de Rapier, et par les licences MIT).
 */
function licenses(): Plugin {
  const pkgs = ['three', 'preact', '@dimforge/rapier3d-deterministic-compat', 'three-mesh-bvh', 'three-gpu-pathtracer', 'workbox-window', 'workbox-core'];
  return {
    name: 'ludo-licenses',
    apply: 'build',
    generateBundle() {
      const parts = pkgs.map((p) => {
        const dir = join('node_modules', p);
        const meta = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
        const file = readdirSync(dir).find((f) => /^licen[cs]e/i.test(f));
        const text = file ? readFileSync(join(dir, file), 'utf8').trim() : `Licence ${meta.license}`;
        return `${'='.repeat(72)}\n${p} ${meta.version} (${meta.license})\n${'='.repeat(72)}\n\n${text}\n`;
      });
      const head = 'Ludo 3D : licences des logiciels inclus.\nTextures, environnements et sons : voir assets/CREDITS.md (CC0).\n\n';
      this.emitFile({ type: 'asset', fileName: 'licenses.txt', source: head + parts.join('\n') });
    },
  };
}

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
    licenses(),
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
        globPatterns: ['**/*.{js,css,html,svg,png,wasm,json,ogg,m4a,webp,txt,md}', 'assets/hdri/salon.hdr'],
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
