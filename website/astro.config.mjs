import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';

const siteBase = process.env.DOCS_BASE ?? '/vjsRouter';
const normalizedBase = `/${siteBase.replace(/^\/+|\/+$/g, '')}`;

export default defineConfig({
  site: 'https://ctrotech-tutor.github.io',
  base: normalizedBase,
  output: 'static',
  trailingSlash: 'always',
  vite: {
    plugins: [tailwindcss()],
    server: {
      allowedHosts: true,
    },
  },
});
