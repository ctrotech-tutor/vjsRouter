import type { APIRoute } from 'astro';
import { documentation, docsHref, documentHref, homeHref } from '../data/docs';

export const GET: APIRoute = ({ site }) => {
  if (!site) throw new Error('Set the canonical site URL in astro.config.mjs before generating the sitemap.');
  const locations = [homeHref, docsHref, ...documentation.map((doc) => documentHref(doc.id))]
    .map((path) => new URL(path, site).toString());
  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...locations.map((location) => `  <url><loc>${location.replaceAll('&', '&amp;')}</loc></url>`),
    '</urlset>',
    '',
  ].join('\n');
  return new Response(body, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
