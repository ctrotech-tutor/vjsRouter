import type { ReactNode } from 'react';
import styles from './guide.module.css';

export const metadata = {
  titleTemplate: '%s | Guide',
  openGraph: { type: 'article' },
};

export default function GuideLayout({ children }: { children: ReactNode }) {
  return <article className={styles.guideFrame} data-route-layout="guide">{children}</article>;
}
