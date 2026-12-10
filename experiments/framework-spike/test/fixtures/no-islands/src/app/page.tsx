import styles from './home.module.css';

export const metadata = { title: 'Static only' };

export default function HomePage() {
  return <><h1>No client JavaScript</h1><p className={styles.copy}>This document has no client island markers.</p></>;
}
