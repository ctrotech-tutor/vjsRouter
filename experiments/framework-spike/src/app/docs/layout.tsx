import type { ReactNode } from 'react';

export const metadata = {
  titleTemplate: '%s | Docs',
  description: 'Guides and references for the static-first vjsRouter experiment.',
  openGraph: { siteName: 'vjsRouter Docs', type: 'website' },
};

export default function DocsLayout({ children }: { children: ReactNode }) {
  return (
    <section className="docs-frame">
      <aside aria-label="Documentation navigation">
        <a href="/">vjsRouter</a>
        <a href="/docs/">Docs home</a>
      </aside>
      <div className="docs-content">{children}</div>
    </section>
  );
}
