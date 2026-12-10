import Counter from './counter';

/** Explicit client registry; names must match defineIsland() in server-rendered route modules. */
export const islands = {
  counter: Counter,
} as const;
