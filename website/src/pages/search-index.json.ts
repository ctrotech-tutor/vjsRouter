import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { documentation, documentHref } from '../data/docs';

export const GET: APIRoute = async () => {
  const entries = await getCollection('docs');
  const contentById = new Map(entries.map((entry) => [entry.id, entry.body]));
  const index = documentation.map((doc) => ({
    title: doc.title,
    summary: doc.summary,
    href: documentHref(doc.id),
    keywords: doc.keywords,
    searchable: `${doc.title} ${doc.summary} ${doc.keywords.join(' ')} ${contentById.get(doc.id) ?? ''}`
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/[\\`*_#>|]/g, ' ')
      .toLowerCase(),
  }));

  return new Response(JSON.stringify(index), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=0, s-maxage=86400, stale-while-revalidate=604800',
      'X-Content-Type-Options': 'nosniff',
    },
  });
};
