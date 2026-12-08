import type { APIRoute } from 'astro';

export const GET: APIRoute = ({ site }) => {
  if (!site) throw new Error('Set the canonical site URL in astro.config.mjs before generating robots.txt.');
  const sitemap = new URL(`${import.meta.env.BASE_URL}sitemap.xml`, site).toString();
  return new Response(`User-agent: *\nAllow: /\nSitemap: ${sitemap}\n`, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
};
