import { useState } from 'react';
import styles from './counter.module.css';

export type CounterProps = {
  initialCount: number;
  label: string;
};

export default function Counter({ initialCount, label }: CounterProps) {
  const [count, setCount] = useState(initialCount);
  return (
    <section className={styles.counter} aria-label={label}>
      <p>{label}: <output aria-live="polite" data-testid="counter-value">{count}</output></p>
      <button type="button" onClick={() => setCount((value) => value + 1)}>Increment</button>
    </section>
  );
}
