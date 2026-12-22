// Bundle the regular browser client with a local transport for the docs.
// This build has no server, containerlab viewer, proxy or live connections.
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { kittySequence } from '../../hack/demo-image.mjs';
import { synthwave } from '../../hack/demo-gallery.mjs';
import client from '../vite.config.ts';

const { output } = client.build.rolldownOptions;

export default defineConfig({
  base: './',
  build: {
    ...client.build,
    outDir: '../docs/demo',
    emptyOutDir: true,
    // The client asks for its first data as soon as it runs, and shares a file
    // with its stores: without this it runs before the local transport is there.
    rolldownOptions: { output: { ...output, strictExecutionOrder: true } },
  },
  define: { __PICTURE__: JSON.stringify(kittySequence(synthwave(), { columns: 'COLS', rows: 'ROWS' }).trimEnd()) },
  plugins: [
    react(),
    {
      name: 'muxus:docs-demo',
      transformIndexHtml: {
        order: 'pre',
        handler(html) {
          return html
            .replace('/src/main.tsx', '/docs-demo/main.js')
            .replace(/connect-src [^;]*;/, "connect-src 'none';")
            .replace("frame-src 'self' blob:;", "frame-src 'none';")
            .replace("frame-ancestors 'none'", "worker-src 'self' blob:")
            .replace('<title>Muxus</title>', '<meta name="robots" content="noindex"><title>Muxus · Browser demo</title>');
        },
      },
    },
  ],
});
