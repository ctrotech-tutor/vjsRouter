import type { ReactNode } from 'react';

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
