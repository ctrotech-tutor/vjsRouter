const pages = [
  { parts: ['reference', 'route-graph'], title: 'Route graph' },
  { parts: ['reference', 'static-output'], title: 'Static output' },
] as const;

export function generateStaticParams() {
  return pages.map(({ parts }) => ({ parts: [...parts] }));
}

export function generateMetadata({ params }: { params: { parts: string[] } }) {
  const page = pages.find(({ parts }) => parts.join('/') === params.parts.join('/'));
  if (!page) throw new Error(`Unknown catch-all path: ${params.parts.join('/')}`);
  return { title: `${page.title} · vjsRouter app spike` };
}

export default function ReferencePage({ params }: { params: { parts: string[] } }) {
  const page = pages.find(({ parts }) => parts.join('/') === params.parts.join('/'));
  if (!page) throw new Error(`Unknown catch-all path: ${params.parts.join('/')}`);
  return (
    <main>
      <p className="eyebrow">Generated catch-all route: /docs/{params.parts.join('/')}/</p>
      <h1>{page.title}</h1>
      <p>Catch-all segments are generated as an explicit, non-empty list of safe path segments.</p>
    </main>
  );
}
