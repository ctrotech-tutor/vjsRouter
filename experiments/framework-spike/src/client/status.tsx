import { useState } from 'react';
import styles from './status.module.css';

export type StatusProps = {
  label: string;
  initialOnline: boolean;
};

export default function Status({ label, initialOnline }: StatusProps) {
  const [online, setOnline] = useState(initialOnline);
  return (
    <button
      className={styles.status}
      type="button"
      aria-pressed={online}
      onClick={() => setOnline((current) => !current)}
    >
      <span className={styles.indicator} aria-hidden="true" />
      <span data-testid="status-value">{label}: {online ? 'online' : 'offline'}</span>
    </button>
  );
}
