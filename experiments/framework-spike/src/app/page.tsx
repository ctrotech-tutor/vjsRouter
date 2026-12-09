import type { ReactNode } from 'react';

export const metadata = { title: 'Home · vjsRouter app spike' };

export default function HomePage() {
  return (
    <main>
      <p className="eyebrow">A static-first framework spike</p>
      <h1>One route graph, complete HTML.</h1>
      <p>This page is authored in TSX, rendered at build time, and usable without browser JavaScript.</p>
      <nav aria-label="Main navigation">
        <a href="/docs/">Documentation section</a>
        <a href="/docs/layouts/">Nested dynamic route</a>
      </nav>
    </main>
  );
}
