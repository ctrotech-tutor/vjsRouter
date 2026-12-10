import styles from './docs.module.css';
import { appPath, appUrl } from '../../lib/app-path';

export const metadata = {
  title: 'Documentation',
  description: 'Start here for layout, route graph, and static output guides.',
  canonical: appUrl('/docs/', 'https://example.test'),
  openGraph: { type: 'website' },
};

export default function DocsPage() {
  return (
    <main>
      <p className="eyebrow">Nested layout</p>
      <h1 className={styles.title}>Documentation home</h1>
      <p className={styles.summary}>The docs layout wraps this route and every page below it.</p>
      <a href={appPath('/docs/layouts/')}>Read the layouts guide</a>
    </main>
  );
}
