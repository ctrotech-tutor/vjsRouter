import { defineConfig } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: projectRoot,
  publicDir: path.join(projectRoot, 'public'),
  build: {
    outDir: path.join(projectRoot, 'dist'),
    emptyOutDir: true,
    manifest: true,
    sourcemap: false,
    assetsInlineLimit: 0,
    rollupOptions: {
      input: path.join(projectRoot, 'src/app/site.css'),
    },
  },
});
