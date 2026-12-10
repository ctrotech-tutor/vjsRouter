import { appUrl } from '../../../lib/app-path';

const guides = {
  layouts: {
    title: 'Nested layouts',
    body: 'This dynamic route is statically generated from an explicit parameter list.',
  },
  typescript: {
    title: 'TypeScript',
    body: 'The page module is TSX, type-checked separately, and rendered before deployment.',
  },
} as const;

type Slug = keyof typeof guides;

export function generateStaticParams(): Array<{ slug: Slug }> {
  return Object.keys(guides).map((slug) => ({ slug: slug as Slug }));
}

export function generateMetadata({ params }: { params: { slug: string } }) {
  const guide = guides[params.slug as Slug];
  if (!guide) throw new Error(`Unknown guide slug: ${params.slug}`);
  return {
    title: guide.title,
    description: guide.body,
    canonical: appUrl(`/docs/${params.slug}/`, 'https://example.test'),
    openGraph: { type: 'article' },
  };
}

export default function GuidePage({ params }: { params: { slug: string } }) {
  const guide = guides[params.slug as Slug];
  if (!guide) throw new Error(`Unknown guide slug: ${params.slug}`);
  return (
    <main>
      <p className="eyebrow">Generated route: /docs/{params.slug}/</p>
      <h1>{guide.title}</h1>
      <p>{guide.body}</p>
    </main>
  );
}
