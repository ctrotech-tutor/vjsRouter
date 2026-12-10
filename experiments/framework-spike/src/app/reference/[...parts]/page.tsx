const references = [
  ['routing', 'safety'],
  ['assets'],
];

export function generateStaticParams(): Array<{ parts: string[] }> {
  return references.map((parts) => ({ parts }));
}

export default function ReferencePage({ params }: { params: { parts: string[] } }) {
  const path = params.parts.join('/');
  return (
    <main>
      <p className="eyebrow">Generated catch-all route: /reference/{path}/</p>
      <h1>Reference: {path}</h1>
      <p>This non-empty catch-all path is expanded into a static directory-index document.</p>
    </main>
  );
}
