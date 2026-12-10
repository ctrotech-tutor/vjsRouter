import styles from './home.module.css';
import { appPath } from '../lib/app-path';

export const metadata = { title: 'Home' };

export default function HomePage() {
  return (
    <main className={styles.home}>
      <p className={styles.eyebrow}>A static-first framework spike</p>
      <h1 className={styles.title}>One route graph, complete HTML.</h1>
      <p className={`${styles.description} p-3 text-center rounded border shadow-sm`}>This page is authored in TSX, rendered at build time, and usable without browser JavaScript.</p>
      <nav aria-label="Main navigation">
        <a href={appPath('/docs/')}>Documentation section</a>
        <a href={appPath('/docs/layouts/')}>Nested dynamic route</a>
      </nav>
    </main>
  );
}
