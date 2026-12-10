export const renderMode = 'hybrid';

export function generateStaticParams() {
  return [{ slug: 'popular' }, { slug: 'pinned' }];
}

export async function isNotFound({ params }: { params: { slug: string } }) {
  if (params.slug === 'invalid-guard') return 'not-a-boolean';
  return params.slug === 'unavailable' || params.slug === 'pinned';
}

export async function generateMetadata({ params }: { params: { slug: string } }) {
  return {
    title: `Guide ${params.slug}`,
    description: `Guide ${params.slug} description`,
  };
}

export default function Guide({ params }: { params: { slug: string } }) {
  return <main><h1>Built SSR guide: {params.slug}</h1></main>;
}
