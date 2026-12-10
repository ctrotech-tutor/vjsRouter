import type { ReactNode } from 'react';

export const metadata = {
  description: 'Guides and reference material for the vjsRouter app spike.',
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
