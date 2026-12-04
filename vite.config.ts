import { defineConfig } from 'vite';

// `npm run build` writes the ready-to-run app into ./app, which is committed so that
// people can run trade4free without installing Node.js (see "Start trade4free.cmd").
export default defineConfig({
  base: './',
  server: { port: 5173, strictPort: true, host: '127.0.0.1' },
  preview: { port: 5173, host: '127.0.0.1' },
  build: {
    target: 'es2022', outDir: 'app', emptyOutDir: true,
    rollupOptions: { output: { entryFileNames: 'assets/app.js', chunkFileNames: 'assets/[name].js', assetFileNames: 'assets/[name][extname]' } },
  },
});
