import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';

const siteBase = process.env.DOCS_BASE ?? '/';
const normalizedBase = `/${siteBase.replace(/^\/+|\/+$/g, '')}`;

export default defineConfig({
  site: process.env.DOCS_SITE ?? 'https://vjsrouter.vercel.app',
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
