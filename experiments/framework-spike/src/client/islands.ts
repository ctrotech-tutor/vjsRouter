/** Explicit lazy client registry; SSR components are imported by routes, not this browser map. */
export const islands = {
  counter: () => import('./counter'),
  status: () => import('./status'),
} as const;
