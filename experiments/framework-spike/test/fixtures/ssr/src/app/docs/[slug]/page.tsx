export const renderMode = 'hybrid';

export function generateStaticParams() {
  return [{ slug: 'popular' }];
}

export async function generateMetadata({ params }: { params: { slug: string } }) {
  return { title: `Guide ${params.slug}` };
}

export default function Guide({ params }: { params: { slug: string } }) {
  return <main><h1>Built SSR guide: {params.slug}</h1></main>;
}
