import styles from './home.module.css';
import { appPath } from '../lib/app-path';
import { defineIsland } from '../lib/island';
import Counter from '../client/counter';
import Status from '../client/status';

export const metadata = { title: 'Home' };

const CounterIsland = defineIsland('counter', Counter);
const StatusIsland = defineIsland('status', Status);

export default function HomePage() {
  return (
    <main className={styles.home}>
      <p className={styles.eyebrow}>A static-first framework spike</p>
      <h1 className={styles.title}>One route graph, complete HTML.</h1>
      <p className={`${styles.description} p-3 text-center rounded border shadow-sm`}>This page is authored in TSX, rendered at build time, and usable without browser JavaScript.</p>
      <section aria-labelledby="counter-heading">
        <h2 id="counter-heading">Progressive enhancement demo</h2>
        <p>The counter is rendered in the page HTML; JavaScript adds button interaction.</p>
        <CounterIsland initialCount={0} label="Demo count" />
        <CounterIsland initialCount={4} label="Second count" />
        <StatusIsland label="Build" initialOnline={true} />
      </section>
      <nav aria-label="Main navigation">
        <a href={appPath('/docs/')}>Documentation section</a>
        <a href={appPath('/docs/layouts/')}>Nested dynamic route</a>
      </nav>
    </main>
  );
}
