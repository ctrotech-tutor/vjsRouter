import styles from './docs.module.css';

export const metadata = {
  title: 'Documentation',
  description: 'Start here for layout, route graph, and static output guides.',
  canonical: 'https://example.test/docs/',
  openGraph: { type: 'website' },
};

export default function DocsPage() {
  return (
    <main>
      <p className="eyebrow">Nested layout</p>
      <h1 className={styles.title}>Documentation home</h1>
      <p className={styles.summary}>The docs layout wraps this route and every page below it.</p>
      <a href="/docs/layouts/">Read the layouts guide</a>
    </main>
  );
}
